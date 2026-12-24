"""SQLite database connection helpers for CivicLens."""

import sqlite3
from flask import g
from backend.config import DATABASE_PATH


def get_db() -> sqlite3.Connection:
    """Return a request-scoped SQLite connection with foreign keys enabled."""
    if "db" not in g:
        conn = sqlite3.connect(str(DATABASE_PATH), timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        g.db = conn
    return g.db


def close_db(exception=None) -> None:
    """Close the request-scoped database connection if open."""
    db = g.pop("db", None)
    if db is not None:
        db.close()


def rows_to_dicts(rows) -> list[dict]:
    """Convert sqlite3.Row iterable to a list of plain dictionaries."""
    return [dict(row) for row in rows]
