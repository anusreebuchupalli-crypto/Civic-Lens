"""Admin API routes: view/filter complaints, assign workers, priority/status, duplicate review, analytics."""

from flask import Blueprint, jsonify, request
from werkzeug.security import generate_password_hash

from backend.auth import get_current_user, role_required
from backend.config import CATEGORIES, PRIORITIES, STATUSES
from backend.db import get_db
from backend.utils import (
    create_notification,
    enrich_complaint_row,
    get_complaint_updates,
    is_valid_email,
)

admin_bp = Blueprint("admin", __name__, url_prefix="/api/admin")


@admin_bp.route("/analytics", methods=["GET"])
@role_required("admin")
def analytics():
    db = get_db()
    total = db.execute("SELECT COUNT(*) AS n FROM complaints").fetchone()["n"]
    resolved = db.execute(
        "SELECT COUNT(*) AS n FROM complaints WHERE status = 'Resolved'"
    ).fetchone()["n"]
    pending = total - resolved
    high_priority_open = db.execute(
        "SELECT COUNT(*) AS n FROM complaints WHERE priority = 'High' AND status != 'Resolved'"
    ).fetchone()["n"]
    suspected_duplicates = db.execute(
        "SELECT COUNT(*) AS n FROM complaints WHERE is_duplicate_suspected = 1 AND duplicate_reviewed = 0"
    ).fetchone()["n"]
    total_citizens = db.execute("SELECT COUNT(*) AS n FROM users").fetchone()["n"]
    active_workers = db.execute(
        "SELECT COUNT(*) AS n FROM field_workers WHERE is_active = 1"
    ).fetchone()["n"]

    # Counts by status (preserve workflow order)
    status_map = {s: 0 for s in STATUSES}
    for r in db.execute("SELECT status, COUNT(*) AS count FROM complaints GROUP BY status").fetchall():
        status_map[r["status"]] = r["count"]

    # Counts by category
    category_map = {c: 0 for c in CATEGORIES}
    for r in db.execute("SELECT category, COUNT(*) AS count FROM complaints GROUP BY category").fetchall():
        category_map[r["category"]] = r["count"]

    # Counts by priority
    priority_map = {p: 0 for p in PRIORITIES}
    for r in db.execute("SELECT priority, COUNT(*) AS count FROM complaints GROUP BY priority").fetchall():
        priority_map[r["priority"]] = r["count"]

    # Monthly trend from actual records
    trend_rows = db.execute(
        """
        SELECT strftime('%Y-%m', created_at) AS month,
               COUNT(*) AS total,
               SUM(CASE WHEN status = 'Resolved' THEN 1 ELSE 0 END) AS resolved
        FROM complaints
        GROUP BY strftime('%Y-%m', created_at)
        ORDER BY month ASC
        LIMIT 12
        """
    ).fetchall()
    monthly_trend = [
        {"month": r["month"], "total": r["total"], "resolved": r["resolved"]}
        for r in trend_rows
    ]

    return jsonify({
        "summary": {
            "total": total,
            "resolved": resolved,
            "pending": pending,
            "high_priority_open": high_priority_open,
            "suspected_duplicates": suspected_duplicates,
            "total_citizens": total_citizens,
            "active_workers": active_workers,
            "resolution_rate": round((resolved / total) * 100, 1) if total > 0 else 0,
        },
        "by_status": status_map,
        "by_category": category_map,
        "by_priority": priority_map,
        "monthly_trend": monthly_trend,
    })


