from fastapi import (
    FastAPI,
    UploadFile,
    File,
    Form,
    HTTPException,
    Depends,
    Request,
    Response
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from minio import Minio
from camera import router as cameras_router
import os
import requests
import uuid
import sqlite3
import logging
import json
import hashlib
import re
import threading
from pathlib import PurePosixPath
from datetime import datetime
from urllib.parse import quote
from typing import Literal

from analytics import router as analytics_router
from settings import (
    AIRFLOW_PASSWORD,
    AIRFLOW_URL,
    AIRFLOW_USERNAME,
    ALLOWED_ORIGINS,
    DEFAULT_ADMIN_PASSWORD,
    DEFAULT_USER_PASSWORD,
    DOTS_FILE,
    ENABLE_DOCS,
    MAX_JSON_BODY_BYTES,
    MAX_MEDIA_BYTES,
    MAX_UPLOAD_BYTES,
    MINIO_ACCESS_KEY,
    MINIO_BUCKET,
    MINIO_ENDPOINT,
    MINIO_SECRET_KEY,
    MINIO_SECURE,
    SESSION_COOKIE_NAME,
    TRINO_SCHEMA,
)
from security import (
    check_login_rate_limit,
    clear_login_failures,
    clear_session_cookie,
    check_ddos_protection,
    create_session,
    get_client_ip,
    get_current_user,
    get_db_connection,
    hash_password,
    init_security_tables,
    is_allowed_origin,
    migrate_plaintext_passwords,
    record_login_failure,
    require_admin,
    revoke_session,
    set_session_cookie,
    verify_password,
)


# =========================================================
# APPLICATION & SECURITY MIDDLEWARE
# =========================================================

app = FastAPI(
    title="Data Ingestion API",
    docs_url="/docs" if ENABLE_DOCS else None,
    redoc_url="/redoc" if ENABLE_DOCS else None,
    openapi_url="/openapi.json" if ENABLE_DOCS else None,
)

app.add_middleware(GZipMiddleware, minimum_size=1000)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
)


@app.middleware("http")
async def security_and_csrf_middleware(request: Request, call_next):
    ddos_result = check_ddos_protection(request)
    if ddos_result:
        status_code, detail = ddos_result
        return JSONResponse(status_code=status_code, content={"detail": detail})

    content_length_header = request.headers.get("content-length")
    if content_length_header is not None:
        try:
            content_length = int(content_length_header)
        except ValueError:
            return JSONResponse(
                status_code=400,
                content={"detail": "Header Content-Length không hợp lệ."}
            )

        if content_length < 0:
            return JSONResponse(
                status_code=400,
                content={"detail": "Header Content-Length không hợp lệ."}
            )

        path = request.url.path.rstrip("/")
        multipart_overhead_bytes = 1024 * 1024
        if path == "/api/v1/cameras/media":
            max_body_bytes = MAX_MEDIA_BYTES + multipart_overhead_bytes
        elif path == "/api/v1/ingest/upload":
            max_body_bytes = MAX_UPLOAD_BYTES + multipart_overhead_bytes
        else:
            max_body_bytes = MAX_JSON_BODY_BYTES

        if content_length > max_body_bytes:
            return JSONResponse(
                status_code=413,
                content={"detail": "Kích thước request vượt quá giới hạn cho phép."}
            )

    # Chống CSRF cho mọi thao tác thay đổi dữ liệu khi dùng cookie
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        if not is_allowed_origin(request):
            return JSONResponse(
                status_code=403,
                content={"detail": "Nguồn truy cập (Origin) không được phép."}
            )

    response = await call_next(request)

    # Gắn các HTTP Security Headers chống Clickjacking, MIME sniffing, rò rỉ Referrer
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"

    return response


app.include_router(analytics_router)
app.include_router(cameras_router)
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("data-ingestion")


# =========================================================
# CONFIGURATION
# =========================================================

_dots_lock = threading.Lock()


# =========================================================
# INITIALIZE DATABASE
# =========================================================

