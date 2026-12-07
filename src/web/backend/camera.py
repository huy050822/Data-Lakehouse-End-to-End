import logging
import os
import re
import unicodedata
import uuid
from datetime import datetime
from pathlib import PurePosixPath
from typing import Literal
from urllib.parse import urlparse

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    UploadFile,
)
from fastapi.responses import StreamingResponse
from minio import Minio
from pydantic import BaseModel, Field, field_validator

from security import get_current_user, get_db_connection, require_admin
from settings import (
    MAX_MEDIA_BYTES,
    MINIO_ACCESS_KEY,
    MINIO_ENDPOINT,
    MINIO_MEDIA_BUCKET,
    MINIO_SECRET_KEY,
    MINIO_SECURE,
)

logger = logging.getLogger("camera-api")

router = APIRouter(
    prefix="/api/v1/cameras",
    tags=["Cameras & Media"]
)

ALLOWED_IMAGE_EXTS = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}
ALLOWED_VIDEO_EXTS = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
}
ALLOWED_CATEGORIES = {
    "vi_pham_giao_thong",
    "tai_nan",
    "un_tac",
    "ha_tang",
    "khac",
}


# =========================================================
# VIETNAMESE NORMALIZATION HELPERS FOR SQLITE
# =========================================================

def _norm_exact(value: str | None) -> str:
    if not value:
        return ""
    return unicodedata.normalize("NFC", str(value)).strip().casefold()


def _norm_search(value: str | None) -> str:
    if not value:
        return ""
    text = unicodedata.normalize("NFD", str(value)).strip().lower()
    text = "".join(ch for ch in text if unicodedata.category(ch) != "Mn")
    return text.replace("đ", "d")


def _get_camera_db():
    conn = get_db_connection()
    conn.create_function("vi_exact", 1, _norm_exact)
    conn.create_function("vi_search", 1, _norm_search)
    return conn


# =========================================================
# DATABASE INIT
# =========================================================

