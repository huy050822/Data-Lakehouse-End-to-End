# Hệ thống Quản trị Dữ liệu Tập trung, Bản đồ số Đô thị và Giám sát Camera

Nền tảng quản trị dữ liệu tích hợp kiến trúc Data Lakehouse (MinIO, Apache Airflow, Apache Spark, Apache Iceberg, Trino), bản đồ số WebGIS (MapLibre GL, Turf.js), công cụ báo cáo tự phục vụ (Chart.js) và giám sát camera trực tuyến (HLS/MJPEG/Iframe) kèm kho tư liệu giao thông.



## 1. Kiến trúc và Thành phần chính

| Dịch vụ / Thành phần | Công nghệ | Cổng mặc định | Chức năng |
| :--- | :--- | :--- | :--- |
| Giao diện Web | HTML, Tailwind CSS, JS (ES Modules), MapLibre GL, Chart.js, HLS.js | `8106` | Nhập liệu, WebGIS 3D, dựng biểu đồ kéo thả, xem camera và tư liệu |
| Backend API | FastAPI, SQLite (WAL mode) | `8000` | Xác thực HttpOnly Cookie, chống Brute-force/DDoS/CSRF, upload dữ liệu, GIS, Analytics, Camera |
| Điều phối quy trình | Apache Airflow 2.7.2 (`LocalExecutor`) | `8080` | Kích hoạt và theo dõi DAG nạp dữ liệu tự động `ingest_danang_data_to_bronze` |
| Xử lý dữ liệu | Apache Spark 3.5.6 + Iceberg 1.6.1 + FastAPI | `8090` | Đọc luồng Excel/CSV/JSON, chuẩn hóa cột, ghi bảng Iceberg có khóa tuần tự |
| Truy vấn phân tán | Trino (`iceberg` connector) | `8081` | Thực thi truy vấn SQL trực tiếp trên bảng Iceberg/Parquet |
| Kho lưu trữ đối tượng | MinIO (chuẩn S3) | `9000` (API) / `9001` (Console) | Lưu trữ 3 bucket: `bronze-danang`, `danang-lakehouse`, `camera-media` |
| Siêu dữ liệu & Catalog | PostgreSQL 13 | `5432` (nội bộ Docker) | Lưu Airflow Metadata DB và Iceberg JDBC Catalog |



## 2. Cấu trúc thư mục

```text
project_demo/
├── docker-compose.yml              # Khởi chạy Postgres, MinIO, Airflow, Spark, Trino
├── Dockerfile.airflow              # Image Airflow 2.7.2 + Java 17 + PySpark
├── Dockerfile.spark                # Image Spark Ingestion API (cổng 8090)
├── dags/
│   └── danang_data_dag.py          # DAG điều phối ingest_danang_data_to_bronze
├── trino/
│   └── etc/catalog/
│       └── iceberg.properties      # Cấu hình Trino kết nối Postgres Catalog & MinIO
├── src/
│   ├── iceberg/
│   │   └── danang_iceberg.py       # Chuẩn hóa tên cột SQL & ghi bảng Iceberg
│   └── spark/
│       ├── spark_api.py            # FastAPI nội bộ cho Spark (có threading.Lock)
│       ├── danang_session.py       # Khởi tạo SparkSession (Iceberg + MinIO + JDBC)
│       ├── file_reader.py          # Bộ đọc CSV, JSON, XLS và XLSX streaming
│       ├── ingestion.py            # Luồng tải từ MinIO -> Spark -> Iceberg
│       └── danang_transformers.py  # Module chuẩn hóa nghiệp vụ & Citizen 360
├── backend/
│   ├── .env                        # Biến môi trường bắt buộc (tự tạo theo Mục 4 - Bước 2)
│   ├── settings.py                 # Nạp cấu hình từ backend/.env
│   ├── security.py                 # PBKDF2-SHA256, HttpOnly Session, CSRF, Rate limit/DDoS
│   ├── main.py                     # FastAPI chính: Auth, Upload, Logs, Urban Dots GIS
│   ├── analytics.py                # Router /api/v1/analytics (Trino + Cache + Phân quyền)
│   └── camera.py                   # Router /api/v1/cameras (Video Wall + Media HTTP 206)
└── frontend/
    ├── index.html                  # Giao diện chính (ES Module)
    ├── style.css                   # Style bổ trợ
    ├── all_wards_merged.geojson    # Dữ liệu ranh giới hành chính & thông tin phường/xã
    └── js/
        ├── main.js                 # Điểm khởi chạy ứng dụng
        ├── core/                   # config.js, auth.js, navigation.js, sync-logs.js
        ├── ingestion/              # upload.js
        ├── analytics/              # analytics.js, chart-builder.js, chart-renderer.js, chart-export.js
        ├── map/                    # urban-map.js, map-layers.js, facility-management.js, map-import.js
        └── cameras/                # camera.js
```