def init_db():
    init_security_tables()
    conn = get_db_connection()
    cursor = conn.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY,
            password TEXT,
            role TEXT
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS activity_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            owner_username TEXT,
            source TEXT,
            user_role TEXT,
            time TEXT,
            status TEXT,
            status_color TEXT,
            dag_run_id TEXT
        )
    """)

    try:
        cursor.execute("ALTER TABLE activity_logs ADD COLUMN dag_run_id TEXT")
    except sqlite3.OperationalError:
        pass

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

    # Tạo tài khoản mặc định bằng mật khẩu đã hash (nếu chưa có)
    cursor.execute(
        "INSERT OR IGNORE INTO users (username, password, role) VALUES (?, ?, ?)",
        ("admin", hash_password(DEFAULT_ADMIN_PASSWORD), "Quản trị viên")
    )

    cursor.execute(
        "INSERT OR IGNORE INTO users (username, password, role) VALUES (?, ?, ?)",
        ("huy", hash_password(DEFAULT_USER_PASSWORD), "Data Engineer")
    )

    # Xóa log cũ hơn 10 ngày
    cursor.execute("""
        DELETE FROM activity_logs
        WHERE datetime(
            substr(time, 7, 4) || '-' ||
            substr(time, 4, 2) || '-' ||
            substr(time, 1, 2) || ' ' ||
            substr(time, 12, 8)
        ) < datetime('now', '-10 days')
    """)

    conn.commit()
    conn.close()

    # Tự động hash mọi mật khẩu plaintext cũ còn trong database.db
    migrate_plaintext_passwords()


init_db()


# =========================================================
# HELPERS
# =========================================================

def clean_table_name(filename: str) -> str:
    name = os.path.splitext(os.path.basename(filename))[0]
    name = name.lower()
    name = re.sub(r"[^a-z0-9_]", "_", name)
    name = re.sub(r"_+", "_", name)
    name = name.strip("_")
    return name or "uploaded_data"


def build_iceberg_table_name(filename: str, object_key: str) -> str:
    digest = hashlib.sha256(object_key.encode("utf-8")).hexdigest()[:12]
    return f"{clean_table_name(filename)}_{digest}"


def sanitize_filename(raw_name: str) -> str:
    name = PurePosixPath(raw_name.replace("\\", "/")).name
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip()
    if not name or name in {".", ".."} or len(name) > 180:
        raise HTTPException(status_code=400, detail="Tên file không hợp lệ")
    return name


def save_dataset_permission(
    schema_name: str,
    table_name: str,
    owner_username: str,
    visibility: str
):
    conn = get_db_connection()
    cursor = conn.cursor()
    time_now = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
    cursor.execute(
        """
        INSERT OR REPLACE INTO dataset_permissions
        (schema_name, table_name, owner_username, visibility, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (schema_name, table_name.lower(), owner_username, visibility, time_now)
    )
    conn.commit()
    conn.close()


def _read_dots_file() -> dict:
    if not os.path.exists(DOTS_FILE):
        return {"type": "FeatureCollection", "features": []}
    try:
        with open(DOTS_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("features"), list):
            return data
    except Exception:
        logger.exception("Lỗi đọc file %s", DOTS_FILE)
    return {"type": "FeatureCollection", "features": []}


def _write_dots_file_atomic(data: dict):
    tmp_path = f"{DOTS_FILE}.tmp.{uuid.uuid4().hex}"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=4)
    os.replace(tmp_path, DOTS_FILE)


# =========================================================
# REQUEST MODELS (STRICT VALIDATION)
# =========================================================

class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class DotProperties(BaseModel):
    id: str = Field(..., min_length=1, max_length=128, pattern=r"^[a-zA-Z0-9_-]+$")
    name: str = Field(..., min_length=1, max_length=200)
    type: Literal["y_te", "cong_an", "truong_hoc", "khac"] = "khac"
    dia_chi: str = Field(default="", max_length=300)
    sdt: str = Field(default="", max_length=60)
    created_at: str = Field(default="", max_length=64)


