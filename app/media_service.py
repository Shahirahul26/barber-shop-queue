from datetime import datetime, timezone
import hashlib
from io import BytesIO
import logging
import time
from urllib.parse import urlparse

import httpx
from PIL import Image, ImageOps
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .models import MediaAsset

logger = logging.getLogger(__name__)


def optimize_image(content: bytes, content_type: str, max_width: int = 1200) -> tuple[bytes, str]:
    """Resize and compress uploaded images to WebP via Pillow, falling back cleanly if needed."""
    try:
        with Image.open(BytesIO(content)) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")
            if img.width > max_width:
                ratio = max_width / float(img.width)
                new_height = max(1, int(round(img.height * ratio)))
                img = img.resize((max_width, new_height), Image.Resampling.LANCZOS)
            buf = BytesIO()
            img.save(buf, format="WEBP", quality=82, method=4)
            return buf.getvalue(), "image/webp"
    except Exception as exc:
        logger.warning("Image optimization skipped (%s); storing original bytes", exc)
        return content, content_type


def upload_to_cloudinary_if_configured(content: bytes, content_type: str, public_id: str) -> str | None:
    """Upload to Cloudinary when CLOUDINARY_URL is configured; otherwise return None."""
    raw_url = (settings.cloudinary_url or "").strip()
    if not raw_url.startswith("cloudinary://"):
        return None
    try:
        parsed = urlparse(raw_url)
        api_key = parsed.username or ""
        api_secret = parsed.password or ""
        cloud_name = parsed.hostname or ""
        if not (api_key and api_secret and cloud_name):
            return None
        timestamp = str(int(time.time()))
        to_sign = f"overwrite=true&public_id={public_id}&timestamp={timestamp}{api_secret}"
        signature = hashlib.sha1(to_sign.encode("utf-8")).hexdigest()
        ext = "webp" if "webp" in content_type else "jpg"
        resp = httpx.post(
            f"https://api.cloudinary.com/v1_1/{cloud_name}/image/upload",
            data={
                "api_key": api_key,
                "timestamp": timestamp,
                "public_id": public_id,
                "overwrite": "true",
                "signature": signature,
            },
            files={"file": (f"{public_id}.{ext}", content, content_type)},
            timeout=15,
        )
        if 200 <= resp.status_code < 300:
            return (resp.json() or {}).get("secure_url")
        logger.warning("Cloudinary upload returned %s: %s", resp.status_code, resp.text[:200])
    except Exception as exc:
        logger.warning("Cloudinary upload failed (%s); falling back to PostgreSQL", exc)
    return None


def save_media_asset(
    db: Session,
    asset_key: str,
    content: bytes,
    content_type: str,
    public_url_path: str,
) -> str:
    """Optimize image and store in Cloudinary (if configured) or PostgreSQL MediaAsset."""
    opt_bytes, opt_mime = optimize_image(content, content_type)
    cdn_url = upload_to_cloudinary_if_configured(opt_bytes, opt_mime, asset_key.replace(":", "_"))
    if cdn_url:
        return cdn_url

    etag = hashlib.sha256(opt_bytes).hexdigest()
    now = datetime.now(timezone.utc)
    asset = db.scalar(select(MediaAsset).where(MediaAsset.asset_key == asset_key))
    if asset is None:
        asset = MediaAsset(asset_key=asset_key, content_type=opt_mime, data=opt_bytes, etag=etag, updated_at=now)
        db.add(asset)
    else:
        asset.content_type = opt_mime
        asset.data = opt_bytes
        asset.etag = etag
        asset.updated_at = now
    db.flush()
    sep = "&" if "?" in public_url_path else "?"
    return f"{public_url_path}{sep}v={etag[:10]}"
