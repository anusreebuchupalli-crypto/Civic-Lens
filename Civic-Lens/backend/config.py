"""Application configuration for CivicLens."""

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATABASE_PATH = Path(os.environ.get("CIVICLENS_DB_PATH", BASE_DIR / "database" / "civic_lens.db"))
UPLOAD_FOLDER = BASE_DIR / "backend" / "uploads"
FRONTEND_FOLDER = BASE_DIR / "frontend"

# Upload constraints
ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "gif"}
MAX_CONTENT_LENGTH = 8 * 1024 * 1024  # 8 MB

# Smart duplicate detection radius (in meters)
DUPLICATE_RADIUS_METERS = float(os.environ.get("CIVICLENS_DUPLICATE_RADIUS", "250"))

# Domain constants (single source of truth matching schema.sql)
CATEGORIES = [
    "Road Damage & Potholes",
    "Garbage Accumulation",
    "Water Supply Problems",
    "Streetlight Failures",
    "Drainage Problems",
    "Other Public Infrastructure",
]

STATUSES = [
    "Submitted",
    "Under Review",
    "Assigned",
    "In Progress",
    "Resolved",
]

PRIORITIES = ["Low", "Medium", "High"]


class Config:
    SECRET_KEY = os.environ.get("CIVICLENS_SECRET_KEY", "civiclens-dev-secret-change-in-production")
    MAX_CONTENT_LENGTH = MAX_CONTENT_LENGTH
    UPLOAD_FOLDER = str(UPLOAD_FOLDER)
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    PERMANENT_SESSION_LIFETIME = 60 * 60 * 24  # 24 hours
