"""Field Worker API routes: view assigned tasks, update progress, upload before/after images."""

from flask import Blueprint, jsonify, request
from backend.auth import get_current_user, role_required
from backend.db import get_db
from backend.utils import (
    create_notification,
    enrich_complaint_row,
    get_complaint_updates,
    save_uploaded_image,
)

worker_bp = Blueprint("worker", __name__, url_prefix="/api/worker")

ALLOWED_WORKER_STATUSES = {"Assigned", "In Progress", "Resolved"}


@worker_bp.route("/assignments", methods=["GET"])
@role_required("worker")
def my_assignments():
    worker = get_current_user()
    status = request.args.get("status", "").strip()

    query = """
        SELECT c.*, a.note AS assignment_note, a.assigned_at,
               u.full_name AS citizen_name, u.phone AS citizen_phone
        FROM assignments a
        JOIN complaints c ON c.id = a.complaint_id
        JOIN users u ON u.id = c.user_id
        WHERE a.worker_id = ? AND a.is_active = 1
    """
    params = [worker["id"]]
    if status:
        query += " AND c.status = ?"
        params.append(status)

    query += """
        ORDER BY
            CASE c.status WHEN 'In Progress' THEN 1 WHEN 'Assigned' THEN 2 ELSE 3 END,
            CASE c.priority WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END,
            c.id DESC
    """
    db = get_db()
    rows = db.execute(query, params).fetchall()
    tasks = []
    for r in rows:
        item = enrich_complaint_row(db, r)
        item["updates"] = get_complaint_updates(db, r["id"])
        tasks.append(item)

    # Stats for worker dashboard
    total = db.execute(
        "SELECT COUNT(*) AS n FROM assignments WHERE worker_id = ? AND is_active = 1",
        (worker["id"],),
    ).fetchone()["n"]
    in_progress = db.execute(
        """
        SELECT COUNT(*) AS n FROM assignments a
        JOIN complaints c ON c.id = a.complaint_id
        WHERE a.worker_id = ? AND a.is_active = 1 AND c.status = 'In Progress'
        """,
        (worker["id"],),
    ).fetchone()["n"]
    assigned = db.execute(
        """
        SELECT COUNT(*) AS n FROM assignments a
        JOIN complaints c ON c.id = a.complaint_id
        WHERE a.worker_id = ? AND a.is_active = 1 AND c.status = 'Assigned'
        """,
        (worker["id"],),
    ).fetchone()["n"]
    resolved = db.execute(
        """
        SELECT COUNT(*) AS n FROM assignments a
        JOIN complaints c ON c.id = a.complaint_id
        WHERE a.worker_id = ? AND a.is_active = 1 AND c.status = 'Resolved'
        """,
        (worker["id"],),
    ).fetchone()["n"]

    return jsonify({
        "assignments": tasks,
        "stats": {
            "total": total,
            "assigned": assigned,
            "in_progress": in_progress,
            "resolved": resolved,
        },
    })


@worker_bp.route("/assignments/<int:complaint_id>/update", methods=["POST"])
@role_required("worker")
def update_assignment(complaint_id: int):
    worker = get_current_user()
    db = get_db()

    assignment = db.execute(
        """
        SELECT a.id FROM assignments a
        WHERE a.complaint_id = ? AND a.worker_id = ? AND a.is_active = 1
        """,
        (complaint_id, worker["id"]),
    ).fetchone()
    if not assignment:
        return jsonify({"error": "This complaint is not currently assigned to you."}), 403

    complaint = db.execute("SELECT * FROM complaints WHERE id = ?", (complaint_id,)).fetchone()
    if not complaint:
        return jsonify({"error": "Complaint not found."}), 404

    if request.content_type and "multipart/form-data" in request.content_type:
        form = request.form
        before_file = request.files.get("before_image")
        after_file = request.files.get("after_image")
    else:
        form = request.get_json(silent=True) or {}
        before_file = None
        after_file = None

    new_status = str(form.get("status", complaint["status"])).strip()
    note = str(form.get("note", "")).strip()

    if new_status not in ALLOWED_WORKER_STATUSES:
        return jsonify({"error": "Field workers can set status to Assigned, In Progress, or Resolved."}), 400
    if len(note) < 5:
        return jsonify({"error": "Please enter a brief progress note (at least 5 characters)."}), 400

    try:
        before_path = save_uploaded_image(before_file, prefix="before") if before_file else None
        after_path = save_uploaded_image(after_file, prefix="after") if after_file else None
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    old_status = complaint["status"]
    if new_status == "Resolved":
        db.execute(
            """
            UPDATE complaints
            SET status = ?, updated_at = datetime('now', 'localtime'),
                resolved_at = datetime('now', 'localtime')
            WHERE id = ?
            """,
            (new_status, complaint_id),
        )
    else:
        db.execute(
            """
            UPDATE complaints
            SET status = ?, updated_at = datetime('now', 'localtime'), resolved_at = NULL
            WHERE id = ?
            """,
            (new_status, complaint_id),
        )

    db.execute(
        """
        INSERT INTO complaint_updates (
            complaint_id, actor_role, actor_id, actor_name,
            old_status, new_status, note, before_image_path, after_image_path
        )
        VALUES (?, 'worker', ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            complaint_id,
            worker["id"],
            worker["full_name"],
            old_status,
            new_status,
            note,
            before_path,
            after_path,
        ),
    )

    if old_status != new_status:
        title = f"Issue {new_status} ({complaint['complaint_code']})"
        msg = f"Field worker {worker['full_name']} updated status to {new_status}. Note: {note}"
    else:
        title = f"Work Progress Update ({complaint['complaint_code']})"
        msg = f"Field worker {worker['full_name']} posted an update: {note}"

    create_notification(db, complaint["user_id"], complaint_id, title, msg)
    db.commit()

    updated_row = db.execute("SELECT * FROM complaints WHERE id = ?", (complaint_id,)).fetchone()
    item = enrich_complaint_row(db, updated_row)
    item["updates"] = get_complaint_updates(db, complaint_id)

    return jsonify({
        "message": "Work progress updated successfully.",
        "complaint": item,
    })
