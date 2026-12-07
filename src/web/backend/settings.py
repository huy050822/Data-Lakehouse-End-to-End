import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
ENV_FILE = BASE_DIR / ".env"


def _load_dotenv(env_path: Path = ENV_FILE) -> None:
    """Đọc file .env bằng thư viện chuẩn, ưu tiên biến môi trường hệ thống nếu đã set sẵn."""
    if not env_path.exists():
        return

    with env_path.open("r", encoding="utf-8") as f:
        for raw_line in f:
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].strip()
            if "=" not in line:
                continue

            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip()

            if not key:
                continue

            if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
                value = value[1:-1]
            else:
                if " #" in value:
                    value = value.split(" #", 1)[0].strip()

            os.environ.setdefault(key, value)


_load_dotenv()


def _get_str(name: str, default: str = "") -> str:
    return os.getenv(name, default).strip()


def _get_required(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        raise RuntimeError(f"Thiếu biến môi trường bắt buộc '{name}' trong file backend/.env")
    return value


def _get_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return int(raw.strip())


def _get_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _get_list(name: str, default: str = "") -> list[str]:
    raw = os.getenv(name, default)
    return [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]


# === APPLICATION ===
ENABLE_DOCS = _get_bool("ENABLE_DOCS", False)
DB_FILE = _get_str("DB_FILE", "database.db")
DOTS_FILE = _get_str("DOTS_FILE", "administrative_dots.geojson")

# === CORS & SESSION SECURITY ===
ALLOWED_ORIGINS = _get_list("ALLOWED_ORIGINS", "http://localhost:8106,http://127.0.0.1:8106")
SESSION_COOKIE_NAME = _get_str("SESSION_COOKIE_NAME", "danang_session")
SESSION_TTL_SECONDS = _get_int("SESSION_TTL_SECONDS", 8 * 60 * 60)
COOKIE_SECURE = _get_bool("COOKIE_SECURE", False)
TRUST_PROXY = _get_bool("TRUST_PROXY", False)

# === DEFAULT ACCOUNTS ===
DEFAULT_ADMIN_PASSWORD = _get_required("DEFAULT_ADMIN_PASSWORD")
DEFAULT_USER_PASSWORD = _get_required("DEFAULT_USER_PASSWORD")

# === ANTI-BRUTEFORCE & ANTI-DDOS ===
MAX_LOGIN_ATTEMPTS = _get_int("MAX_LOGIN_ATTEMPTS", 5)
LOGIN_WINDOW_SECONDS = _get_int("LOGIN_WINDOW_SECONDS", 300)
RATE_WINDOW_SECONDS = _get_int("RATE_WINDOW_SECONDS", 60)
TEMP_BAN_SECONDS = _get_int("TEMP_BAN_SECONDS", 300)
BAN_AFTER_VIOLATIONS = _get_int("BAN_AFTER_VIOLATIONS", 5)
MAX_TRACKED_IPS = _get_int("MAX_TRACKED_IPS", 5000)
MAX_CONCURRENT_TRINO_QUERIES = _get_int("MAX_CONCURRENT_TRINO_QUERIES", 8)
MAX_JSON_BODY_BYTES = _get_int("MAX_JSON_BODY_BYTES", 2 * 1024 * 1024)
MAX_UPLOAD_BYTES = _get_int("MAX_UPLOAD_BYTES", 50 * 1024 * 1024)
MAX_MEDIA_BYTES = _get_int("MAX_MEDIA_BYTES", 100 * 1024 * 1024)

# === MINIO ===
MINIO_ENDPOINT = _get_required("MINIO_ENDPOINT")
MINIO_ACCESS_KEY = _get_required("MINIO_ACCESS_KEY")
MINIO_SECRET_KEY = _get_required("MINIO_SECRET_KEY")
MINIO_SECURE = _get_bool("MINIO_SECURE", False)
MINIO_BUCKET = _get_str("MINIO_BUCKET", "bronze-danang")
ICEBERG_WAREHOUSE_BUCKET = _get_str("ICEBERG_WAREHOUSE_BUCKET", "danang-lakehouse")
ICEBERG_WAREHOUSE_PREFIX = _get_str("ICEBERG_WAREHOUSE_PREFIX", "iceberg_data").strip("/")
MINIO_MEDIA_BUCKET = _get_str("MINIO_MEDIA_BUCKET", "camera-media")

# === TRINO ===
TRINO_HOST = _get_str("TRINO_HOST", "localhost")
TRINO_PORT = _get_int("TRINO_PORT", 8081)
TRINO_USER = _get_str("TRINO_USER", "airflow")
TRINO_CATALOG = _get_str("TRINO_CATALOG", "iceberg")
TRINO_SCHEMA = _get_str("TRINO_SCHEMA", "danang_lakehouse")

# === AIRFLOW ===
AIRFLOW_URL = _get_required("AIRFLOW_URL")
AIRFLOW_USERNAME = _get_required("AIRFLOW_USERNAME")
AIRFLOW_PASSWORD = _get_required("AIRFLOW_PASSWORD")