import hashlib
import hmac
import secrets
import sqlite3
import threading
import time
from collections import defaultdict, deque
from urllib.parse import urlparse
from contextlib import contextmanager
from fastapi import Depends, HTTPException, Request, Response
from settings import (
    ALLOWED_ORIGINS,
    BAN_AFTER_VIOLATIONS,
    COOKIE_SECURE,
    DB_FILE,
    LOGIN_WINDOW_SECONDS,
    MAX_CONCURRENT_TRINO_QUERIES,
    MAX_JSON_BODY_BYTES,
    MAX_LOGIN_ATTEMPTS,
    MAX_TRACKED_IPS,
    MAX_UPLOAD_BYTES,
    RATE_WINDOW_SECONDS,
    SESSION_COOKIE_NAME,
    SESSION_TTL_SECONDS,
    TEMP_BAN_SECONDS,
    TRUST_PROXY,
)

PBKDF2_ITERATIONS = 310_000

_rate_lock = threading.Lock()
_failed_attempts: dict[str, deque[float]] = defaultdict(deque)

def get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_FILE, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_security_tables():
    conn = get_db_connection()
    cursor = conn.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS user_sessions (
            token_hash TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            role TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            expires_at INTEGER NOT NULL,
            ip_address TEXT
        )
    """)

    cursor.execute("""
        CREATE INDEX IF NOT EXISTS idx_user_sessions_expires
        ON user_sessions (expires_at)
    """)

    conn.commit()
    conn.close()

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${dk.hex()}"


def is_password_hashed(stored_value: str | None) -> bool:
    return isinstance(stored_value, str) and stored_value.startswith("pbkdf2_sha256$")


def verify_password(plain_password: str, stored_value: str | None) -> bool:
    if not plain_password or not stored_value:
        return False

    if not is_password_hashed(stored_value):
        return hmac.compare_digest(plain_password, stored_value)

    try:
        _, iter_str, salt_hex, hash_hex = stored_value.split("$", 3)
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        actual = hashlib.pbkdf2_hmac(
            "sha256",
            plain_password.encode("utf-8"),
            salt,
            iterations
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def migrate_plaintext_passwords():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT username, password FROM users")
    rows = cursor.fetchall()

    for row in rows:
        if row["password"] and not is_password_hashed(row["password"]):
            cursor.execute(
                "UPDATE users SET password = ? WHERE username = ?",
                (hash_password(row["password"]), row["username"])
            )

    conn.commit()
    conn.close()

def get_client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _prune_attempts(key: str, now: float):
    attempts = _failed_attempts[key]
    while attempts and now - attempts[0] > LOGIN_WINDOW_SECONDS:
        attempts.popleft()
    if not attempts:
        _failed_attempts.pop(key, None)


def check_login_rate_limit(ip: str, username: str):
    now = time.time()
    keys = (f"ip:{ip}", f"user:{ip}:{username.lower()}")
    with _rate_lock:
        for key in keys:
            _prune_attempts(key, now)
            if len(_failed_attempts.get(key, ())) >= MAX_LOGIN_ATTEMPTS:
                raise HTTPException(
                    status_code=429,
                    detail="Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau 5 phút."
                )


def record_login_failure(ip: str, username: str):
    now = time.time()
    with _rate_lock:
        _failed_attempts[f"ip:{ip}"].append(now)
        _failed_attempts[f"user:{ip}:{username.lower()}"].append(now)


def clear_login_failures(ip: str, username: str):
    with _rate_lock:
        _failed_attempts.pop(f"user:{ip}:{username.lower()}", None)

def _hash_session_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_session(username: str, role: str, ip_address: str) -> str:
    raw_token = secrets.token_urlsafe(32)
    token_hash = _hash_session_token(raw_token)
    now = int(time.time())
    expires_at = now + SESSION_TTL_SECONDS

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM user_sessions WHERE expires_at <= ?", (now,))
    cursor.execute(
        """
        INSERT INTO user_sessions
        (token_hash, username, role, created_at, expires_at, ip_address)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (token_hash, username, role, now, expires_at, ip_address)
    )
    conn.commit()
    conn.close()
    return raw_token


def revoke_session(raw_token: str | None):
    if not raw_token:
        return
    token_hash = _hash_session_token(raw_token)
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM user_sessions WHERE token_hash = ?", (token_hash,))
    conn.commit()
    conn.close()


def set_session_cookie(response: Response, raw_token: str):
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        max_age=SESSION_TTL_SECONDS,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        path="/"
    )


def clear_session_cookie(response: Response):
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        path="/"
    )

