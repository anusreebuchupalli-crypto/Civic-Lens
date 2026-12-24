"""Citizen complaint routes: submit, duplicate pre-check, history, notifications."""

from flask import Blueprint, jsonify, request
from backend.auth import get_current_user, role_required
from backend.config import CATEGORIES, DUPLICATE_RADIUS_METERS
from backend.db import get_db
from backend.utils import (
    create_notification,
    enrich_complaint_row,
    find_possible_duplicate,
    generate_complaint_code,
    get_complaint_updates,
    parse_coordinate,
    save_uploaded_image,
)

complaint_bp = Blueprint("complaints", __name__, url_prefix="/api/complaints")


@complaint_bp.route("/check-duplicate", methods=["POST"])
@role_required("citizen")
def check_duplicate():
    """Live duplicate check before submission based on category & nearby coordinates."""
    data = request.get_json(silent=True) or {}
    category = str(data.get("category", "")).strip()
    if category not in CATEGORIES:
        return jsonify({"possible_duplicate": None})

    try:
        latitude = parse_coordinate(data.get("latitude"), -90, 90, "Latitude")
        longitude = parse_coordinate(data.get("longitude"), -180, 180, "Longitude")
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    if latitude is None or longitude is None:
        return jsonify({"possible_duplicate": None})

    db = get_db()
    dup = find_possible_duplicate(db, category, latitude, longitude)
    return jsonify({
        "possible_duplicate": dup,
        "radius_meters": DUPLICATE_RADIUS_METERS,
    })


@complaint_bp.route("", methods=["POST"])
@role_required("citizen")
def submit_complaint():
    user = get_current_user()

    # Support multipart/form-data (for image uploads) and JSON
    if request.content_type and "multipart/form-data" in request.content_type:
        form = request.form
        image_file = request.files.get("image")
    else:
        form = request.get_json(silent=True) or {}
        image_file = None

    title = str(form.get("title", "")).strip()
    category = str(form.get("category", "")).strip()
    description = str(form.get("description", "")).strip()
    location_text = str(form.get("location_text", "")).strip()

    if len(title) < 4:
        return jsonify({"error": "Issue title must be at least 4 characters long."}), 400
    if len(title) > 150:
        return jsonify({"error": "Issue title must be 150 characters or fewer."}), 400
    if category not in CATEGORIES:
        return jsonify({"error": "Please select a valid issue category."}), 400
    if len(location_text) < 3:
        return jsonify({"error": "Please provide the issue location or address."}), 400
    if len(description) < 10:
        return jsonify({"error": "Please enter a detailed description (at least 10 characters)."}), 400

    try:
        latitude = parse_coordinate(form.get("latitude"), -90, 90, "Latitude")
        longitude = parse_coordinate(form.get("longitude"), -180, 180, "Longitude")
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    if (latitude is None) != (longitude is None):
        return jsonify({"error": "Please provide both latitude and longitude, or pin a spot on the map."}), 400

    try:
        image_path = save_uploaded_image(image_file, prefix="issue") if image_file else None
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    db = get_db()
    complaint_code = generate_complaint_code(db)

    # Smart duplicate check (flags for admin review; NEVER merges automatically)
    dup = find_possible_duplicate(db, category, latitude, longitude)
    is_dup = 1 if dup else 0
    dup_of_id = dup["id"] if dup else None
    dup_dist = dup["distance_m"] if dup else None

    cursor = db.execute(
        """
        INSERT INTO complaints (
            complaint_code, user_id, title, category, description, location_text,
            latitude, longitude, image_path, status, priority,
            is_duplicate_suspected, duplicate_of_id, duplicate_distance_m
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', 'Medium', ?, ?, ?)
        """,
        (
            complaint_code,
            user["id"],
            title,
            category,
            description,
            location_text,
            latitude,
            longitude,
            image_path,
            is_dup,
            dup_of_id,
            dup_dist,
        ),
    )
    complaint_id = cursor.lastrowid

    # Initial timeline entry
    db.execute(
        """
        INSERT INTO complaint_updates (
            complaint_id, actor_role, actor_id, actor_name,
            old_status, new_status, note, before_image_path
        )
        VALUES (?, 'citizen', ?, ?, NULL, 'Submitted', ?, ?)
        """,
        (
            complaint_id,
            user["id"],
            user["full_name"],
            "Complaint submitted by citizen and awaiting municipal review.",
            image_path,
        ),
    )

    if dup:
        db.execute(
            """
            INSERT INTO complaint_updates (
                complaint_id, actor_role, actor_id, actor_name,
                old_status, new_status, note
            )
            VALUES (?, 'system', NULL, 'CivicLens Smart Check', 'Submitted', 'Submitted', ?)
            """,
            (
                complaint_id,
                (
                    f"Flagged as a possible duplicate of {dup['complaint_code']} "
                    f"({dup['distance_m']} m away in the same category). Queued for admin review; "
                    "not automatically merged."
                ),
            ),
        )

    create_notification(
        db,
        user["id"],
        complaint_id,
        f"Complaint Submitted ({complaint_code})",
        f"Your report '{title}' has been received and assigned ID {complaint_code}.",
    )

    db.commit()

    row = db.execute("SELECT * FROM complaints WHERE id = ?", (complaint_id,)).fetchone()
    enriched = enrich_complaint_row(db, row)

    return jsonify({
        "message": "Complaint submitted successfully.",
        "complaint": enriched,
        "possible_duplicate_flagged": bool(dup),
        "duplicate_reference": dup,
    }), 201


