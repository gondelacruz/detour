"""What people tell the team, kept and (when set up) emailed; an error repeated the same day is kept but mailed once."""
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import auth, db, feedback


class Feedback(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(path=":memory:")
        db.create_schema(self.conn)

    def test_kept_and_mailed_when_an_address_is_set(self):
        self.assertFalse(feedback.keep(self.conn, "idea", "A dark mode"))              # no address set: kept only
        with mock.patch.dict(os.environ, {"DETOUR_FEEDBACK_TO": "team@example.com"}):
            self.assertTrue(feedback.keep(self.conn, "problem", "The map is blank", page="/roam"))
            self.assertTrue(feedback.keep(self.conn, "error", "TypeError: x is undefined"))
            self.assertFalse(feedback.keep(self.conn, "error", "TypeError: x is undefined"))   # seen today already
        self.assertEqual(self.conn.execute("SELECT COUNT(*) AS n FROM feedback").fetchone()["n"], 4)
        with self.assertRaises(ValueError):
            feedback.keep(self.conn, "idea", "   ")
        subject, text, body = feedback.message("problem", "The map <b>is</b> blank", "/roam", "", "ana@example.com")
        self.assertIn("A problem: The map", subject)
        self.assertNotIn("<b>", body)


class Route(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "fb.db")
        cls.patch.start()
        conn = db.connect()
        db.create_schema(conn)
        conn.close()
        from server.app import app
        cls.app = app

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def test_signed_out_and_in_and_the_account_deleted(self):
        auth._failures.clear()
        c = TestClient(self.app)
        self.assertEqual(c.post("/api/feedback", json={"kind": "idea", "text": "More beaches", "contact": "x@example.com"}).status_code, 200)
        self.assertEqual(c.post("/api/feedback", json={"kind": "spam", "text": "x"}).status_code, 422)
        c.post("/api/auth/register", json={"email": "fb@example.com", "password": "a long password", "name": "F"})
        c.post("/api/feedback", json={"kind": "problem", "text": "Saving failed", "page": "/trip/1"})
        conn = db.connect()
        self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM feedback WHERE user_id IS NOT NULL").fetchone()["n"], 1)
        c.request("DELETE", "/api/me", json={"password": "a long password"})
        self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM feedback WHERE user_id IS NOT NULL").fetchone()["n"], 0)
        self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM feedback").fetchone()["n"], 2)