## 3. Yêu cầu môi trường

* **Docker Desktop** (khuyến nghị cấp tối thiểu 6 GB RAM cho WSL2/Docker; tổng RAM máy từ 16 GB trở lên để chạy mượt toàn bộ cụm).
* **Python 3.10 trở lên** để chạy Backend FastAPI và máy chủ tĩnh cho Frontend.
* Trình duyệt web hiện đại hỗ trợ ES Modules và WebGL (Chrome, Edge, Firefox).

*(Khuyến nghị trên Windows/WSL2)*: Tạo file `C:\Users\<TenUser>\.wslconfig` để giới hạn RAM cho Docker không chiếm hết bộ nhớ máy chủ:


[wsl2]
memory=6GB
swap=4GB

[experimental]
autoMemoryReclaim=gradual



## 4. Hướng dẫn cài đặt và chạy hệ thống

### Bước 1: Khởi chạy cụm hạ tầng Data Lakehouse (Docker)

Tại thư mục gốc dự án:


docker compose up -d --build


Đợi các container khởi động hoàn tất (khoảng 1–2 phút ở lần đầu) và kiểm tra trạng thái:

docker compose ps



Đảm bảo các container `danang-postgres`, `danang-minio`, `danang-airflow-webserver`, `danang-airflow-scheduler`, `danang-spark`, `danang-trino` đều ở trạng thái `Up` (`danang-airflow-init` ở trạng thái `Exited (0)`).

### Bước 2: Tạo file cấu hình `backend/.env`

Backend bắt buộc đọc các biến cấu hình nhạy cảm từ `backend/.env`. Tạo file `backend/.env` với nội dung mẫu sau (thay đổi mật khẩu theo nhu cầu):

env
# === APPLICATION ===
ENABLE_DOCS=false
DB_FILE=database.db
DOTS_FILE=administrative_dots.geojson

# === CORS & SESSION SECURITY ===
ALLOWED_ORIGINS=http://localhost:8106,[http://127.0.0.1:8106](http://127.0.0.1:8106)
SESSION_COOKIE_NAME=danang_session
SESSION_TTL_SECONDS=28800
COOKIE_SECURE=false
TRUST_PROXY=false

# === DEFAULT ACCOUNTS (Bắt buộc) ===
DEFAULT_ADMIN_PASSWORD=123
DEFAULT_USER_PASSWORD=123

# === RATE LIMIT & UPLOAD LIMITS ===
MAX_LOGIN_ATTEMPTS=5
LOGIN_WINDOW_SECONDS=300
RATE_WINDOW_SECONDS=60
TEMP_BAN_SECONDS=300
BAN_AFTER_VIOLATIONS=5
MAX_CONCURRENT_TRINO_QUERIES=8
MAX_JSON_BODY_BYTES=2097152
MAX_UPLOAD_BYTES=52428800
MAX_MEDIA_BYTES=104857600

# === MINIO (Bắt buộc) ===
MINIO_ENDPOINT=localhost:9000
MINIO_ACCESS_KEY=admin
MINIO_SECRET_KEY=password123
MINIO_SECURE=false
MINIO_BUCKET=bronze-danang
ICEBERG_WAREHOUSE_BUCKET=danang-lakehouse
ICEBERG_WAREHOUSE_PREFIX=iceberg_data
MINIO_MEDIA_BUCKET=camera-media

# === TRINO ===
TRINO_HOST=localhost
TRINO_PORT=8081
TRINO_USER=airflow
TRINO_CATALOG=iceberg
TRINO_SCHEMA=danang_lakehouse

# === AIRFLOW (Bắt buộc) ===
AIRFLOW_URL=http://localhost:8080/api/v1/dags/ingest_danang_data_to_bronze/dagRuns
AIRFLOW_USERNAME=admin
AIRFLOW_PASSWORD=admin



### Bước 3: Cài đặt thư viện và chạy Backend API

Mở terminal tại thư mục `backend/`:

cd backend
pip install fastapi uvicorn python-multipart pydantic minio requests trino
uvicorn main:app --host 0.0.0.0 --port 8000


Khi chạy lần đầu, hệ thống tự động khởi tạo `database.db`, các bảng quản trị và 2 tài khoản mặc định (mật khẩu được tự động băm PBKDF2-HMAC-SHA256):

* `admin` (Quản trị viên) — mật khẩu lấy từ `DEFAULT_ADMIN_PASSWORD`
* `huy` (Data Engineer) — mật khẩu lấy từ `DEFAULT_USER_PASSWORD`

