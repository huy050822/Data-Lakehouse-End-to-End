from fastapi import FastAPI, UploadFile, File, HTTPException, Depends, Header
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from minio import Minio
from minio.error import S3Error
import os
import requests
import uuid
import sqlite3
from pathlib import PurePosixPath
from datetime import datetime

app = FastAPI(title="Data Ingestion API with Auth & SQLite")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

DB_FILE = "database.db"

MINIO_ENDPOINT = os.getenv("MINIO_ENDPOINT", "localhost:9000")
MINIO_ACCESS_KEY = os.getenv("MINIO_ACCESS_KEY", "admin")
MINIO_SECRET_KEY = os.getenv("MINIO_SECRET_KEY", "password123")
MINIO_BUCKET = "bronze-danang"

AIRFLOW_URL = os.getenv("AIRFLOW_URL", "http://localhost:8080/api/v1/dags/ingest_danang_data_to_bronze/dagRuns")
AIRFLOW_USERNAME = os.getenv("AIRFLOW_USERNAME", "admin")
AIRFLOW_PASSWORD = os.getenv("AIRFLOW_PASSWORD", "admin")

# Khởi tạo Database và tạo tài khoản mẫu
def init_db():
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    # Bảng người dùng
    cursor.execute('''CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, password TEXT, role TEXT)''')
    # Bảng lưu nhật ký
    cursor.execute('''CREATE TABLE IF NOT EXISTS activity_logs (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        owner_username TEXT,
                        source TEXT,
                        user_role TEXT,
                        time TEXT,
                        status TEXT,
                        status_color TEXT)''')
    
    # Tạo tài khoản mẫu nếu chưa có
    cursor.execute("INSERT OR IGNORE INTO users VALUES ('admin', '123', 'Quản trị viên')")
    cursor.execute("INSERT OR IGNORE INTO users VALUES ('huy', '123', 'Data Engineer')")
    
    # DỌN DẸP NGAY KHI KHỞI ĐỘNG: Xóa các log cũ hơn 10 ngày
    cursor.execute("DELETE FROM activity_logs WHERE datetime(substr(time,7,4) || '-' || substr(time,4,2) || '-' || substr(time,1,2) || ' ' || substr(time,12,8)) < datetime('now', '-10 days')")
    
    conn.commit()
    conn.close()

init_db() # Chạy khi khởi động server

# Hàm ghi log vào Database vĩnh viễn và tự động xóa log quá 10 ngày
def add_log_to_db(owner, source, role, status, status_color):
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    time_now = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
    
    # 1. Thêm log mới vào cơ sở dữ liệu
    cursor.execute("INSERT INTO activity_logs (owner_username, source, user_role, time, status, status_color) VALUES (?, ?, ?, ?, ?, ?)",
                   (owner, source, role, time_now, status, status_color))
    
    # 2. TỰ ĐỘNG DỌN DẸP: Xóa sạch mọi nhật ký của hệ thống cũ hơn 10 ngày tính từ thời điểm hiện tại
    cursor.execute("DELETE FROM activity_logs WHERE datetime(substr(time,7,4) || '-' || substr(time,4,2) || '-' || substr(time,1,2) || ' ' || substr(time,12,8)) < datetime('now', '-10 days')")
    
    conn.commit()
    conn.close()

    
def get_minio_client():
    return Minio(MINIO_ENDPOINT, access_key=MINIO_ACCESS_KEY, secret_key=MINIO_SECRET_KEY, secure=False)

def ensure_bucket(client):
    if not client.bucket_exists(MINIO_BUCKET):
        client.make_bucket(MINIO_BUCKET)

# Hàm ghi log vào Database vĩnh viễn
def add_log_to_db(owner, source, role, status, status_color):
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    time_now = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
    cursor.execute("INSERT INTO activity_logs (owner_username, source, user_role, time, status, status_color) VALUES (?, ?, ?, ?, ?, ?)",
                   (owner, source, role, time_now, status, status_color))
    conn.commit()
    conn.close()


class LoginRequest(BaseModel):
    username: str
    password: str

class DBConnectionConfig(BaseModel):
    host: str
    port: str
    username: str
    password: str
    database: str

# Hàm kiểm tra Token (đơn giản hóa bằng username header cho dễ hiểu)
def get_current_user(x_user_token: str = Header(None)):
    if not x_user_token:
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập")
    return x_user_token

# API Đăng nhập
@app.post("/api/v1/auth/login")
async def login(req: LoginRequest):
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT role FROM users WHERE username=? AND password=?", (req.username, req.password))
    user = cursor.fetchone()
    conn.close()
    
    if user:
        return {"status": "success", "token": req.username, "role": user[0]} # Dùng username làm token tạm
    raise HTTPException(status_code=401, detail="Sai tài khoản hoặc mật khẩu")


@app.post("/api/v1/ingest/upload")
async def upload_file(file: UploadFile = File(...), current_user: str = Depends(get_current_user)):
    filename = PurePosixPath(file.filename.replace("\\", "/")).name
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    unique_id = uuid.uuid4().hex[:8]
    object_name = f"raw/danang/{timestamp}_{unique_id}_{filename}"

    client = get_minio_client()
    try:
        ensure_bucket(client)
        file.file.seek(0)
        client.put_object(MINIO_BUCKET, object_name, file.file, -1, part_size=10*1024*1024)
    except Exception as e:
        add_log_to_db(current_user, filename, "System", "Lỗi upload MinIO", "text-red-600")
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        await file.close()

    # Trigger Airflow
    status_text = "Đã upload MinIO"
    status_color = "text-green-600"
    try:
        response = requests.post(AIRFLOW_URL, json={"conf": {}}, auth=(AIRFLOW_USERNAME, AIRFLOW_PASSWORD))
        if response.status_code in (200, 201):
            status_text = "Thành công"
            status_color = "text-green-600"
        else:
            status_text = "Thất bại"
            status_color = "text-red-600"
    except:
        status_text = "Thất bại"
        status_color = "text-red-600"

    # Ghi log VÀO DATABASE theo đúng người dùng
    add_log_to_db(current_user, filename, current_user, status_text, status_color)
    return {"status": "success"}


@app.get("/api/v1/logs/recent")
async def get_recent_logs(current_user: str = Depends(get_current_user)):
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    # CHỈ SELECT NHỮNG DÒNG CỦA USER NÀY, SẮP XẾP MỚI NHẤT LÊN ĐẦU
    cursor.execute("SELECT id, source, user_role, time, status, status_color FROM activity_logs WHERE owner_username = ? ORDER BY id DESC", (current_user,))
    rows = cursor.fetchall()
    conn.close()
    
    logs = []
    for row in rows:
        logs.append({
            "id": row[0], "source": row[1], "user": row[2], 
            "time": row[3], "status": row[4], "statusColor": row[5]
        })
    return logs