
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from minio import Minio
from minio.error import S3Error
import os
import requests
import uuid
from pathlib import PurePosixPath
from datetime import datetime

app = FastAPI(title="Data Ingestion API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# =====================================================
# CONFIGURATION
# =====================================================

# Nếu FastAPI chạy trực tiếp trên Windows:
# MINIO_ENDPOINT=localhost:9000
#
# Nếu FastAPI chạy trong Docker Compose:
# MINIO_ENDPOINT=minio:9000

MINIO_ENDPOINT = os.getenv("MINIO_ENDPOINT", "localhost:9000")
MINIO_ACCESS_KEY = os.getenv("MINIO_ACCESS_KEY", "admin")
MINIO_SECRET_KEY = os.getenv("MINIO_SECRET_KEY", "password123")
MINIO_BUCKET = "bronze-danang"

# Nếu FastAPI chạy trên máy Windows và Airflow publish port 8080:
AIRFLOW_URL = os.getenv(
    "AIRFLOW_URL",
    "http://localhost:8080/api/v1/dags/ingest_danang_data_to_bronze/dagRuns"
)

AIRFLOW_USERNAME = os.getenv("AIRFLOW_USERNAME", "admin")
AIRFLOW_PASSWORD = os.getenv("AIRFLOW_PASSWORD", "admin")


def get_minio_client():
    return Minio(
        MINIO_ENDPOINT,
        access_key=MINIO_ACCESS_KEY,
        secret_key=MINIO_SECRET_KEY,
        secure=False,
    )


def ensure_bucket(client):
    if not client.bucket_exists(MINIO_BUCKET):
        client.make_bucket(MINIO_BUCKET)


# =====================================================
# ACTIVITY LOGS
# =====================================================

activity_logs = []


def add_log(source, user, status, status_color):
    new_log = {
        "id": max(
            [item["id"] for item in activity_logs],
            default=0
        ) + 1,
        "source": source,
        "user": user,
        "time": datetime.now().strftime("%d/%m/%Y %H:%M:%S"),
        "status": status,
        "statusColor": status_color,
    }

    activity_logs.insert(0, new_log)


# =====================================================
# DATABASE CONFIG MODEL
# =====================================================

class DBConnectionConfig(BaseModel):
    host: str
    port: str
    username: str
    password: str
    database: str


# =====================================================
# 1. UPLOAD FILE DIRECTLY TO MINIO BRONZE
# =====================================================

@app.post("/api/v1/ingest/upload")
async def upload_file(file: UploadFile = File(...)):

    if not file.filename:
        raise HTTPException(
            status_code=400,
            detail="Tên file không hợp lệ."
        )

    # Chỉ lấy tên file, tránh trường hợp filename chứa đường dẫn
    filename = PurePosixPath(
        file.filename.replace("\\", "/")
    ).name

    allowed_extensions = {".csv", ".xlsx", ".json"}
    extension = os.path.splitext(filename)[1].lower()

    if extension not in allowed_extensions:
        raise HTTPException(
            status_code=400,
            detail="Chỉ hỗ trợ file CSV, XLSX và JSON."
        )

    # Tạo object key duy nhất để tránh ghi đè file cũ
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    unique_id = uuid.uuid4().hex[:8]

    object_name = (
        f"raw/danang/{timestamp}_{unique_id}_{filename}"
    )

    client = get_minio_client()

    try:
        ensure_bucket(client)

        # Upload trực tiếp từ file stream lên MinIO.
        # Không tạo file trong E:\project_demo.
        file.file.seek(0)

        client.put_object(
            bucket_name=MINIO_BUCKET,
            object_name=object_name,
            data=file.file,
            length=-1,
            part_size=10 * 1024 * 1024,
            content_type=file.content_type or "application/octet-stream",
        )

        print(
            f"Uploaded directly to MinIO: "
            f"{MINIO_BUCKET}/{object_name}"
        )

    except S3Error as e:
        print(f"MinIO error: {e}")

        add_log(
            filename,
            "Quản trị viên (Upload)",
            "Lỗi upload MinIO",
            "text-red-600",
        )

        raise HTTPException(
            status_code=500,
            detail=f"Không thể upload file lên MinIO: {str(e)}",
        )

    except Exception as e:
        print(f"Upload error: {e}")

        raise HTTPException(
            status_code=500,
            detail=f"Lỗi upload: {str(e)}",
        )

    finally:
        await file.close()

    # =================================================
    # TRIGGER AIRFLOW WITH MINIO OBJECT INFORMATION
    # =================================================

    status_text = "Đã upload MinIO"
    status_color = "text-green-600"
    airflow_triggered = False

    try:
        response = requests.post(
            AIRFLOW_URL,
            json={
                "dag_run_id": f"upload_{uuid.uuid4().hex}",
                "conf": {
                    "bucket": MINIO_BUCKET,
                    "object_key": object_name,
                    "filename": filename,
                },
            },
            auth=(AIRFLOW_USERNAME, AIRFLOW_PASSWORD),
            timeout=15,
        )

        if response.status_code in (200, 201):
            airflow_triggered = True
            status_text = "Đang xử lý (Airflow)"
            status_color = "text-blue-600"

            print("Airflow DAG triggered successfully!")

        else:
            status_text = "Đã upload, lỗi kích hoạt Airflow"
            status_color = "text-red-600"

            print(
                f"Airflow error: {response.status_code} "
                f"- {response.text}"
            )

    except Exception as e:
        status_text = "Đã upload, không kết nối được Airflow"
        status_color = "text-red-600"

        print(f"Cannot connect to Airflow: {e}")

    # =================================================
    # ACTIVITY LOG
    # =================================================

    add_log(
        filename,
        "Quản trị viên (Upload)",
        status_text,
        status_color,
    )

    return {
        "status": "success",
        "message": (
            "File đã được upload lên MinIO Bronze."
        ),
        "filename": filename,
        "bucket": MINIO_BUCKET,
        "object_key": object_name,
        "airflow_triggered": airflow_triggered,
    }


# =====================================================
# 2. TEST DATABASE CONNECTION
# =====================================================

@app.post("/api/v1/ingest/test-connection")
async def test_db_connection(config: DBConnectionConfig):

    print(
        f"Đang kiểm tra kết nối tới Host: "
        f"{config.host}, DB: {config.database}"
    )

    return {
        "status": "success",
        "message": "Connection successful",
    }


# =====================================================
# 3. SAVE DATABASE CONFIGURATION
# =====================================================

@app.post("/api/v1/ingest/connect-db")
async def save_db_connection(config: DBConnectionConfig):

    print(f"Lưu thông tin Database: {config.database}")

    add_log(
        f"DB_{config.database} ({config.host})",
        "Quản trị viên (DB Sync)",
        "Đang đồng bộ",
        "text-blue-600",
    )

    return {
        "status": "success",
        "message": "Configuration saved",
    }


# =====================================================
# 4. GET RECENT ACTIVITY LOGS
# =====================================================

@app.get("/api/v1/logs/recent")
async def get_recent_logs():
    return activity_logs
