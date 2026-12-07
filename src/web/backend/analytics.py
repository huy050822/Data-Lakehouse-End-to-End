import hashlib
import logging
import re
import time
from datetime import date, datetime
from decimal import Decimal
from typing import TypeVar, cast

from fastapi import APIRouter, Depends, HTTPException, Query
from minio import Minio
from pydantic import BaseModel, Field
from trino.dbapi import connect
from trino.exceptions import TrinoQueryError

from settings import (
    ICEBERG_WAREHOUSE_BUCKET,
    ICEBERG_WAREHOUSE_PREFIX,
    MINIO_ACCESS_KEY,
    MINIO_BUCKET as MINIO_BRONZE_BUCKET,
    MINIO_ENDPOINT,
    MINIO_SECRET_KEY,
    MINIO_SECURE,
    TRINO_CATALOG,
    TRINO_HOST,
    TRINO_PORT,
    TRINO_SCHEMA,
    TRINO_USER,
)
from security import get_current_user, get_db_connection, require_admin

logger = logging.getLogger("analytics-api")

# =========================================================
# CONFIGURATION
# =========================================================

router = APIRouter(
    prefix="/api/v1/analytics",
    tags=["Analytics"]
)

T = TypeVar("T")
_META_CACHE: dict[str, tuple[float, object]] = {}
META_CACHE_TTL = 120.0
PREVIEW_CACHE_TTL = 60.0


def _cache_get(key: str, ttl: float = META_CACHE_TTL) -> T | None:
    item = _META_CACHE.get(key)
    if item is not None and time.time() - item[0] < ttl:
        return cast(T, item[1])
    return None


def _cache_set(key: str, value: T) -> T:
    _META_CACHE[key] = (time.time(), value)
    return value


def invalidate_analytics_cache() -> None:
    _META_CACHE.clear()


SAFE_PATH_SEGMENT_RE = re.compile(r"^[a-zA-Z0-9_.-]+$")


# =========================================================
# SQLITE PERMISSION HELPERS
# =========================================================

def ensure_dataset_permissions_table():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS dataset_permissions (
            schema_name TEXT,
            table_name TEXT,
            owner_username TEXT,
            visibility TEXT DEFAULT 'public',
            created_at TEXT,
            PRIMARY KEY (schema_name, table_name)
        )
    """)
    conn.commit()
    conn.close()


ensure_dataset_permissions_table()


def get_dataset_permissions_map(schema: str) -> dict[str, dict]:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT table_name, owner_username, visibility
        FROM dataset_permissions
        WHERE schema_name = ?
        """,
        (schema,)
    )
    rows = cursor.fetchall()
    conn.close()

    return {
        row["table_name"].lower(): {
            "owner": row["owner_username"],
            "visibility": (row["visibility"] or "public").lower()
        }
        for row in rows
    }


def get_table_permission(
    schema: str,
    table: str,
    permissions_map: dict | None = None
) -> dict:
    if permissions_map is None:
        permissions_map = get_dataset_permissions_map(schema)

    return permissions_map.get(
        table.lower(),
        {"owner": "admin", "visibility": "public"}
    )


def can_view_table(user: dict, meta: dict) -> bool:
    return meta["visibility"] == "public" or meta["owner"] == user["username"]


def can_delete_table(user: dict, meta: dict) -> bool:
    return bool(user.get("is_admin")) or meta["owner"] == user["username"]


def delete_dataset_permission(schema: str, table: str):
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        """
        DELETE FROM dataset_permissions
        WHERE schema_name = ? AND lower(table_name) = lower(?)
        """,
        (schema, table)
    )
    conn.commit()
    conn.close()


# =========================================================
# TRINO & MINIO CONNECTION
# =========================================================

def get_connection():
    try:
        return connect(
            host=TRINO_HOST,
            port=TRINO_PORT,
            user=TRINO_USER,
            catalog=TRINO_CATALOG,
            schema=TRINO_SCHEMA,
            http_scheme="http"
        )
    except Exception:
        logger.exception("Không thể kết nối Trino")
        raise HTTPException(
            status_code=503,
            detail="Không thể kết nối máy chủ phân tích dữ liệu."
        )


def get_minio_client():
    return Minio(
        MINIO_ENDPOINT,
        access_key=MINIO_ACCESS_KEY,
        secret_key=MINIO_SECRET_KEY,
        secure=MINIO_SECURE
    )


def _assert_safe_minio_segment(value: str, label: str):
    if (
        not value
        or ".." in value
        or "/" in value
        or "\\" in value
        or not SAFE_PATH_SEGMENT_RE.match(value)
    ):
        raise HTTPException(status_code=400, detail=f"{label} không hợp lệ")


