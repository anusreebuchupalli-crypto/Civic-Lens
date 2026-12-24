"""
Database initializer for CivicLens.
Creates the SQLite schema and ensures default staff accounts (admin and
field workers) exist for local testing and demonstrations.

NOTE: No fake complaints, citizens, or statistics are seeded. All complaint
records and dashboard metrics start empty and reflect real submissions only.
"""

import os
import sqlite3
from pathlib import Path
from werkzeug.security import generate_password_hash

BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = BASE_DIR / "database" / "civic_lens.db"
SCHEMA_PATH = BASE_DIR / "database" / "schema.sql"


def init_database(db_path: Path = DB_PATH) -> None:
    """Create tables from schema.sql and ensure default staff accounts exist."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")

    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.executescript(schema_sql)

        # Ensure a default Administrator account exists (credentials configurable via env)
        admin_email = os.environ.get("CIVICLENS_ADMIN_EMAIL", "admin@civiclens.gov")
        admin_password = os.environ.get("CIVICLENS_ADMIN_PASSWORD", "Admin@123")
        existing_admin = conn.execute(
            "SELECT id FROM admins WHERE email = ?", (admin_email,)
        ).fetchone()
        if not existing_admin:
            conn.execute(
                """
                INSERT INTO admins (full_name, email, department, password_hash)
                VALUES (?, ?, ?, ?)
                """,
                (
                    "Municipal Commissioner",
                    admin_email,
                    "Central Civic Control Room",
                    generate_password_hash(admin_password),
                ),
            )

        # Ensure default Field Worker accounts exist so Admin can assign tasks immediately
        default_workers = [
            (
                "Ravi Kumar",
                "ravi.roads@civiclens.gov",
                "9876501001",
                "Public Works & Roads",
                "Road Damage & Potholes, Drainage Problems",
                os.environ.get("CIVICLENS_WORKER1_PASSWORD", "Worker@123"),
            ),
            (
                "Meera Nair",
                "meera.sanitation@civiclens.gov",
                "9876501002",
                "Sanitation & Utilities",
                "Garbage Accumulation, Water Supply Problems, Streetlight Failures",
                os.environ.get("CIVICLENS_WORKER2_PASSWORD", "Worker@123"),
            ),
        ]

        for full_name, email, phone, department, specialization, password in default_workers:
            exists = conn.execute(
                "SELECT id FROM field_workers WHERE email = ?", (email,)
            ).fetchone()
            if not exists:
                conn.execute(
                    """
                    INSERT INTO field_workers (
                        full_name, email, phone, department, specialization, password_hash
                    )
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        full_name,
                        email,
                        phone,
                        department,
                        specialization,
                        generate_password_hash(password),
                    ),
                )

        conn.commit()
    finally:
        conn.close()


if __name__ == "__main__":
    init_database()
    print(f"CivicLens database initialized at: {DB_PATH}")
    print("Default staff accounts ensured (0 complaints seeded).")
