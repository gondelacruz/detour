"""Database connection. SQLite by default (one file, nothing to set up); Postgres when DATABASE_URL is set.

The rest of the code talks to a small wrapper, so it uses one style on both: ? placeholders and rows read by column name.
"""
import os
import sqlite3
from pathlib import Path

HERE = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("DETOUR_DB", HERE / "detour.db"))

# Columns added to the fares table after the first version. An older SQLite file gets them on start.
NEW_FARE_COLUMNS = {
    "departs_on": "TEXT",
    "transfers": "INTEGER",
    "stay_is_estimate": "INTEGER NOT NULL DEFAULT 1",
}


# Columns added to the places table after the first version (see NEW_FARE_COLUMNS).
NEW_PLACE_COLUMNS = {"iata": "TEXT", "airport_type": "TEXT", "norm": "TEXT", "search": "TEXT", "intl": "INTEGER NOT NULL DEFAULT 0"}


class Conn:
    def __init__(self, raw, kind):
        self.raw, self.kind = raw, kind

    def _sql(self, sql):
        return sql.replace("?", "%s") if self.kind == "postgres" else sql

    def execute(self, sql, params=()):
        return self.raw.execute(self._sql(sql), params)

    def executemany(self, sql, rows):
        if self.kind == "postgres":
            with self.raw.cursor() as cursor:
                cursor.executemany(self._sql(sql), rows)
        else:
            self.raw.executemany(sql, rows)

    def executescript(self, script):
        """Runs several statements in a row. Scripts must not contain question marks or percent signs."""
        if self.kind == "postgres":
            self.raw.execute(script)
        else:
            self.raw.executescript(script)

    def commit(self):
        self.raw.commit()

    def rollback(self):
        self.raw.rollback()

    def close(self):
        self.raw.close()


def memory():
    """A throwaway SQLite database in memory, for tests and one-off checks."""
    raw = sqlite3.connect(":memory:")
    raw.row_factory = sqlite3.Row
    return Conn(raw, "sqlite")


def connect(path=None, url=None):
    """Postgres when a url is given or DATABASE_URL is set (and no file path is asked for), otherwise SQLite."""
    url = url or (None if path else os.environ.get("DATABASE_URL"))
    if url:
        import psycopg
        from psycopg.rows import dict_row
        # No server-side prepared statements: Neon's pooled connection strings (pgbouncer) do not support them.
        raw = psycopg.connect(url, row_factory=dict_row, connect_timeout=20, prepare_threshold=None)
        return Conn(raw, "postgres")
    # A request's connection is opened by one dependency and used by the next, which the server may run on another
    # thread (never at the same moment), so SQLite must allow that.
    raw = sqlite3.connect(str(path or DB_PATH), check_same_thread=False)
    raw.row_factory = sqlite3.Row
    raw.execute("PRAGMA foreign_keys = ON")
    return Conn(raw, "sqlite")


def create_schema(conn):
    name = "schema.postgres.sql" if conn.kind == "postgres" else "schema.sqlite.sql"
    conn.executescript((HERE / name).read_text())
    if conn.kind == "sqlite":
        have = {r["name"] for r in conn.execute("PRAGMA table_info(fares)")}
        for column, ddl in NEW_FARE_COLUMNS.items():
            if column not in have:
                conn.execute(f"ALTER TABLE fares ADD COLUMN {column} {ddl}")
        have = {r["name"] for r in conn.execute("PRAGMA table_info(places)")}
        for column, ddl in NEW_PLACE_COLUMNS.items():
            if column not in have:
                conn.execute(f"ALTER TABLE places ADD COLUMN {column} {ddl}")
        conn.execute("CREATE INDEX IF NOT EXISTS airports_place ON airports (place_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS places_iata ON places (iata)")
    conn.commit()