def get_minio_existing_tables(schema: str) -> set[str]:
    _assert_safe_minio_segment(schema, "Schema")
    try:
        client = get_minio_client()
        if not client.bucket_exists(ICEBERG_WAREHOUSE_BUCKET):
            return set()

        prefix = f"{ICEBERG_WAREHOUSE_PREFIX}/{schema}/"
        existing_tables = set()

        for obj in client.list_objects(
            ICEBERG_WAREHOUSE_BUCKET,
            prefix=prefix,
            recursive=False
        ):
            relative = obj.object_name[len(prefix):].strip("/")
            if not relative:
                continue

            table_name = relative.split("/")[0]
            metadata_prefix = f"{prefix}{table_name}/metadata/"

            has_metadata = next(
                client.list_objects(
                    ICEBERG_WAREHOUSE_BUCKET,
                    prefix=metadata_prefix,
                    recursive=False
                ),
                None
            ) is not None

            if has_metadata:
                existing_tables.add(table_name.lower())

        return existing_tables
    except HTTPException:
        raise
    except Exception:
        logger.exception("Không thể kiểm tra dữ liệu bảng trên MinIO")
        raise HTTPException(
            status_code=503,
            detail="Không thể kiểm tra trạng thái kho dữ liệu."
        )


# =========================================================
# SQL HELPERS
# =========================================================

def quote_identifier(name: str) -> str:
    if not isinstance(name, str) or not name:
        raise HTTPException(status_code=400, detail="Tên trường không hợp lệ")

    if len(name) > 128 or any(ord(ch) < 32 for ch in name):
        raise HTTPException(status_code=400, detail="Tên trường chứa ký tự không hợp lệ")

    return '"' + name.replace('"', '""') + '"'


def execute_query(sql: str):
    connection = get_connection()
    try:
        cursor = connection.cursor()
        cursor.execute(sql)

        columns = [item[0] for item in cursor.description] if cursor.description else []
        rows = cursor.fetchall()
        return columns, rows
    except TrinoQueryError:
        logger.exception("Trino query error")
        raise HTTPException(status_code=400, detail="Truy vấn dữ liệu không hợp lệ.")
    except HTTPException:
        raise
    except Exception:
        logger.exception("Lỗi truy vấn dữ liệu")
        raise HTTPException(status_code=500, detail="Lỗi hệ thống khi truy vấn dữ liệu.")
    finally:
        connection.close()


def convert_value(value):
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return value


# =========================================================
# METADATA HELPERS
# =========================================================

def get_schemas() -> list[str]:
    cached: list[str] | None = _cache_get("schemas")
    if cached is not None:
        return cached

    catalog = quote_identifier(TRINO_CATALOG)
    _, rows = execute_query(f"SHOW SCHEMAS FROM {catalog}")
    # Ẩn information_schema để không lộ cấu trúc hệ thống nội bộ
    schemas = [row[0] for row in rows if row[0] != "information_schema"]
    return _cache_set("schemas", schemas)


def get_existing_tables(schema: str) -> list[str]:
    if schema == "information_schema":
        raise HTTPException(status_code=403, detail="Không được phép truy cập schema hệ thống")

    schemas = get_schemas()
    if schema not in schemas:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy schema: {schema}")

    cache_key = f"tables:{schema}"
    cached: list[str] | None = _cache_get(cache_key)
    if cached is not None:
        return cached

    catalog = quote_identifier(TRINO_CATALOG)
    schema_name = quote_identifier(schema)

    _, rows = execute_query(f"SHOW TABLES FROM {catalog}.{schema_name}")
    raw_tables = [row[0] for row in rows]
    existing_in_minio = get_minio_existing_tables(schema)

    tables = [table for table in raw_tables if table.lower() in existing_in_minio]
    return _cache_set(cache_key, tables)


def get_tables_with_metadata(schema: str, user: dict) -> list[dict]:
    existing_tables = get_existing_tables(schema)
    permissions_map = get_dataset_permissions_map(schema)
    visible_tables = []

    for table in existing_tables:
        meta = get_table_permission(schema, table, permissions_map)
        if can_view_table(user, meta):
            visible_tables.append({
                "name": table,
                "owner": meta["owner"],
                "visibility": meta["visibility"],
                "can_delete": can_delete_table(user, meta)
            })

    return visible_tables


def validate_table(schema: str, table: str, user: dict):
    existing_tables = get_existing_tables(schema)
    if table not in existing_tables:
        raise HTTPException(
            status_code=404,
            detail=f"Không tìm thấy bảng hoặc bảng đã bị xóa: {table}"
        )

    meta = get_table_permission(schema, table)
    if not can_view_table(user, meta):
        raise HTTPException(
            status_code=403,
            detail="Bạn không có quyền truy cập bảng dữ liệu riêng tư này"
        )