@admin_bp.route("/complaints", methods=["GET"])
@role_required("admin")
def list_complaints():
    category = request.args.get("category", "").strip()
    status = request.args.get("status", "").strip()
    priority = request.args.get("priority", "").strip()
    duplicates_only = request.args.get("duplicates_only", "").strip().lower() == "true"
    search = request.args.get("search", "").strip()

    query = """
        SELECT c.*, u.full_name AS citizen_name, u.email AS citizen_email, u.phone AS citizen_phone
        FROM complaints c
        JOIN users u ON u.id = c.user_id
        WHERE 1 = 1
    """
    params = []

    if category and category in CATEGORIES:
        query += " AND c.category = ?"
        params.append(category)
    if status and status in STATUSES:
        query += " AND c.status = ?"
        params.append(status)
    if priority and priority in PRIORITIES:
        query += " AND c.priority = ?"
        params.append(priority)
    if duplicates_only:
        query += " AND c.is_duplicate_suspected = 1 AND c.duplicate_reviewed = 0"
    if search:
        like = f"%{search}%"
        query += " AND (c.complaint_code LIKE ? OR c.title LIKE ? OR c.location_text LIKE ? OR u.full_name LIKE ?)"
        params.extend([like, like, like, like])

    query += """
        ORDER BY
            CASE c.priority WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END,
            c.id DESC
    """
    db = get_db()
    rows = db.execute(query, params).fetchall()
    complaints = [enrich_complaint_row(db, r) for r in rows]
    return jsonify({"complaints": complaints})


@admin_bp.route("/complaints/<int:complaint_id>", methods=["GET"])
@role_required("admin")
def complaint_detail(complaint_id: int):
    db = get_db()
    row = db.execute(
        """
        SELECT c.*, u.full_name AS citizen_name, u.email AS citizen_email, u.phone AS citizen_phone
        FROM complaints c
        JOIN users u ON u.id = c.user_id
        WHERE c.id = ?
        """,
        (complaint_id,),
    ).fetchone()
    if not row:
        return jsonify({"error": "Complaint not found."}), 404

    item = enrich_complaint_row(db, row)
    item["updates"] = get_complaint_updates(db, complaint_id)
    return jsonify({"complaint": item})


@admin_bp.route("/complaints/<int:complaint_id>", methods=["PATCH"])
@role_required("admin")
def update_complaint(complaint_id: int):
    """Update complaint status and/or priority with audit log & citizen notification."""
    admin = get_current_user()
    data = request.get_json(silent=True) or {}
    new_status = data.get("status")
    new_priority = data.get("priority")
    note = str(data.get("note", "")).strip()

    db = get_db()
    row = db.execute("SELECT * FROM complaints WHERE id = ?", (complaint_id,)).fetchone()
    if not row:
        return jsonify({"error": "Complaint not found."}), 404

    updates = []
    params = []
    changes = []

    old_status = row["status"]
    old_priority = row["priority"]

    if new_status is not None:
        if new_status not in STATUSES:
            return jsonify({"error": "Invalid status value."}), 400
        if new_status != old_status:
            updates.append("status = ?")
            params.append(new_status)
            changes.append(f"Status changed from {old_status} to {new_status}")
            if new_status == "Resolved":
                updates.append("resolved_at = datetime('now', 'localtime')")
            elif old_status == "Resolved":
                updates.append("resolved_at = NULL")

    if new_priority is not None:
        if new_priority not in PRIORITIES:
            return jsonify({"error": "Invalid priority value."}), 400
        if new_priority != old_priority:
            updates.append("priority = ?")
            params.append(new_priority)
            changes.append(f"Priority changed from {old_priority} to {new_priority}")

    if not updates and not note:
        return jsonify({"error": "No changes provided to update."}), 400

    updates.append("updated_at = datetime('now', 'localtime')")
    params.append(complaint_id)
    db.execute(f"UPDATE complaints SET {', '.join(updates)} WHERE id = ?", params)

    log_note = note if note else (". ".join(changes) + ".")
    if changes and note:
        log_note = f"{'. '.join(changes)}. Note: {note}"

    db.execute(
        """
        INSERT INTO complaint_updates (
            complaint_id, actor_role, actor_id, actor_name, old_status, new_status, note
        )
        VALUES (?, 'admin', ?, ?, ?, ?, ?)
        """,
        (
            complaint_id,
            admin["id"],
            admin["full_name"],
            old_status,
            new_status if new_status else old_status,
            log_note,
        ),
    )

    if changes:
        create_notification(
            db,
            row["user_id"],
            complaint_id,
            f"Update on {row['complaint_code']}",
            f"{'. '.join(changes)}.{' ' + note if note else ''}",
        )

    db.commit()
    updated = db.execute("SELECT * FROM complaints WHERE id = ?", (complaint_id,)).fetchone()
    return jsonify({
        "message": "Complaint updated successfully.",
        "complaint": enrich_complaint_row(db, updated),
    })


