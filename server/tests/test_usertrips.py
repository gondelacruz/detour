"""A person's trips kept one row each: the copy edited last wins, one trip never touches another, and the old all-in-one item moves."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import auth, db, usertrips


def trip(i, at, **more):
    return {"id": i, "title": i, "createdAt": "2027-01-01T00:00:00Z", "updatedAt": at, **more}


class UserTrips(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(path=":memory:")
        db.create_schema(self.conn)
        self.conn.execute("INSERT INTO users (email, name, password_hash, created_at) VALUES ('a@x.io', 'A', 'x', '2027')")
        self.uid = self.conn.execute("SELECT id FROM users").fetchone()["id"]

    def test_the_copy_edited_last_wins(self):
        self.assertTrue(usertrips.put(self.conn, self.uid, "t1", trip("t1", "2027-01-02T10:00:00Z", title="laptop"))["stored"])
        old = usertrips.put(self.conn, self.uid, "t1", trip("t1", "2027-01-01T10:00:00Z", title="old phone"))
        self.assertFalse(old["stored"])
        self.assertEqual(old["trip"]["title"], "laptop")
        usertrips.put(self.conn, self.uid, "t2", trip("t2", "2027-01-01T09:00:00Z"))
        self.assertEqual([t["id"] for t in usertrips.all_trips(self.conn, self.uid)], ["t1", "t2"])

    def test_bad_and_too_big(self):
        with self.assertRaises(ValueError):
            usertrips.put(self.conn, self.uid, "t1", trip("other", "x"))
        with self.assertRaises(ValueError):
            usertrips.put(self.conn, self.uid, "../x", trip("../x", "x"))
        with self.assertRaises(usertrips.TooBig):
            usertrips.put(self.conn, self.uid, "t1", trip("t1", "x", note="a" * (usertrips.MAX_TRIP_BYTES + 1)))

    def test_the_old_item_moves_and_old_apps_still_save(self):
        self.conn.execute("INSERT INTO user_data (user_id, key, value, updated_at) VALUES (?, 'trips', ?, '2027')",
                          (self.uid, json.dumps([trip("a", "2027-01-01"), trip("b", "2027-01-01")])))
        self.conn.commit()
        self.assertEqual(len(usertrips.all_trips(self.conn, self.uid)), 2)
        self.assertIsNone(self.conn.execute("SELECT 1 FROM user_data WHERE key = 'trips'").fetchone())
        auth.put_data(self.conn, self.uid, "trips", [trip("a", "2027-01-05", title="new"), trip("c", "2027-01-05")])
        got = {t["id"]: t["title"] for t in auth.all_data(self.conn, self.uid)["trips"]["value"]}
        self.assertEqual(got, {"a": "new", "b": "b", "c": "c"})


class Routes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "trips.db")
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

    def test_save_one_trip_signed_in(self):
        auth._failures.clear()
        c = TestClient(self.app)
        c.post("/api/auth/register", json={"email": "usertrips@example.com", "password": "a long password", "name": "U"})
        self.assertEqual(c.put("/api/me/trips/z1", json={"value": trip("z1", "2027-01-03")}).json()["stored"], True)
        self.assertEqual(c.put("/api/me/trips/z1", json={"value": trip("z1", "2027-01-01")}).json()["stored"], False)
        self.assertEqual(c.put("/api/me/trips/z1", json={"value": {"id": "nope"}}).status_code, 400)
        self.assertEqual([t["id"] for t in c.get("/api/me/trips").json()["trips"]], ["z1"])
        c.request("DELETE", "/api/me", json={"password": "a long password"})
        self.assertEqual(TestClient(self.app).get("/api/me/trips").status_code, 401)
