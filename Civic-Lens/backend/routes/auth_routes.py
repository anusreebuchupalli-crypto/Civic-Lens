"""Authentication routes: Citizen register, unified role login, logout, current user."""

from flask import Blueprint, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash

from backend.auth import get_current_user
from backend.db import get_db
from backend.utils import is_valid_email

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


@auth_bp.route("/register", methods=["POST"])
def register_citizen():
    data = request.get_json(silent=True) or {}
    full_name = str(data.get("full_name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    phone = str(data.get("phone", "")).strip()
    address = str(data.get("address", "")).strip()
    password = str(data.get("password", ""))

    if len(full_name) < 2:
        return jsonify({"error": "Please enter your full name (at least 2 characters)."}), 400
    if not is_valid_email(email):
        return jsonify({"error": "Please enter a valid email address."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters long."}), 400

    db = get_db()
    existing = db.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
    if existing:
        return jsonify({"error": "An account with this email already exists."}), 409

    password_hash = generate_password_hash(password)
    cursor = db.execute(
        """
        INSERT INTO users (full_name, email, phone, address, password_hash)
        VALUES (?, ?, ?, ?, ?)
        """,
        (full_name, email, phone or None, address or None, password_hash),
    )
    db.commit()

    session.clear()
    session.permanent = True
    session["user_id"] = cursor.lastrowid
    session["role"] = "citizen"

    user = get_current_user()
    return jsonify({"message": "Account created successfully.", "user": user}), 201


@auth_bp.route("/login", methods=["POST"])
def login():
    data = request.get_json(silent=True) or {}
    role = str(data.get("role", "citizen")).strip().lower()
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))

    if role not in {"citizen", "admin", "worker"}:
        return jsonify({"error": "Invalid login role selected."}), 400
    if not is_valid_email(email) or not password:
        return jsonify({"error": "Please provide a valid email and password."}), 400

    db = get_db()
    if role == "citizen":
        row = db.execute(
            "SELECT id, full_name, email, password_hash FROM users WHERE email = ?",
            (email,),
        ).fetchone()
    elif role == "admin":
        row = db.execute(
            "SELECT id, full_name, email, password_hash FROM admins WHERE email = ?",
            (email,),
        ).fetchone()
    else:
        row = db.execute(
            "SELECT id, full_name, email, password_hash, is_active FROM field_workers WHERE email = ?",
            (email,),
        ).fetchone()
        if row and not row["is_active"]:
            return jsonify({"error": "This field worker account is deactivated. Contact Admin."}), 403

    if not row or not check_password_hash(row["password_hash"], password):
        return jsonify({"error": "Invalid email or password."}), 401

    session.clear()
    session.permanent = True
    session["user_id"] = row["id"]
    session["role"] = role

    user = get_current_user()
    return jsonify({"message": "Login successful.", "user": user})


@auth_bp.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"message": "You have been logged out."})


@auth_bp.route("/me", methods=["GET"])
def me():
    user = get_current_user()
    if not user:
        return jsonify({"authenticated": False, "user": None})
    return jsonify({"authenticated": True, "user": user})