def get_current_user(request: Request) -> dict:
    raw_token = request.cookies.get(SESSION_COOKIE_NAME)
    if not raw_token:
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập")

    token_hash = _hash_session_token(raw_token)
    now = int(time.time())

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT s.username, s.role, s.expires_at, u.username AS db_user
        FROM user_sessions s
        LEFT JOIN users u ON u.username = s.username
        WHERE s.token_hash = ?
        """,
        (token_hash,)
    )
    row = cursor.fetchone()

    if not row or not row["db_user"] or row["expires_at"] <= now:
        if row:
            cursor.execute("DELETE FROM user_sessions WHERE token_hash = ?", (token_hash,))
            conn.commit()
        conn.close()
        raise HTTPException(status_code=401, detail="Phiên đăng nhập đã hết hạn hoặc không hợp lệ")

    conn.close()

    username = row["username"]
    return {
        "username": username,
        "role": row["role"],
        "is_admin": username == "admin"
    }


def require_admin(current_user: dict = Depends(get_current_user)) -> dict:
    if not current_user.get("is_admin"):
        raise HTTPException(
            status_code=403,
            detail="Chỉ tài khoản Quản trị viên mới có quyền thực hiện thao tác này!"
        )
    return current_user

def is_allowed_origin(request: Request) -> bool:
    origin = request.headers.get("origin")
    if origin:
        return origin.rstrip("/") in ALLOWED_ORIGINS

    referer = request.headers.get("referer")
    if referer:
        parsed = urlparse(referer)
        referer_origin = f"{parsed.scheme}://{parsed.netloc}".rstrip("/")
        return referer_origin in ALLOWED_ORIGINS

    return False


# Giới hạn số request / phút theo từng nhóm API
ROUTE_RATE_LIMITS = (
    ("/api/v1/auth/login", 10),
    ("/api/v1/ingest/upload", 10),
    ("/api/v1/analytics/query", 30),
    ("/api/v1/analytics/preview", 30),
    ("/api/v1/logs/recent", 120),   # Cho phép polling 1s/lần khi đang xử lý DAG
    ("/api/v1/", 100),
)

_ddos_lock = threading.Lock()
_ip_requests: dict[str, deque[float]] = defaultdict(deque)
_ip_violations: dict[str, deque[float]] = defaultdict(deque)
_banned_ips: dict[str, float] = {}

_trino_semaphore = threading.BoundedSemaphore(MAX_CONCURRENT_TRINO_QUERIES)


def get_real_client_ip(request: Request) -> str:
    """
    Chỉ tin X-Forwarded-For khi chạy sau Reverse Proxy (Nginx/Cloudflare)
    và đã bật TRUST_PROXY=true. Nếu không, kẻ tấn công có thể giả mạo header để vượt rate limit.
    """
    if TRUST_PROXY:
        xff = request.headers.get("x-forwarded-for")
        if xff:
            return xff.split(",")[0].strip()
        real_ip = request.headers.get("x-real-ip")
        if real_ip:
            return real_ip.strip()
    return request.client.host if request.client else "unknown"


def _get_route_limit(path: str) -> tuple[str, int]:
    for prefix, limit in ROUTE_RATE_LIMITS:
        if path.startswith(prefix):
            return prefix, limit
    return "default", 120


def _cleanup_stale_ddos_state(now: float):
    if len(_ip_requests) <= MAX_TRACKED_IPS:
        return
    stale_keys = [
        k for k, dq in _ip_requests.items()
        if not dq or (now - dq[-1]) > RATE_WINDOW_SECONDS
    ]
    for k in stale_keys:
        _ip_requests.pop(k, None)

    expired_bans = [ip for ip, until in _banned_ips.items() if until <= now]
    for ip in expired_bans:
        _banned_ips.pop(ip, None)


def check_ddos_protection(request: Request) -> tuple[int, str] | None:
    """
    Trả về (status_code, detail) nếu request bị chặn, hoặc None nếu hợp lệ.
    """
    if request.method == "OPTIONS":
        return None

    ip = get_real_client_ip(request)
    now = time.time()
    bucket, max_requests = _get_route_limit(request.url.path)
    req_key = f"{ip}:{bucket}"

    with _ddos_lock:
        _cleanup_stale_ddos_state(now)

        # 1. Kiểm tra IP đang bị khóa tạm thời
        ban_until = _banned_ips.get(ip)
        if ban_until:
            if ban_until > now:
                remaining = int(ban_until - now) + 1
                return 429, f"IP tạm thời bị chặn do gửi quá nhiều yêu cầu. Thử lại sau {remaining} giây."
            _banned_ips.pop(ip, None)

        # 2. Kiểm tra giới hạn số request trong cửa sổ 60 giây
        dq = _ip_requests[req_key]
        while dq and (now - dq[0]) > RATE_WINDOW_SECONDS:
            dq.popleft()

        if len(dq) >= max_requests:
            v_dq = _ip_violations[ip]
            while v_dq and (now - v_dq[0]) > RATE_WINDOW_SECONDS:
                v_dq.popleft()
            v_dq.append(now)

            if len(v_dq) >= BAN_AFTER_VIOLATIONS:
                _banned_ips[ip] = now + TEMP_BAN_SECONDS
                _ip_violations.pop(ip, None)
                return 429, "Phát hiện hành vi gửi yêu cầu bất thường. IP bị tạm khóa 5 phút."

            return 429, "Quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thao tác chậm lại."

        dq.append(now)

    return None


@contextmanager
def trino_query_slot(timeout: float = 5.0):
    acquired = _trino_semaphore.acquire(timeout=timeout)
    if not acquired:
        raise HTTPException(
            status_code=503,
            detail="Hệ thống phân tích đang quá tải, vui lòng thử lại sau vài giây."
        )
    try:
        yield
    finally:
        _trino_semaphore.release()