def get_columns(schema: str, table: str, user: dict):
    validate_table(schema, table, user)

    catalog = quote_identifier(TRINO_CATALOG)
    schema_name = quote_identifier(schema)
    table_name = quote_identifier(table)

    _, rows = execute_query(f"DESCRIBE {catalog}.{schema_name}.{table_name}")

    columns = []
    for row in rows:
        if not row[0]:
            continue
        columns.append({
            "name": row[0],
            "type": row[1],
            "extra": row[2] if len(row) > 2 else "",
            "comment": row[3] if len(row) > 3 else ""
        })

    return columns


# =========================================================
# HEALTH CHECK
# =========================================================

@router.get("/health")
def analytics_health(current_user: dict = Depends(get_current_user)):
    _, rows = execute_query("SELECT 1")
    return {
        "status": "connected",
        "trino": rows[0][0],
        "user": current_user["username"]
    }


# =========================================================
# GET CATALOGS (CHỈ ADMIN)
# =========================================================

@router.get("/catalogs")
def list_catalogs(current_user: dict = Depends(require_admin)):
    _, rows = execute_query("SHOW CATALOGS")
    return {"catalogs": [row[0] for row in rows]}


# =========================================================
# GET SCHEMAS
# =========================================================

@router.get("/schemas")
def list_schemas(current_user: dict = Depends(get_current_user)):
    return {
        "catalog": TRINO_CATALOG,
        "schemas": get_schemas()
    }


# =========================================================
# GET TABLES
# =========================================================

@router.get("/tables")
def list_tables(
    schema: str = Query(default=TRINO_SCHEMA),
    current_user: dict = Depends(get_current_user)
):
    table_details = get_tables_with_metadata(schema, current_user)
    return {
        "catalog": TRINO_CATALOG,
        "schema": schema,
        "tables": [item["name"] for item in table_details],
        "table_details": table_details
    }


def delete_table_from_minio(schema: str, table: str) -> dict:
    _assert_safe_minio_segment(schema, "Schema")
    _assert_safe_minio_segment(table, "Tên bảng")

    client = get_minio_client()
    deleted_lakehouse = 0
    deleted_bronze = 0

    if client.bucket_exists(ICEBERG_WAREHOUSE_BUCKET):
        table_prefix = f"{ICEBERG_WAREHOUSE_PREFIX}/{schema}/{table}/"
        objects = list(
            client.list_objects(
                ICEBERG_WAREHOUSE_BUCKET,
                prefix=table_prefix,
                recursive=True
            )
        )
        for obj in objects:
            client.remove_object(ICEBERG_WAREHOUSE_BUCKET, obj.object_name)
            deleted_lakehouse += 1

    parts = table.rsplit("_", 1)
    if (
        len(parts) == 2
        and len(parts[1]) == 12
        and client.bucket_exists(MINIO_BRONZE_BUCKET)
    ):
        table_digest = parts[1].lower()
        for obj in client.list_objects(
            MINIO_BRONZE_BUCKET,
            prefix="raw/danang/",
            recursive=True
        ):
            digest = hashlib.sha256(obj.object_name.encode("utf-8")).hexdigest()[:12]
            if digest == table_digest:
                client.remove_object(MINIO_BRONZE_BUCKET, obj.object_name)
                deleted_bronze += 1

    return {
        "deleted_lakehouse_objects": deleted_lakehouse,
        "deleted_bronze_objects": deleted_bronze
    }


# =========================================================
# DELETE TABLE (TRINO ICEBERG + MINIO + SQLITE)
# =========================================================

@router.delete("/tables")
def delete_table(
    schema: str = Query(default=TRINO_SCHEMA),
    table: str = Query(...),
    current_user: dict = Depends(get_current_user)
):
    if schema == "information_schema":
        raise HTTPException(status_code=400, detail="Không thể xóa bảng hệ thống")

    validate_table(schema, table, current_user)

    meta = get_table_permission(schema, table)
    if not can_delete_table(current_user, meta):
        raise HTTPException(
            status_code=403,
            detail="Bạn chỉ được xóa bảng do mình tải lên (hoặc cần quyền Admin)!"
        )

    catalog = quote_identifier(TRINO_CATALOG)
    schema_name = quote_identifier(schema)
    table_name = quote_identifier(table)

    execute_query(f"DROP TABLE IF EXISTS {catalog}.{schema_name}.{table_name}")
    minio_result = delete_table_from_minio(schema, table)
    delete_dataset_permission(schema, table)
    invalidate_analytics_cache()

    return {
        "status": "deleted",
        "schema": schema,
        "table": table,
        **minio_result
    }


# =========================================================
# GET COLUMNS
# =========================================================