def init_camera_tables():
    conn = _get_camera_db()
    cursor = conn.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS camera_feeds (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            ward_name TEXT NOT NULL,
            location_detail TEXT DEFAULT '',
            stream_type TEXT NOT NULL,
            stream_url TEXT NOT NULL,
            status TEXT DEFAULT 'online',
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS media_evidence (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            ward_name TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'vi_pham_giao_thong',
            media_type TEXT NOT NULL,
            object_key TEXT NOT NULL,
            filename TEXT NOT NULL,
            content_type TEXT NOT NULL,
            plate_number TEXT DEFAULT '',
            description TEXT DEFAULT '',
            owner_username TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)

    cursor.execute("CREATE INDEX IF NOT EXISTS idx_camera_ward ON camera_feeds (ward_name)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_media_ward ON media_evidence (ward_name)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_media_category ON media_evidence (category)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_media_type ON media_evidence (media_type)")

    now_str = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
    cursor.execute(
        """
        INSERT OR IGNORE INTO camera_feeds
        (id, name, ward_name, location_detail, stream_type, stream_url, status, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'online', ?, ?)
        """,
        (
            "cam_quang_trung_dn",
            "Camera đường Quang Trung (gần THCS Nguyễn Huệ)",
            "Phường Hải Châu",
            "Đường Quang Trung, Hải Châu, Đà Nẵng",
            "iframe",
            "https://www.youtube-nocookie.com/embed/sJvEFrG0wq0?autoplay=1&mute=1",
            "admin",
            now_str,
        ),
    )

    conn.commit()
    conn.close()


init_camera_tables()


# =========================================================
# MINIO & VALIDATION HELPERS
# =========================================================

def get_minio_client() -> Minio:
    return Minio(
        MINIO_ENDPOINT,
        access_key=MINIO_ACCESS_KEY,
        secret_key=MINIO_SECRET_KEY,
        secure=MINIO_SECURE,
    )


def ensure_media_bucket(client: Minio):
    if not client.bucket_exists(MINIO_MEDIA_BUCKET):
        client.make_bucket(MINIO_MEDIA_BUCKET)


def sanitize_filename(raw_name: str) -> str:
    name = PurePosixPath(raw_name.replace("\\", "/")).name
    name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip()
    if not name or name in {".", ".."} or len(name) > 180:
        raise HTTPException(status_code=400, detail="Tên file không hợp lệ")
    return name


class CameraFeedCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    ward_name: str = Field(..., min_length=1, max_length=120)
    location_detail: str = Field(default="", max_length=250)
    stream_type: Literal["hls", "mjpeg", "iframe", "mp4"] = "hls"
    stream_url: str = Field(..., min_length=8, max_length=1500)

    @field_validator("stream_url")
    @classmethod
    def validate_stream_url(cls, value: str) -> str:
        url = value.strip()

        iframe_match = re.search(r'src=["\']([^"\']+)["\']', url, re.IGNORECASE)
        if iframe_match:
            url = iframe_match.group(1).strip()

        parsed = urlparse(url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise HTTPException(
                status_code=400,
                detail="URL luồng camera phải bắt đầu bằng http:// hoặc https://"
            )

        host = parsed.netloc.lower()
        if "youtube.com" in host and parsed.path == "/watch":
            match = re.search(r"(?:^|&)v=([a-zA-Z0-9_-]{11})", parsed.query)
            if match:
                return f"https://www.youtube-nocookie.com/embed/{match.group(1)}?autoplay=1&mute=1"
        if "youtu.be" in host and len(parsed.path.strip("/")) == 11:
            vid = parsed.path.strip("/")
            return f"https://www.youtube-nocookie.com/embed/{vid}?autoplay=1&mute=1"

        return url


# =========================================================
# LIVE CAMERA FEEDS API
# =========================================================

@router.get("/feeds")
def list_camera_feeds(
    ward: str = Query(default="", max_length=120),
    q: str = Query(default="", max_length=120),
    current_user: dict = Depends(get_current_user),
):
    conn = _get_camera_db()
    cursor = conn.cursor()

    sql = "SELECT * FROM camera_feeds WHERE 1=1"
    params: list = []

    if ward.strip():
        sql += " AND vi_exact(ward_name) = vi_exact(?)"
        params.append(ward.strip())

    if q.strip():
        like_term = f"%{_norm_search(q)}%"
        sql += (
            " AND (vi_search(name) LIKE ? "
            "OR vi_search(location_detail) LIKE ? "
            "OR vi_search(ward_name) LIKE ?)"
        )
        params.extend([like_term, like_term, like_term])

    sql += " ORDER BY rowid DESC"
    cursor.execute(sql, params)
    rows = cursor.fetchall()
    conn.close()

    return {
        "feeds": [
            {
                "id": row["id"],
                "name": row["name"],
                "ward_name": row["ward_name"],
                "location_detail": row["location_detail"],
                "stream_type": row["stream_type"],
                "stream_url": row["stream_url"],
                "status": row["status"],
                "created_by": row["created_by"],
                "created_at": row["created_at"],
                "can_delete": bool(current_user.get("is_admin")),
            }
            for row in rows
        ]
    }


@router.post("/feeds")
def create_camera_feed(
    payload: CameraFeedCreate,
    current_user: dict = Depends(get_current_user),
):
    feed_id = f"cam_{uuid.uuid4().hex[:12]}"
    now_str = datetime.now().strftime("%d/%m/%Y %H:%M:%S")

    clean_ward = unicodedata.normalize("NFC", payload.ward_name.strip())
    conn = _get_camera_db()
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO camera_feeds
        (id, name, ward_name, location_detail, stream_type, stream_url, status, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'online', ?, ?)
        """,
        (
            feed_id,
            payload.name.strip(),
            clean_ward,
            payload.location_detail.strip(),
            payload.stream_type,
            payload.stream_url,
            current_user["username"],
            now_str,
        ),
    )
    conn.commit()
    conn.close()

    return {"status": "success", "id": feed_id}


@router.delete("/feeds/{feed_id}")
def delete_camera_feed(
    feed_id: str,
    current_user: dict = Depends(require_admin),
):
    conn = _get_camera_db()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM camera_feeds WHERE id = ?", (feed_id,))
    row = cursor.fetchone()

    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Không tìm thấy camera")

    cursor.execute("DELETE FROM camera_feeds WHERE id = ?", (feed_id,))
    conn.commit()
    conn.close()

    return {"status": "deleted", "id": feed_id}


# =========================================================
# VIOLATION MEDIA (VIDEO & IMAGE) API
# =========================================================

@router.get("/media")
def list_media_evidence(
    ward: str = Query(default="", max_length=120),
    category: str = Query(default="", max_length=50),
    media_type: str = Query(default="", max_length=20),
    q: str = Query(default="", max_length=120),
    current_user: dict = Depends(get_current_user),
):
    conn = _get_camera_db()
    cursor = conn.cursor()

    sql = "SELECT * FROM media_evidence WHERE 1=1"
    params: list = []

    if ward.strip():
        sql += " AND vi_exact(ward_name) = vi_exact(?)"
        params.append(ward.strip())

    clean_category = category.strip().lower()
    if clean_category and clean_category in ALLOWED_CATEGORIES:
        sql += " AND category = ?"
        params.append(clean_category)

    clean_type = media_type.strip().lower()
    if clean_type in {"image", "video"}:
        sql += " AND lower(media_type) = ?"
        params.append(clean_type)

    if q.strip():
        like_term = f"%{_norm_search(q)}%"
        sql += (
            " AND (vi_search(title) LIKE ? OR vi_search(plate_number) LIKE ? "
            "OR vi_search(description) LIKE ? OR vi_search(ward_name) LIKE ?)"
        )
        params.extend([like_term, like_term, like_term, like_term])

    sql += " ORDER BY rowid DESC"
    cursor.execute(sql, params)
    rows = cursor.fetchall()
    conn.close()

    return {
        "items": [
            {
                "id": row["id"],
                "title": row["title"],
                "ward_name": row["ward_name"],
                "category": row["category"],
                "media_type": row["media_type"],
                "filename": row["filename"],
                "content_type": row["content_type"],
                "plate_number": row["plate_number"],
                "description": row["description"],
                "owner_username": row["owner_username"],
                "created_at": row["created_at"],
                "file_url": f"/api/v1/cameras/media/{row['id']}/file",
                "can_delete": bool(current_user.get("is_admin")),
            }
            for row in rows
        ]
    }


@router.post("/media")
async def upload_media_evidence(
    file: UploadFile = File(...),
    title: str = Form(...),
    ward_name: str = Form(...),
    category: str = Form("vi_pham_giao_thong"),
    plate_number: str = Form(""),
    description: str = Form(""),
    current_user: dict = Depends(get_current_user),
):
    clean_title = title.strip()[:180]
    clean_ward = unicodedata.normalize("NFC", ward_name.strip())[:120]
    clean_category = category.strip().lower()
    clean_plate = plate_number.strip()[:30]
    clean_desc = description.strip()[:500]

    if not clean_title or not clean_ward:
        raise HTTPException(status_code=400, detail="Vui lòng nhập tiêu đề và chọn xã/phường")

    if clean_category not in ALLOWED_CATEGORIES:
        clean_category = "vi_pham_giao_thong"

    if not file.filename:
        raise HTTPException(status_code=400, detail="Tên file không hợp lệ")

    filename = sanitize_filename(file.filename)
    ext = os.path.splitext(filename.lower())[1]

    if ext in ALLOWED_IMAGE_EXTS:
        media_type = "image"
        content_type = ALLOWED_IMAGE_EXTS[ext]
    elif ext in ALLOWED_VIDEO_EXTS:
        media_type = "video"
        content_type = ALLOWED_VIDEO_EXTS[ext]
    else:
        raise HTTPException(
            status_code=400,
            detail="Chỉ hỗ trợ ảnh (JPG, PNG, WEBP) và video (MP4, WEBM)",
        )

    file.file.seek(0, os.SEEK_END)
    file_size = file.file.tell()
    file.file.seek(0)

    if file_size <= 0:
        await file.close()
        raise HTTPException(status_code=400, detail="File tải lên rỗng")

    if file_size > MAX_MEDIA_BYTES:
        await file.close()
        raise HTTPException(
            status_code=413,
            detail=f"File vượt quá giới hạn ({MAX_MEDIA_BYTES // (1024 * 1024)} MB)",
        )

    media_id = f"med_{uuid.uuid4().hex[:12]}"
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    object_key = f"{media_type}/{timestamp}_{media_id}{ext}"

    client = get_minio_client()
    try:
        ensure_media_bucket(client)
        client.put_object(
            MINIO_MEDIA_BUCKET,
            object_key,
            file.file,
            length=file_size,
            content_type=content_type,
        )
    except Exception:
        logger.exception("Lỗi lưu media lên MinIO")
        raise HTTPException(status_code=500, detail="Không thể lưu ảnh/video lên kho lưu trữ")
    finally:
        await file.close()

    now_str = datetime.now().strftime("%d/%m/%Y %H:%M:%S")
    conn = _get_camera_db()
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO media_evidence
        (id, title, ward_name, category, media_type, object_key, filename, content_type, plate_number, description, owner_username, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            media_id,
            clean_title,
            clean_ward,
            clean_category,
            media_type,
            object_key,
            filename,
            content_type,
            clean_plate,
            clean_desc,
            current_user["username"],
            now_str,
        ),
    )
    conn.commit()
    conn.close()

    return {"status": "success", "id": media_id, "media_type": media_type}


@router.get("/media/{media_id}/file")
def stream_media_file(
    media_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    conn = _get_camera_db()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT object_key, content_type FROM media_evidence WHERE id = ?",
        (media_id,),
    )
    row = cursor.fetchone()
    conn.close()

    if not row:
        raise HTTPException(status_code=404, detail="Không tìm thấy tệp dữ liệu")

    client = get_minio_client()
    try:
        stat = client.stat_object(MINIO_MEDIA_BUCKET, row["object_key"])
        total_size = stat.size
    except Exception:
        raise HTTPException(status_code=404, detail="Tệp không còn tồn tại trong kho lưu trữ")

    range_header = request.headers.get("range")
    start = 0
    end = total_size - 1
    status_code = 200

    if range_header and range_header.startswith("bytes="):
        try:
            range_spec = range_header.replace("bytes=", "", 1).split(",")[0].strip()
            start_str, end_str = range_spec.split("-", 1)
            if start_str == "" and end_str != "":
                suffix_length = int(end_str)
                if suffix_length <= 0:
                    raise HTTPException(status_code=416, detail="Phạm vi byte không hợp lệ")
                start = max(total_size - suffix_length, 0)
                end = total_size - 1
            else:
                start = int(start_str) if start_str else 0
                end = min(int(end_str), total_size - 1) if end_str else total_size - 1
            if start > end or start < 0 or start >= total_size:
                raise HTTPException(status_code=416, detail="Phạm vi byte không hợp lệ")
            status_code = 206
        except HTTPException:
            raise
        except ValueError:
            start, end, status_code = 0, total_size - 1, 200

    chunk_length = end - start + 1

    def file_iterator():
        obj = client.get_object(
            MINIO_MEDIA_BUCKET,
            row["object_key"],
            offset=start,
            length=chunk_length,
        )
        try:
            for chunk in obj.stream(64 * 1024):
                yield chunk
        finally:
            obj.close()
            obj.release_conn()

    headers = {
        "Accept-Ranges": "bytes",
        "Content-Length": str(chunk_length),
        "Cache-Control": "private, max-age=300",
    }
    if status_code == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{total_size}"

    return StreamingResponse(
        file_iterator(),
        status_code=status_code,
        media_type=row["content_type"],
        headers=headers,
    )


@router.delete("/media/{media_id}")
def delete_media_evidence(
    media_id: str,
    current_user: dict = Depends(require_admin),
):
    conn = _get_camera_db()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT object_key FROM media_evidence WHERE id = ?",
        (media_id,),
    )
    row = cursor.fetchone()

    if not row:
        conn.close()
        raise HTTPException(status_code=404, detail="Không tìm thấy ảnh/video")

    try:
        client = get_minio_client()
        if client.bucket_exists(MINIO_MEDIA_BUCKET):
            client.remove_object(MINIO_MEDIA_BUCKET, row["object_key"])
    except Exception:
        logger.exception("Lỗi xóa object trên MinIO: %s", row["object_key"])

    cursor.execute("DELETE FROM media_evidence WHERE id = ?", (media_id,))
    conn.commit()
    conn.close()

    return {"status": "deleted", "id": media_id}