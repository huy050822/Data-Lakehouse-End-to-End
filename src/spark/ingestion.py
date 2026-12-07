import hashlib
import os
import re
import tempfile

from minio import Minio
from minio.error import S3Error

from src.spark.danang_session import get_spark_session

from src.spark.file_reader import read_file

from src.iceberg.danang_iceberg import (
    clean_columns,
    write_new_table
)


def get_minio_client():

    endpoint = os.getenv(
        "MINIO_ENDPOINT",
        "minio:9000"
    )

    secure = (
        os.getenv(
            "MINIO_SECURE",
            "false"
        ).lower() == "true"
    )

    return Minio(

        endpoint,

        access_key=os.getenv(
            "MINIO_ACCESS_KEY",
            "admin"
        ),

        secret_key=os.getenv(
            "MINIO_SECRET_KEY",
            "password123"
        ),

        secure=secure
    )


def ensure_bucket(client, bucket):

    if not client.bucket_exists(bucket):

        client.make_bucket(bucket)


def clean_table_name(filename):

    name = os.path.splitext(
        os.path.basename(filename)
    )[0]

    name = name.lower()

    name = re.sub(
        r"[^a-z0-9_]",
        "_",
        name
    )

    name = re.sub(
        r"_+",
        "_",
        name
    )

    name = name.strip("_")

    return name or "uploaded_data"


def ingest_file(
    bucket: str,
    object_key: str,
    filename: str
):

    client = get_minio_client()

    warehouse_bucket = os.getenv(
        "ICEBERG_WAREHOUSE_BUCKET",
        "danang-lakehouse"
    )

    ensure_bucket(
        client,
        warehouse_bucket
    )

    digest = hashlib.sha256(
        object_key.encode("utf-8")
    ).hexdigest()[:12]

    table_name = (
        f"{clean_table_name(filename)}_{digest}"
    )

    namespace = os.getenv(
        "ICEBERG_NAMESPACE",
        "danang_lakehouse"
    )

    catalog = os.getenv(
        "ICEBERG_CATALOG_NAME",
        "iceberg"
    )

    full_table_name = (
        f"{catalog}.{namespace}.{table_name}"
    )

    suffix = os.path.splitext(
        filename
    )[1].lower()

    temp_path = None

    spark = None

    try:

        # =========================
        # DOWNLOAD FROM MINIO
        # =========================

        with tempfile.NamedTemporaryFile(
            delete=False,
            suffix=suffix
        ) as temp_file:

            temp_path = temp_file.name

            response = client.get_object(
                bucket,
                object_key
            )

            try:

                for chunk in response.stream(
                    32 * 1024
                ):

                    temp_file.write(chunk)

            finally:

                response.close()

                response.release_conn()

        # =========================
        # START SPARK
        # =========================

        spark = get_spark_session()

        spark.sql(
            f"CREATE NAMESPACE IF NOT EXISTS "
            f"{catalog}.{namespace}"
        )

        # =========================
        # CHECK EXISTING TABLE
        # =========================

        if spark.catalog.tableExists(
            full_table_name
        ):

            return {
                "status": "already_ingested",
                "table": full_table_name,
                "object_key": object_key
            }

        # =========================
        # READ FILE
        # =========================

        df = read_file(
            spark,
            temp_path,
            filename
        )

        # =========================
        # CLEAN COLUMNS
        # =========================

        df = clean_columns(df)

        # =========================
        # WRITE ICEBERG
        # =========================

        write_new_table(
            df,
            full_table_name
        )

        snap = spark.sql(
            f"SELECT summary['total-records'] AS total_rows "
            f"FROM {full_table_name}.snapshots "
            f"ORDER BY committed_at DESC LIMIT 1"
        ).first()
        row_count = int(snap["total_rows"]) if snap and snap["total_rows"] else 0

        return {

            "status": "created",

            "table": full_table_name,

            "rows": row_count,

            "columns": df.columns,

            "object_key": object_key

        }

    except S3Error as exc:

        raise RuntimeError(
            f"MinIO error: {exc}"
        ) from exc

    finally:
        if temp_path and os.path.exists(temp_path):

            os.remove(temp_path)