class DotGeometry(BaseModel):
    type: Literal["Point"] = "Point"
    coordinates: list[float] = Field(..., min_length=2, max_length=2)

    @field_validator("coordinates")
    @classmethod
    def validate_coordinates(cls, coords: list[float]) -> list[float]:
        lng, lat = coords
        if not (-180.0 <= lng <= 180.0) or not (-90.0 <= lat <= 90.0):
            raise ValueError("Tọa độ kinh độ/vĩ độ nằm ngoài phạm vi hợp lệ")
        return coords


class UrbanDotFeature(BaseModel):
    type: Literal["Feature"] = "Feature"
    properties: DotProperties
    geometry: DotGeometry


# =========================================================
# AUTHENTICATION API
# =========================================================

@app.post("/api/v1/auth/login")
async def login(req: LoginRequest, request: Request, response: Response):
    username = req.username.strip()
    client_ip = get_client_ip(request)
    check_login_rate_limit(client_ip, username)

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT username, password, role FROM users WHERE username = ?",
        (username,)
    )
    user = cursor.fetchone()
    conn.close()

    if not user or not verify_password(req.password, user["password"]):
        record_login_failure(client_ip, username)
        raise HTTPException(status_code=401, detail="Sai tài khoản hoặc mật khẩu")

    clear_login_failures(client_ip, username)
    raw_token = create_session(user["username"], user["role"], client_ip)
    set_session_cookie(response, raw_token)

    return {
        "status": "success",
        "username": user["username"],
        "role": user["role"],
        "is_admin": user["username"] == "admin"
    }


@app.get("/api/v1/auth/me")
async def auth_me(current_user: dict = Depends(get_current_user)):
    return {
        "username": current_user["username"],
        "role": current_user["role"],
        "is_admin": current_user["is_admin"]
    }


@app.post("/api/v1/auth/logout")
async def logout(request: Request, response: Response):
    raw_token = request.cookies.get(SESSION_COOKIE_NAME)
    revoke_session(raw_token)
    clear_session_cookie(response)
    return {"status": "success"}


# =========================================================
# URBAN DOTS MANAGEMENT API
# =========================================================

@app.get("/api/v1/urban/dots")
async def get_urban_dots(current_user: dict = Depends(get_current_user)):
    """Chỉ tài khoản đã đăng nhập mới được lấy danh sách điểm."""
    with _dots_lock:
        return _read_dots_file()


@app.post("/api/v1/urban/dots")
async def add_urban_dot(
    feature: UrbanDotFeature,
    current_user: dict = Depends(require_admin)
):
    """Chỉ tài khoản Admin đã xác thực phiên mới được thêm điểm."""
    with _dots_lock:
        data = _read_dots_file()
        data["features"].append(feature.model_dump())
        _write_dots_file_atomic(data)

    return {"status": "success", "message": "Đã lưu điểm thành công"}


@app.put("/api/v1/urban/dots/{dot_id}")
async def update_urban_dot(
    dot_id: str,
    payload: UrbanDotFeature,
    current_user: dict = Depends(require_admin)
):
    """Chỉ Admin mới được sửa điểm."""
    with _dots_lock:
        data = _read_dots_file()
        updated = False
        feature_dict = payload.model_dump()
        feature_dict["properties"]["id"] = dot_id

        for i, feature in enumerate(data["features"]):
            if feature.get("properties", {}).get("id") == dot_id:
                data["features"][i] = feature_dict
                updated = True
                break

        if not updated:
            raise HTTPException(status_code=404, detail="Không tìm thấy điểm cần cập nhật")

        _write_dots_file_atomic(data)

    return {"status": "success", "message": "Đã cập nhật điểm"}