@router.get("/columns")
def list_columns(
    schema: str,
    table: str,
    current_user: dict = Depends(get_current_user)
):
    cache_key = f"columns:{schema}:{table}"
    cached: dict[str, object] | None = _cache_get(cache_key)
    if cached is not None:
        validate_table(schema, table, current_user)
        return cached

    result: dict[str, object] = {
        "schema": schema,
        "table": table,
        "columns": get_columns(schema, table, current_user)
    }
    return _cache_set(cache_key, result)


# =========================================================
# PREVIEW TABLE
# =========================================================

@router.get("/preview")
def preview_table(
    schema: str,
    table: str,
    limit: int = Query(default=100, ge=1, le=500),
    current_user: dict = Depends(get_current_user)
):
    validate_table(schema, table, current_user)

    cache_key = f"preview:{schema}:{table}:{limit}"
    cached: dict[str, object] | None = _cache_get(cache_key, ttl=PREVIEW_CACHE_TTL)
    if cached is not None:
        return cached

    catalog = quote_identifier(TRINO_CATALOG)
    schema_name = quote_identifier(schema)
    table_name = quote_identifier(table)

    sql = f"SELECT * FROM {catalog}.{schema_name}.{table_name} LIMIT {limit}"
    columns, rows = execute_query(sql)

    data = [
        {column: convert_value(value) for column, value in zip(columns, row)}
        for row in rows
    ]

    result: dict[str, object] = {
        "catalog": TRINO_CATALOG,
        "schema": schema,
        "table": table,
        "columns": columns,
        "total_returned": len(data),
        "data": data
    }
    return _cache_set(cache_key, result)


# =========================================================
# ANALYTICS QUERY MODEL & ENDPOINT
# =========================================================

class AnalyticsQuery(BaseModel):
    schema: str = TRINO_SCHEMA
    table: str
    dimension: str | None = None
    metric: str | None = None
    aggregation: str = "COUNT"
    limit: int = Field(default=100, ge=1, le=500)


@router.post("/query")
def run_analytics_query(
    request: AnalyticsQuery,
    current_user: dict = Depends(get_current_user)
):
    schema = request.schema
    table = request.table

    validate_table(schema, table, current_user)
    columns = get_columns(schema, table, current_user)
    available_columns = {column["name"] for column in columns}

    if request.dimension and request.dimension not in available_columns:
        raise HTTPException(status_code=400, detail="Dimension không tồn tại")

    if request.metric and request.metric not in available_columns:
        raise HTTPException(status_code=400, detail="Metric không tồn tại")

    allowed_aggregations = {"COUNT", "SUM", "AVG", "MIN", "MAX"}
    aggregation = request.aggregation.upper()

    if aggregation not in allowed_aggregations:
        raise HTTPException(status_code=400, detail="Phép tổng hợp không được hỗ trợ")

    if aggregation != "COUNT" and not request.metric:
        raise HTTPException(status_code=400, detail="Vui lòng chọn Metric")

    if aggregation in {"SUM", "AVG"}:
        metric_column = next(
            (column for column in columns if column["name"] == request.metric),
            None
        )
        if not metric_column:
            raise HTTPException(status_code=400, detail="Không tìm thấy Metric")

        metric_type = metric_column["type"].lower()
        numeric_types = (
            "tinyint", "smallint", "integer", "bigint",
            "real", "double", "decimal", "numeric", "float", "int"
        )
        if not metric_type.startswith(numeric_types):
            raise HTTPException(
                status_code=400,
                detail="SUM và AVG chỉ hỗ trợ trường dữ liệu dạng số"
            )

    if aggregation == "COUNT" and not request.metric:
        metric_sql = "COUNT(*)"
    else:
        metric_sql = f"{aggregation}({quote_identifier(request.metric)})"

    table_ref = (
        f"{quote_identifier(TRINO_CATALOG)}."
        f"{quote_identifier(schema)}."
        f"{quote_identifier(table)}"
    )

    if request.dimension:
        dimension_sql = quote_identifier(request.dimension)
        sql = (
            f"SELECT {dimension_sql} AS label, {metric_sql} AS value "
            f"FROM {table_ref} "
            f"GROUP BY {dimension_sql} "
            f"ORDER BY value DESC "
            f"LIMIT {request.limit}"
        )
    else:
        sql = f"SELECT 'Tổng' AS label, {metric_sql} AS value FROM {table_ref}"

    result_columns, rows = execute_query(sql)
    data = [
        {column: convert_value(value) for column, value in zip(result_columns, row)}
        for row in rows
    ]

    return {
        "schema": schema,
        "table": table,
        "aggregation": aggregation,
        "dimension": request.dimension,
        "metric": request.metric,
        "columns": result_columns,
        "total_returned": len(data),
        "data": data
    }