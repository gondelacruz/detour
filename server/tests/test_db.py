"""The database layer: a connection opened on one thread can be used on another, as the server's request handling needs."""
import tempfile
import threading
import unittest
from pathlib import Path

from server import db


class Threads(unittest.TestCase):
    def test_a_connection_made_on_one_thread_works_on_another(self):
        with tempfile.TemporaryDirectory() as tmp:
            conn = db.connect(Path(tmp) / "t.db")
            conn.execute("CREATE TABLE t (n INTEGER)")
            conn.execute("INSERT INTO t VALUES (1)")
            seen = {}

            def read():
                try:
                    seen["n"] = conn.execute("SELECT n FROM t").fetchone()["n"]
                except Exception as err:   # sqlite3.ProgrammingError before the fix
                    seen["error"] = repr(err)

            worker = threading.Thread(target=read)
            worker.start()
            worker.join()
            conn.close()
        self.assertEqual(seen, {"n": 1})


if __name__ == "__main__":
    unittest.main()
