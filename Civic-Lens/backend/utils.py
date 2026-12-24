"""Shared utilities: Complaint IDs, duplicate detection, uploads, notifications."""

import math
import re
import uuid
from datetime import datetime
from pathlib import Path
from werkzeug.utils import secure_filename

from backend.config import ALLOWED_EXTENSIONS, DUPLICATE_RADIUS_METERS, UPLOAD_FOLDER

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


def is_valid_email(email: str) -> bool:
    return bool(email and EMAIL_REGEX.match(email.strip()))


def allowed_file(filename: str) -> bool:
    return "." in filename and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS


def save_uploaded_image(file_storage, prefix: str = "issue") -> str | None:
    """Validate and save an uploaded image, returning its public filename or None."""
    if not file_storage or not file_storage.filename:
        return None

    original = secure_filename(file_storage.filename)
    if not allowed_file(original):
        raise ValueError("Invalid image format. Allowed types: PNG, JPG, JPEG, WEBP, GIF.")

    ext = original.rsplit(".", 1)[1].lower()
    unique_name = f"{prefix}_{uuid.uuid4().hex[:12]}.{ext}"
    UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)
    target_path = Path(UPLOAD_FOLDER) / unique_name
    file_storage.save(str(target_path))
    return unique_name


def generate_complaint_code(db) -> str:
    """Generate a unique human-readable Complaint ID such as CL-2026-0001."""
    year = datetime.now().year
    prefix = f"CL-{year}-"
    row = db.execute(
        """
        SELECT complaint_code FROM complaints
        WHERE complaint_code LIKE ?
        ORDER BY id DESC LIMIT 1
        """,
        (f"{prefix}%",),
    ).fetchone()

    next_seq = 1
    if row:
        try:
            next_seq = int(row["complaint_code"].split("-")[-1]) + 1
        except (ValueError, IndexError):
            next_seq = db.execute("SELECT COUNT(*) + 1 AS n FROM complaints").fetchone()["n"]

    # Ensure uniqueness even if rows were deleted or inserted out of order
    while True:
        code = f"{prefix}{next_seq:04d}"
        exists = db.execute(
            "SELECT 1 FROM complaints WHERE complaint_code = ?", (code,)
        ).fetchone()
        if not exists:
            return code
        next_seq += 1


def haversine_distance_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance in meters between two GPS coordinates."""
    earth_radius_m = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(delta_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(delta_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return earth_radius_m * c


def find_possible_duplicate(
    db,
    category: str,
    latitude: float | None,
    longitude: float | None,
    radius_meters: float = DUPLICATE_RADIUS_METERS,
    exclude_id: int | None = None,
) -> dict | None:
    """
    Find the closest existing complaint in the same category within `radius_meters`.
    Returns a dict with complaint info and distance_m if found, otherwise None.
    Does NOT merge complaints; only flags for admin review.
    """
    if latitude is None or longitude is None:
        return None

    query = """
        SELECT id, complaint_code, title, category, location_text, latitude, longitude, status, created_at
        FROM complaints
        WHERE category = ? AND latitude IS NOT NULL AND longitude IS NOT NULL
    """
    params = [category]
    if exclude_id is not None:
        query += " AND id != ?"
        params.append(exclude_id)

    candidates = db.execute(query, params).fetchall()
    closest = None
    closest_dist = None

    for row in candidates:
        dist = haversine_distance_meters(
            latitude, longitude, float(row["latitude"]), float(row["longitude"])
        )
        if dist <= radius_meters and (closest_dist is None or dist < closest_dist):
            closest = dict(row)
            closest_dist = round(dist, 1)

    if closest:
        closest["distance_m"] = closest_dist
    return closest


def create_notification(db, user_id: int, complaint_id: int, title: str, message: str) -> None:
    """Insert a status-change notification for the reporting citizen."""
    db.execute(
        """
        INSERT INTO notifications (user_id, complaint_id, title, message)
        VALUES (?, ?, ?, ?)
        """,
        (user_id, complaint_id, title, message),
    )


def enrich_complaint_row(db, row) -> dict:
    """Attach active assignment details, duplicate reference code, and updates count."""
    item = dict(row)
    item["image_url"] = f"/uploads/{item['image_path']}" if item.get("image_path") else None

    assignment = db.execute(
        """
        SELECT a.id AS assignment_id, a.worker_id, a.note AS assignment_note, a.assigned_at,
               w.full_name AS worker_name, w.department AS worker_department,
               w.phone AS worker_phone, w.email AS worker_email,
               ad.full_name AS assigned_by_name
        FROM assignments a
        JOIN field_workers w ON w.id = a.worker_id
        JOIN admins ad ON ad.id = a.assigned_by
        WHERE a.complaint_id = ? AND a.is_active = 1
        ORDER BY a.id DESC LIMIT 1
        """,
        (item["id"],),
    ).fetchone()
    item["assignment"] = dict(assignment) if assignment else None

    if item.get("duplicate_of_id"):
        dup = db.execute(
            "SELECT id, complaint_code, title, status FROM complaints WHERE id = ?",
            (item["duplicate_of_id"],),
        ).fetchone()
        item["duplicate_reference"] = dict(dup) if dup else None
    else:
        item["duplicate_reference"] = None

    return item


def get_complaint_updates(db, complaint_id: int) -> list[dict]:
    """Fetch chronological audit trail & before/after images for a complaint."""
    rows = db.execute(
        """
        SELECT id, complaint_id, actor_role, actor_id, actor_name,
               old_status, new_status, note, before_image_path, after_image_path, created_at
        FROM complaint_updates
        WHERE complaint_id = ?
        ORDER BY id ASC
        """,
        (complaint_id,),
    ).fetchall()
    updates = []
    for r in rows:
        d = dict(r)
        d["before_image_url"] = f"/uploads/{d['before_image_path']}" if d.get("before_image_path") else None
        d["after_image_url"] = f"/uploads/{d['after_image_path']}" if d.get("after_image_path") else None
        updates.append(d)
    return updates


def parse_coordinate(value, min_val: float, max_val: float, label: str) -> float | None:
    """Safely parse optional latitude/longitude value."""
    if value is None or str(value).strip() == "":
        return None
    try:
        num = float(value)
    except ValueError as exc:
        raise ValueError(f"Invalid {label} coordinate.") from exc
    if not (min_val <= num <= max_val):
        raise ValueError(f"{label} must be between {min_val} and {max_val}.")
    return num