@admin_bp.route("/complaints/<int:complaint_id>/assign", methods=["POST"])
@role_required("admin")
def assign_worker(complaint_id: int):
    admin = get_current_user()
    data = request.get_json(silent=True) or {}
    worker_id = data.get("worker_id")
    note = str(data.get("note", "")).strip()
    priority = data.get("priority")

    if not worker_id:
        return jsonify({"error": "Please select a field worker to assign."}), 400

    db = get_db()
    complaint = db.execute("SELECT * FROM complaints WHERE id = ?", (complaint_id,)).fetchone()
    if not complaint:
        return jsonify({"error": "Complaint not found."}), 404

    worker = db.execute(
        "SELECT * FROM field_workers WHERE id = ? AND is_active = 1", (int(worker_id),)
    ).fetchone()
    if not worker:
        return jsonify({"error": "Selected field worker not found or inactive."}), 404

    # Deactivate prior assignments so only the active assignment is shown
    db.execute("UPDATE assignments SET is_active = 0 WHERE complaint_id = ?", (complaint_id,))
    db.execute(
        """
        INSERT INTO assignments (complaint_id, worker_id, assigned_by, note, is_active)
        VALUES (?, ?, ?, ?, 1)
        """,
        (complaint_id, worker["id"], admin["id"], note or None),
    )

    old_status = complaint["status"]
    new_status = "Assigned" if old_status in ("Submitted", "Under Review", "Assigned") else old_status
    new_priority = priority if priority in PRIORITIES else complaint["priority"]

    db.execute(
        """
        UPDATE complaints
        SET status = ?, priority = ?, updated_at = datetime('now', 'localtime')
        WHERE id = ?
        """,
        (new_status, new_priority, complaint_id),
    )

    log_note = f"Assigned to field worker {worker['full_name']} ({worker['department']})."
    if note:
        log_note += f" Instructions: {note}"

    db.execute(
        """
        INSERT INTO complaint_updates (
            complaint_id, actor_role, actor_id, actor_name, old_status, new_status, note
        )
        VALUES (?, 'admin', ?, ?, ?, ?, ?)
        """,
        (complaint_id, admin["id"], admin["full_name"], old_status, new_status, log_note),
    )

    create_notification(
        db,
        complaint["user_id"],
        complaint_id,
        f"Field Worker Assigned ({complaint['complaint_code']})",
        f"Your complaint '{complaint['title']}' has been assigned to {worker['full_name']} ({worker['department']}).",
    )

    db.commit()
    updated = db.execute("SELECT * FROM complaints WHERE id = ?", (complaint_id,)).fetchone()
    return jsonify({
        "message": f"Complaint assigned to {worker['full_name']}.",
        "complaint": enrich_complaint_row(db, updated),
    })