@app.delete("/api/v1/urban/dots/{dot_id}")
async def delete_urban_dot(
    dot_id: str,
    current_user: dict = Depends(require_admin)
):
    """Chỉ Admin mới được xóa điểm."""
    with _dots_lock:
        data = _read_dots_file()
        before_count = len(data["features"])
        data["features"] = [
            f for f in data["features"]
            if f.get("properties", {}).get("id") != dot_id
        ]

        if len(data["features"]) == before_count:
            raise HTTPException(status_code=404, detail="Không tìm thấy điểm cần xóa")

        _write_dots_file_atomic(data)

    return {"status": "success", "message": "Đã xóa điểm"}


# =========================================================
# ACTIVITY LOGS & AIRFLOW SYNC
# =========================================================

def add_log_to_db(owner, source, role, status, status_color, dag_run_id=None):
    conn = get_db_connection()
    cursor = conn.cursor()
    time_now = datetime.now().strftime("%d/%m/%Y %H:%M:%S")

    cursor.execute(
        """
        INSERT INTO activity_logs
        (owner_username, source, user_role, time, status, status_color, dag_run_id)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (owner, source, role, time_now, status, status_color, dag_run_id)
    )

    cursor.execute("""
        DELETE FROM activity_logs
        WHERE datetime(
            substr(time, 7, 4) || '-' ||
            substr(time, 4, 2) || '-' ||
            substr(time, 1, 2) || ' ' ||
            substr(time, 12, 8)
        ) < datetime('now', '-10 days')
    """)

    conn.commit()
    conn.close()


def sync_airflow_log_statuses(owner_username: str):
    conn = get_db_connection()
    cursor = conn.cursor()

    cursor.execute(
        """
        SELECT id, dag_run_id
        FROM activity_logs
        WHERE owner_username = ?
          AND status = 'Đang xử lý'
          AND dag_run_id IS NOT NULL
        """,
        (owner_username,)
    )
    pending_rows = cursor.fetchall()

    for row in pending_rows:
        encoded_run_id = quote(row["dag_run_id"], safe="")
        status_url = f"{AIRFLOW_URL.rstrip('/')}/{encoded_run_id}"

        try:
            res = requests.get(
                status_url,
                auth=(AIRFLOW_USERNAME, AIRFLOW_PASSWORD),
                timeout=5
            )
            if res.status_code != 200:
                continue

            state = (res.json().get("state") or "").lower()

            if state == "success":
                cursor.execute(
                    "UPDATE activity_logs SET status = ?, status_color = ? WHERE id = ?",
                    ("Hoàn Thành", "text-green-600", row["id"])
                )
            elif state == "failed":
                cursor.execute(
                    "UPDATE activity_logs SET status = ?, status_color = ? WHERE id = ?",
                    ("Thất bại", "text-red-600", row["id"])
                )
        except requests.RequestException as e:
            logger.warning("Không kiểm tra được trạng thái Airflow (%s): %s", row["dag_run_id"], e)

    conn.commit()
    conn.close()


# =========================================================
# MINIO HELPERS
# =========================================================

def get_minio_client():
    return Minio(
        MINIO_ENDPOINT,
        access_key=MINIO_ACCESS_KEY,
        secret_key=MINIO_SECRET_KEY,
        secure=MINIO_SECURE
    )


def ensure_bucket(client):
    if not client.bucket_exists(MINIO_BUCKET):
        client.make_bucket(MINIO_BUCKET)
        logger.info("Created MinIO bucket: %s", MINIO_BUCKET)


# =========================================================
# FILE UPLOAD API
# =========================================================

@app.post("/api/v1/ingest/upload")
async def upload_file(
    file: UploadFile = File(...),
    visibility: str = Form("public"),
    current_user: dict = Depends(get_current_user)
):
    username = current_user["username"]
    visibility = (visibility or "public").strip().lower()
    if visibility not in {"public", "private"}:
        raise HTTPException(
            status_code=400,
            detail="Chế độ hiển thị chỉ hỗ trợ public hoặc private"
        )

    if not file.filename:
        raise HTTPException(status_code=400, detail="Tên file không hợp lệ")

    filename = sanitize_filename(file.filename)
    allowed_extensions = {".csv", ".xlsx", ".xls", ".json"}
    extension = os.path.splitext(filename.lower())[1]

    if extension not in allowed_extensions:
        raise HTTPException(
            status_code=400,
            detail="Chỉ hỗ trợ CSV, XLSX, XLS và JSON"
        )

    # Kiểm tra kích thước file (chống DoS upload file quá lớn)
    file.file.seek(0, os.SEEK_END)
    file_size = file.file.tell()
    file.file.seek(0)

    if file_size <= 0:
        await file.close()
        raise HTTPException(status_code=400, detail="File tải lên rỗng")

    if file_size > MAX_UPLOAD_BYTES:
        await file.close()
        raise HTTPException(
            status_code=413,
            detail=f"File vượt quá giới hạn cho phép ({MAX_UPLOAD_BYTES // (1024 * 1024)} MB)"
        )

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    unique_id = uuid.uuid4().hex[:8]
    object_name = f"raw/danang/{timestamp}_{unique_id}_{filename}"

    client = get_minio_client()

    try:
        ensure_bucket(client)
        file.file.seek(0)
        client.put_object(
            MINIO_BUCKET,
            object_name,
            file.file,
            length=file_size
        )
        logger.info("Uploaded file to MinIO: %s (user=%s)", object_name, username)
    except Exception:
        logger.exception("MinIO upload failed")
        add_log_to_db(username, filename, username, "Lỗi upload MinIO", "text-red-600")
        raise HTTPException(status_code=500, detail="Không thể lưu file lên kho dữ liệu.")
    finally:
        await file.close()

    status_text = "Đã upload MinIO"
    status_color = "text-green-600"
    airflow_triggered = False
    dag_run_id = None
    dag_conf = {
        "bucket": MINIO_BUCKET,
        "object_key": object_name,
        "filename": filename
    }

    try:
        response = requests.post(
            AIRFLOW_URL,
            json={"conf": dag_conf},
            auth=(AIRFLOW_USERNAME, AIRFLOW_PASSWORD),
            timeout=30
        )

        if response.status_code in (200, 201):
            airflow_triggered = True
            dag_run_id = response.json().get("dag_run_id")
            status_text = "Đang xử lý"
            status_color = "text-blue-600"
            logger.info("Airflow DAG triggered: %s (dag_run_id=%s)", object_name, dag_run_id)
        else:
            status_text = f"Thất bại {response.status_code}"
            status_color = "text-red-600"
            logger.error("Airflow response %s: %s", response.status_code, response.text)
    except requests.RequestException:
        status_text = "Lỗi kết nối Airflow"
        status_color = "text-red-600"
        logger.exception("Airflow connection failed")

    table_name = build_iceberg_table_name(filename, object_name)
    save_dataset_permission(
        TRINO_SCHEMA,
        table_name,
        username,
        visibility
    )

    add_log_to_db(username, filename, username, status_text, status_color, dag_run_id)

    return {
        "status": "success",
        "filename": filename,
        "airflow_triggered": airflow_triggered,
        "airflow_status": status_text
    }


# =========================================================
# RECENT ACTIVITY LOGS
# =========================================================

@app.get("/api/v1/logs/recent")
async def get_recent_logs(current_user: dict = Depends(get_current_user)):
    username = current_user["username"]
    sync_airflow_log_statuses(username)

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT id, source, user_role, time, status, status_color
        FROM activity_logs
        WHERE owner_username = ?
        ORDER BY id DESC
        """,
        (username,)
    )
    rows = cursor.fetchall()
    conn.close()

    return [
        {
            "id": row["id"],
            "source": row["source"],
            "user": row["user_role"],
            "time": row["time"],
            "status": row["status"],
            "statusColor": row["status_color"]
        }
        for row in rows
    ]


# =========================================================
# HEALTH CHECK (KHÔNG LỘ CẤU HÌNH NỘI BỘ)
# =========================================================

@app.get("/health")
async def health_check():
    return {"status": "healthy"}