"""SQLite connection and schema. The database is one file next to this module."""
import os
import sqlite3
from pathlib import Path

HERE = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("DETOUR_DB", HERE / "detour.db"))


def connect(path=None):
    conn = sqlite3.connect(str(path or DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def create_schema(conn):
    conn.executescript((HERE / "schema.sql").read_text())
    conn.commit()
