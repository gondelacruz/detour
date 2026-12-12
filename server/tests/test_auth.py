"""Accounts, end to end through the API, on a temporary database."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import auth, db


class AuthTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "auth.db")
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

    def setUp(self):
        auth._failures.clear()
        self.client = TestClient(self.app)

    def register(self, email="ana@example.com", password="correct horse", name="Ana", client=None):
        return (client or self.client).post("/api/auth/register", json={"email": email, "password": password, "name": name})

    def test_register_signs_you_in_and_hides_the_password(self):
        res = self.register(email="Ana.One@Example.com")
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()["user"], {"email": "ana.one@example.com", "name": "Ana"})
        cookie = res.headers["set-cookie"].lower()
        self.assertIn("httponly", cookie)
        self.assertIn("samesite=lax", cookie)
        self.assertEqual(self.client.get("/api/me").json()["user"]["name"], "Ana")
        conn = db.connect()
        row = conn.execute("SELECT password_hash FROM users WHERE email = ?", ("ana.one@example.com",)).fetchone()
        self.assertTrue(row["password_hash"].startswith("scrypt$"))
        self.assertNotIn("correct horse", row["password_hash"])
        stored = [r["token_hash"] for r in conn.execute("SELECT token_hash FROM sessions")]
        self.assertTrue(all(len(t) == 64 for t in stored))   # a hash, not the cookie value
        self.assertNotIn(self.client.cookies.get("detour_session"), stored)
        conn.close()

    def test_bad_registrations(self):
        self.assertEqual(self.register(email="nope").status_code, 400)
        self.assertEqual(self.register(email="x@example.com", password="short").status_code, 400)
        self.assertEqual(self.register(email="x@example.com", name="   ").status_code, 400)
        self.assertEqual(self.register(email="dup@example.com").status_code, 201)
        self.assertEqual(self.register(email="DUP@example.com", client=TestClient(self.app)).status_code, 409)

    def test_login_logout_and_wrong_password(self):
        self.register(email="log@example.com")
        other = TestClient(self.app)
        self.assertEqual(other.get("/api/me").status_code, 401)
        bad = other.post("/api/auth/login", json={"email": "log@example.com", "password": "wrong password"})
        self.assertEqual(bad.status_code, 401)
        unknown = other.post("/api/auth/login", json={"email": "who@example.com", "password": "whatever 1"})
        self.assertEqual((unknown.status_code, unknown.json()), (401, bad.json()))   # same answer: no email probing
        ok = other.post("/api/auth/login", json={"email": "LOG@example.com", "password": "correct horse"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(other.get("/api/me").status_code, 200)
        other.post("/api/auth/logout")
        self.assertEqual(other.get("/api/me").status_code, 401)

    def test_too_many_wrong_passwords_are_slowed_down(self):
        self.register(email="brute@example.com")
        other = TestClient(self.app)
        codes = [other.post("/api/auth/login", json={"email": "brute@example.com", "password": f"guess number {i}"}).status_code
                 for i in range(7)]
        self.assertEqual(codes, [401] * 5 + [429] * 2)
        # even the right password waits, until the window passes
        self.assertEqual(other.post("/api/auth/login", json={"email": "brute@example.com", "password": "correct horse"}).status_code, 429)

    def test_expired_sessions_do_not_work(self):
        self.register(email="old@example.com")
        conn = db.connect()
        conn.execute("UPDATE sessions SET expires_at = '2000-01-01T00:00:00+00:00'")
        conn.commit()
        conn.close()
        self.assertEqual(self.client.get("/api/me").status_code, 401)

    def test_data_is_kept_per_person(self):
        self.register(email="one@example.com")
        two = TestClient(self.app)
        self.register(email="two@example.com", client=two)
        self.assertEqual(self.client.get("/api/me/data").json(), {})
        res = self.client.put("/api/me/data/saved", json={"value": [{"id": "t1", "stops": ["Rome"]}]})
        self.assertEqual(res.status_code, 200)
        self.client.put("/api/me/data/saved", json={"value": [{"id": "t2"}]})   # replaces, last write wins
        mine = self.client.get("/api/me/data").json()
        self.assertEqual(mine["saved"]["value"], [{"id": "t2"}])
        self.assertTrue(mine["saved"]["updated_at"])
        self.assertEqual(two.get("/api/me/data").json(), {})                       # the other person sees nothing
        self.assertEqual(TestClient(self.app).get("/api/me/data").status_code, 401)   # nor does a stranger

    def test_v2_trips_are_kept(self):
        self.register(email="trips@example.com")
        trips = [{"id": "t1", "title": "Japan in spring", "people": [], "board": {"theme": "paper", "blocks": []}}]
        self.assertEqual(self.client.put("/api/me/data/trips", json={"value": trips}).status_code, 200)
        self.assertEqual(self.client.get("/api/me/data").json()["trips"]["value"], trips)

    def test_only_known_keys_and_sizes(self):
        self.register(email="size@example.com")
        self.assertEqual(self.client.put("/api/me/data/anything", json={"value": 1}).status_code, 400)
        big = {"value": "x" * (auth.MAX_VALUE_BYTES + 10)}
        self.assertEqual(self.client.put("/api/me/data/account", json=big).status_code, 400)

    def test_deleting_an_account_removes_everything(self):
        self.register(email="bye@example.com")
        self.client.put("/api/me/data/account", json={"value": {"profile": {"name": "Ana"}}})
        self.assertEqual(self.client.request("DELETE", "/api/me", json={"password": "wrong wrong"}).status_code, 401)
        self.assertEqual(self.client.request("DELETE", "/api/me", json={"password": "correct horse"}).status_code, 200)
        conn = db.connect()
        for table in ("users", "sessions", "user_data"):
            left = conn.execute(f"SELECT COUNT(*) AS n FROM {table} WHERE {'email' if table == 'users' else 'user_id'} "
                                f"{'= ?' if table == 'users' else 'IN (SELECT id FROM users)'}",
                                ("bye@example.com",) if table == "users" else ()).fetchone()["n"]
            if table == "users":
                self.assertEqual(left, 0)
        self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM user_data WHERE user_id NOT IN (SELECT id FROM users)").fetchone()["n"], 0)
        conn.close()
        self.assertEqual(self.client.get("/api/me").status_code, 401)

    def test_changing_the_password_signs_out_other_devices(self):
        self.register(email="pw@example.com")
        phone = TestClient(self.app)
        phone.post("/api/auth/login", json={"email": "pw@example.com", "password": "correct horse"})
        self.assertEqual(phone.get("/api/me").status_code, 200)
        self.assertEqual(self.client.post("/api/me/password", json={"current": "nope nope", "new": "brand new pass"}).status_code, 401)
        self.assertEqual(self.client.post("/api/me/password", json={"current": "correct horse", "new": "short"}).status_code, 400)
        self.assertEqual(self.client.post("/api/me/password", json={"current": "correct horse", "new": "brand new pass"}).status_code, 200)
        self.assertEqual(self.client.get("/api/me").status_code, 200)     # this device stays signed in
        self.assertEqual(phone.get("/api/me").status_code, 401)           # the other one does not
        fresh = TestClient(self.app)
        self.assertEqual(fresh.post("/api/auth/login", json={"email": "pw@example.com", "password": "correct horse"}).status_code, 401)
        self.assertEqual(fresh.post("/api/auth/login", json={"email": "pw@example.com", "password": "brand new pass"}).status_code, 200)

    def test_reseeding_keeps_accounts(self):
        from server import seed
        self.register(email="keep@example.com")
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        self.assertEqual(self.client.get("/api/me").status_code, 200)


if __name__ == "__main__":
    unittest.main()
