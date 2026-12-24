"""Session authentication and role-based access control helpers."""

from functools import wraps
from flask import jsonify, session
from backend.db import get_db


def get_current_user() -> dict | None:
    """Fetch the currently authenticated user profile from the database."""
    user_id = session.get("user_id")
    role = session.get("role")
    if not user_id or role not in {"citizen", "admin", "worker"}:
        return None

    db = get_db()
    if role == "citizen":
        row = db.execute(
            "SELECT id, full_name, email, phone, address, created_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    elif role == "admin":
        row = db.execute(
            "SELECT id, full_name, email, department, created_at FROM admins WHERE id = ?",
            (user_id,),
        ).fetchone()
    else:
        row = db.execute(
            """
            SELECT id, full_name, email, phone, department, specialization, is_active, created_at
            FROM field_workers WHERE id = ?
            """,
            (user_id,),
        ).fetchone()
        if row and not row["is_active"]:
            session.clear()
            return None

    if not row:
        session.clear()
        return None

    data = dict(row)
    data["role"] = role
    return data


def login_required(fn):
    """Require any authenticated session."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = get_current_user()
        if not user:
            return jsonify({"error": "Authentication required. Please log in."}), 401
        return fn(*args, **kwargs)
    return wrapper


def role_required(*allowed_roles: str):
    """Require the authenticated user to hold one of the allowed roles."""
    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user = get_current_user()
            if not user:
                return jsonify({"error": "Authentication required. Please log in."}), 401
            if user["role"] not in allowed_roles:
                return jsonify({"error": "Access denied. Insufficient permissions."}), 403
            return fn(*args, **kwargs)
        return wrapper
    return decorator
