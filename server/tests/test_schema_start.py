import unittest

from server import db


class Fake:
    """A Postgres connection that has every table, column and index already, and records what it is asked to run."""

    kind = "postgres"

    def __init__(self, script, missing=()):
        import re
        self.names = {
            "table_name": set(re.findall(r"CREATE TABLE IF NOT EXISTS (\w+)", script)),
            "column_name": set(re.findall(r"ALTER TABLE places ADD COLUMN IF NOT EXISTS (\w+)", script)) | {"id", "name"},
            "indexname": set(re.findall(r"CREATE INDEX IF NOT EXISTS (\w+)", script)),
        }
        for key in self.names:
            self.names[key] -= set(missing)
        self.ran = []

    def execute(self, sql, params=()):
        self.ran.append(sql)
        key = next((k for k in self.names if k in sql.split("FROM")[0]), None)
        return [{key: n} for n in self.names[key]] if key else []

    def executescript(self, script):
        self.ran.append("SCRIPT")

    def commit(self):
        pass


class StartingUp(unittest.TestCase):
    """A deploy must not wait for a lock the old instance holds: an up-to-date database gets no ALTER TABLE at start."""

    script = (db.HERE / "schema.postgres.sql").read_text()

    def test_an_up_to_date_database_runs_no_schema_change(self):
        conn = Fake(self.script)
        db.create_schema(conn)
        self.assertNotIn("SCRIPT", conn.ran)
        self.assertFalse(any("ALTER" in s or "lock_timeout" in s for s in conn.ran))

    def test_a_missing_column_runs_the_script_with_a_lock_timeout(self):
        conn = Fake(self.script, missing=("intl",))
        db.create_schema(conn)
        self.assertIn("SCRIPT", conn.ran)
        self.assertTrue(any("lock_timeout" in s for s in conn.ran))
