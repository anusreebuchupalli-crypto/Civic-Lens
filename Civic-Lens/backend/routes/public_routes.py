"""Public API routes: Live statistics, public map markers, complaint tracking."""

from flask import Blueprint, jsonify, request
from backend.config import CATEGORIES, PRIORITIES, STATUSES
from backend.db import get_db
from backend.utils import enrich_complaint_row, get_complaint_updates

public_bp = Blueprint("public", __name__, url_prefix="/api/public")


@public_bp.route("/meta", methods=["GET"])
def meta():
    return jsonify({
        "categories": CATEGORIES,
        "statuses": STATUSES,
        "priorities": PRIORITIES,
    })


@public_bp.route("/stats", methods=["GET"])
def public_stats():
    db = get_db()
    total = db.execute("SELECT COUNT(*) AS n FROM complaints").fetchone()["n"]
    resolved = db.execute(
        "SELECT COUNT(*) AS n FROM complaints WHERE status = 'Resolved'"
    ).fetchone()["n"]
    pending = total - resolved
    in_progress = db.execute(
        "SELECT COUNT(*) AS n FROM complaints WHERE status IN ('Assigned', 'In Progress')"
    ).fetchone()["n"]
    under_review = db.execute(
        "SELECT COUNT(*) AS n FROM complaints WHERE status IN ('Submitted', 'Under Review')"
    ).fetchone()["n"]
    workers_active = db.execute(
        "SELECT COUNT(*) AS n FROM field_workers WHERE is_active = 1"
    ).fetchone()["n"]

    cat_rows = db.execute(
        "SELECT category, COUNT(*) AS count FROM complaints GROUP BY category ORDER BY count DESC"
    ).fetchall()
    categories = [{"category": r["category"], "count": r["count"]} for r in cat_rows]

    return jsonify({
        "total": total,
        "resolved": resolved,
        "pending": pending,
        "in_progress": in_progress,
        "under_review": under_review,
        "active_workers": workers_active,
        "resolution_rate": round((resolved / total) * 100, 1) if total > 0 else 0,
        "by_category": categories,
    })


@public_bp.route("/map-issues", methods=["GET"])
def map_issues():
    """Return complaints that have GPS coordinates for the public OpenStreetMap view."""
    category = request.args.get("category", "").strip()
    status = request.args.get("status", "").strip()

    query = """
        SELECT complaint_code, title, category, location_text, latitude, longitude,
               status, priority, created_at
        FROM complaints
        WHERE latitude IS NOT NULL AND longitude IS NOT NULL
    """
    params = []
    if category and category in CATEGORIES:
        query += " AND category = ?"
        params.append(category)
    if status and status in STATUSES:
        query += " AND status = ?"
        params.append(status)

    query += " ORDER BY id DESC LIMIT 500"
    db = get_db()
    rows = db.execute(query, params).fetchall()
    return jsonify({"issues": [dict(r) for r in rows]})


@public_bp.route("/track/<complaint_code>", methods=["GET"])
def track_complaint(complaint_code: str):
    """Track any complaint publicly using its unique complaint ID."""
    code = complaint_code.strip().upper()
    if not code:
        return jsonify({"error": "Please enter a valid Complaint ID."}), 400

    db = get_db()
    row = db.execute(
        """
        SELECT c.id, c.complaint_code, c.title, c.category, c.description,
               c.location_text, c.latitude, c.longitude, c.image_path,
               c.status, c.priority, c.is_duplicate_suspected, c.duplicate_of_id,
               c.duplicate_distance_m, c.duplicate_reviewed, c.duplicate_note,
               c.created_at, c.updated_at, c.resolved_at
        FROM complaints c
        WHERE UPPER(c.complaint_code) = ?
        """,
        (code,),
    ).fetchone()

    if not row:
        return jsonify({"error": f"No complaint found with ID '{code}'."}), 404

    complaint = enrich_complaint_row(db, row)
    # Strip private contact details from public tracking response
    if complaint.get("assignment"):
        complaint["assignment"].pop("worker_phone", None)
        complaint["assignment"].pop("worker_email", None)
    complaint["updates"] = get_complaint_updates(db, row["id"])

    return jsonify({"complaint": complaint})