### Bước 4: Khởi chạy Frontend trên cổng 8106

Bắt buộc chạy qua HTTP server tại cổng `8106` (không mở trực tiếp file `index.html` bằng `file://`) để trình duyệt nạp được ES Modules và gửi HttpOnly Cookie hợp lệ theo cấu hình `ALLOWED_ORIGINS`.

Mở terminal mới tại thư mục `frontend/`:


cd frontend
python -m http.server 8106


## 5. Địa chỉ truy cập các dịch vụ

| Dịch vụ | Đường dẫn | Tài khoản mặc định |
| --- | --- | --- |
| Giao diện Web chính | `http://localhost:8106` | `admin` / `huy` (theo `backend/.env`) |
| Backend Health Check | `http://localhost:8000/health` | Không cần |
| Apache Airflow UI | `http://localhost:8080` | `admin` / `admin` |
| MinIO Console | `http://localhost:9001` | `admin` / `password123` |
| Trino UI | `http://localhost:8081` | `airflow` (không mật khẩu) |
| Spark Ingestion API Health | `http://localhost:8090/health` | Không cần |



## 6. Tóm tắt chức năng và phân quyền nhanh

* **Nhập dữ liệu:** Tải lên tệp `.xlsx`, `.xls`, `.csv`, `.json` (tối đa 50 MB), chọn phạm vi hiển thị **Chung** hoặc **Riêng tư**, theo dõi tiến độ xử lý tự động theo từng giây (nhật ký tự xóa sau 10 ngày).
* **Quản lý đô thị (WebGIS):** Tra cứu 94 đơn vị hành chính Đà Nẵng – Quảng Nam và Đặc khu Hoàng Sa, chuyển 3 lớp nền (Bản đồ thường, Vệ tinh, Địa hình), lọc 4 nhóm cơ sở. Riêng tài khoản `admin` có quyền bật chấm điểm, sửa/xóa điểm và Import hàng loạt từ Excel.
* **Bảng thống kê (Low-code BI):** Xem trước tối đa 100 bản ghi, kéo thả trục X/Y, dựng 8 loại biểu đồ với 5 phép tổng hợp (`COUNT`, `SUM`, `AVG`, `MIN`, `MAX`), tùy chỉnh bảng màu và xuất PNG/JPEG/PDF. Tài khoản `admin` xóa được mọi bảng; tài khoản thường chỉ xóa được bảng của mình.
* **Xem camera & Tư liệu giao thông:** Xem Video Wall lưới 2/3/4 cột, toàn màn hình, phóng to từng luồng (HLS, MJPEG, Iframe, MP4), thêm luồng camera mới, tải ảnh/video vi phạm (JPG, PNG, WEBP, MP4, WEBM tối đa 100 MB) hỗ trợ tua video (HTTP 206) và lọc tiếng Việt không dấu. Riêng `admin` có quyền xóa luồng camera và tư liệu.



## 7. Xử lý một số lỗi thường gặp

* **Lỗi `403 Nguồn truy cập (Origin) không được phép`:** Kiểm tra lại bạn đang mở web đúng bằng `http://localhost:8106` hoặc `http://127.0.0.1:8106`, khớp với `ALLOWED_ORIGINS` trong `backend/.env`.
* **Lỗi `401 Vui lòng đăng nhập` ngay sau khi đăng nhập thành công:** Kiểm tra `COOKIE_SECURE=false` khi chạy HTTP nội bộ (`localhost`), và truy cập Frontend/Backend đồng bộ cùng `localhost` (tránh mở Frontend bằng `127.0.0.1` trong khi `API_BASE_URL` trong `js/core/config.js` gọi `localhost`).
* **Lỗi `429` khi đăng nhập hoặc thao tác nhanh:** Cơ chế chống Brute-force/DDoS đang kích hoạt (quá 5 lần đăng nhập sai hoặc vượt giới hạn tần suất yêu cầu); đợi 5 phút hoặc khởi động lại tiến trình Backend trong môi trường dev.
* **Lỗi thiếu biến môi trường khi chạy `uvicorn`:** Đảm bảo file `backend/.env` nằm đúng trong thư mục `backend/` và chứa đủ 8 biến bắt buộc (`DEFAULT_ADMIN_PASSWORD`, `DEFAULT_USER_PASSWORD`, `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `AIRFLOW_URL`, `AIRFLOW_USERNAME`, `AIRFLOW_PASSWORD`).
* **Dừng hệ thống:** Nhấn `Ctrl + C` ở terminal Backend/Frontend và chạy `docker compose down` tại thư mục gốc (dữ liệu Postgres và MinIO vẫn được giữ trong Docker volumes).