@complaint_bp.route("/mine", methods=["GET"])
@role_required("citizen")
def my_complaints():
    user = get_current_user()
    status = request.args.get("status", "").strip()
    category = request.args.get("category", "").strip()

    query = "SELECT * FROM complaints WHERE user_id = ?"
    params = [user["id"]]
    if status:
        query += " AND status = ?"
        params.append(status)
    if category:
        query += " AND category = ?"
        params.append(category)
    query += " ORDER BY id DESC"

    db = get_db()
    rows = db.execute(query, params).fetchall()
    complaints = [enrich_complaint_row(db, r) for r in rows]

    # Personal stats
    all_total = db.execute(
        "SELECT COUNT(*) AS n FROM complaints WHERE user_id = ?", (user["id"],)
    ).fetchone()["n"]
    all_resolved = db.execute(
        "SELECT COUNT(*) AS n FROM complaints WHERE user_id = ? AND status = 'Resolved'",
        (user["id"],),
    ).fetchone()["n"]
    all_active = all_total - all_resolved

    return jsonify({
        "complaints": complaints,
        "stats": {
            "total": all_total,
            "resolved": all_resolved,
            "active": all_active,
        },
    })


@complaint_bp.route("/<int:complaint_id>", methods=["GET"])
@role_required("citizen")
def get_my_complaint_detail(complaint_id: int):
    user = get_current_user()
    db = get_db()
    row = db.execute(
        "SELECT * FROM complaints WHERE id = ? AND user_id = ?",
        (complaint_id, user["id"]),
    ).fetchone()
    if not row:
        return jsonify({"error": "Complaint not found."}), 404

    item = enrich_complaint_row(db, row)
    item["updates"] = get_complaint_updates(db, complaint_id)
    return jsonify({"complaint": item})


@complaint_bp.route("/notifications", methods=["GET"])
@role_required("citizen")
def get_notifications():
    user = get_current_user()
    db = get_db()
    rows = db.execute(
        """
        SELECT n.id, n.complaint_id, n.title, n.message, n.is_read, n.created_at,
               c.complaint_code
        FROM notifications n
        JOIN complaints c ON c.id = n.complaint_id
        WHERE n.user_id = ?
        ORDER BY n.id DESC
        LIMIT 50
        """,
        (user["id"],),
    ).fetchall()
    unread_count = db.execute(
        "SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0",
        (user["id"],),
    ).fetchone()["n"]
    return jsonify({
        "notifications": [dict(r) for r in rows],
        "unread_count": unread_count,
    })


@complaint_bp.route("/notifications/read", methods=["POST"])
@role_required("citizen")
def mark_notifications_read():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    notif_id = data.get("notification_id")

    db = get_db()
    if notif_id:
        db.execute(
            "UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?",
            (int(notif_id), user["id"]),
        )
    else:
        db.execute(
            "UPDATE notifications SET is_read = 1 WHERE user_id = ?",
            (user["id"],),
        )
    db.commit()
    return jsonify({"message": "Notifications marked as read."})