@admin_bp.route("/complaints/<int:complaint_id>/review-duplicate", methods=["POST"])
@role_required("admin")
def review_duplicate(complaint_id: int):
    """Admin marks a suspected duplicate flag as reviewed (never merges automatically)."""
    admin = get_current_user()
    data = request.get_json(silent=True) or {}
    decision = str(data.get("decision", "dismiss")).strip().lower()
    note = str(data.get("note", "")).strip()

    if decision not in {"confirm", "dismiss"}:
        return jsonify({"error": "Invalid decision. Use 'confirm' or 'dismiss'."}), 400

    db = get_db()
    complaint = db.execute("SELECT * FROM complaints WHERE id = ?", (complaint_id,)).fetchone()
    if not complaint:
        return jsonify({"error": "Complaint not found."}), 404

    if decision == "confirm":
        review_note = note or "Confirmed as related to an existing nearby complaint. Kept separate for audit transparency."
        is_suspected = 1
        label = "Duplicate Flag Confirmed"
    else:
        review_note = note or "Reviewed by admin: verified as a distinct civic issue."
        is_suspected = 0
        label = "Marked as Distinct Issue"

    db.execute(
        """
        UPDATE complaints
        SET is_duplicate_suspected = ?, duplicate_reviewed = 1, duplicate_note = ?,
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
        """,
        (is_suspected, review_note, complaint_id),
    )

    db.execute(
        """
        INSERT INTO complaint_updates (
            complaint_id, actor_role, actor_id, actor_name, old_status, new_status, note
        )
        VALUES (?, 'admin', ?, ?, ?, ?, ?)
        """,
        (
            complaint_id,
            admin["id"],
            admin["full_name"],
            complaint["status"],
            complaint["status"],
            f"Duplicate Review ({label}): {review_note}",
        ),
    )

    db.commit()
    updated = db.execute("SELECT * FROM complaints WHERE id = ?", (complaint_id,)).fetchone()
    return jsonify({
        "message": f"Duplicate review saved ({label}).",
        "complaint": enrich_complaint_row(db, updated),
    })


@admin_bp.route("/workers", methods=["GET"])
@role_required("admin")
def list_workers():
    db = get_db()
    rows = db.execute(
        """
        SELECT w.id, w.full_name, w.email, w.phone, w.department, w.specialization,
               w.is_active, w.created_at,
               (SELECT COUNT(*) FROM assignments a
                JOIN complaints c ON c.id = a.complaint_id
                WHERE a.worker_id = w.id AND a.is_active = 1 AND c.status != 'Resolved') AS active_tasks,
               (SELECT COUNT(*) FROM assignments a
                JOIN complaints c ON c.id = a.complaint_id
                WHERE a.worker_id = w.id AND a.is_active = 1 AND c.status = 'Resolved') AS resolved_tasks
        FROM field_workers w
        ORDER BY w.is_active DESC, w.full_name ASC
        """
    ).fetchall()
    return jsonify({"workers": [dict(r) for r in rows]})


@admin_bp.route("/workers", methods=["POST"])
@role_required("admin")
def create_worker():
    data = request.get_json(silent=True) or {}
    full_name = str(data.get("full_name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    phone = str(data.get("phone", "")).strip()
    department = str(data.get("department", "")).strip()
    specialization = str(data.get("specialization", "")).strip()
    password = str(data.get("password", ""))

    if len(full_name) < 2:
        return jsonify({"error": "Worker full name is required."}), 400
    if not is_valid_email(email):
        return jsonify({"error": "Please provide a valid email address."}), 400
    if not department:
        return jsonify({"error": "Department is required."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters."}), 400

    db = get_db()
    if db.execute("SELECT id FROM field_workers WHERE email = ?", (email,)).fetchone():
        return jsonify({"error": "A field worker with this email already exists."}), 409

    cursor = db.execute(
        """
        INSERT INTO field_workers (full_name, email, phone, department, specialization, password_hash)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (full_name, email, phone or None, department, specialization or None, generate_password_hash(password)),
    )
    db.commit()

    row = db.execute(
        "SELECT id, full_name, email, phone, department, specialization, is_active, created_at FROM field_workers WHERE id = ?",
        (cursor.lastrowid,),
    ).fetchone()
    return jsonify({"message": "Field worker added successfully.", "worker": dict(row)}), 201


@admin_bp.route("/workers/<int:worker_id>/toggle", methods=["PATCH"])
@role_required("admin")
def toggle_worker(worker_id: int):
    db = get_db()
    row = db.execute("SELECT id, is_active FROM field_workers WHERE id = ?", (worker_id,)).fetchone()
    if not row:
        return jsonify({"error": "Field worker not found."}), 404
    new_state = 0 if row["is_active"] else 1
    db.execute("UPDATE field_workers SET is_active = ? WHERE id = ?", (new_state, worker_id))
    db.commit()
    return jsonify({"message": "Worker status updated.", "is_active": new_state})
