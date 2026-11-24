import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import auth, db, ingest_fares, seed, tracking


def next_month():
    today = tracking._today()
    return ingest_fares.months_from(f"{today.year:04d}-{today.month:02d}", 2)[1]


def offers_fetch(prices):
    """prices: {(origin_code, dest_code): euros}, always departing on the 14th of the asked month."""
    def fetch(origin, dest, month):
        if (origin, dest) not in prices:
            return []
        return [{"price": prices[(origin, dest)], "currency": "eur", "departs_on": f"{month}-14", "transfers": 0}]
    return fetch


class TrackingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = db.memory()
        db.create_schema(cls.conn)
        seed.seed(cls.conn)
        cls.user = auth.create_user(cls.conn, "t@example.com", "T", "password123")
        cls.other = auth.create_user(cls.conn, "u@example.com", "U", "password123")
        cls.month = next_month()

    def setUp(self):
        for table in ("tracked_routes", "fare_history"):
            self.conn.execute(f"DELETE FROM {table}")
        self.conn.execute("DELETE FROM fares WHERE is_estimate = 0")
        self.conn.commit()

    def track(self, a="Dubai", b="Madrid", month=None, target=None, user=None):
        return tracking.add_route(self.conn, user or self.user, a, b, month or self.month, target)

    def day(self, n):
        return f"2026-11-{n:02d}T05:00:00+00:00"

    def check(self, prices, day):
        ingest_fares.ingest(self.conn, offers_fetch(prices), self.month, origins=["Dubai"], pause=0, log=lambda *_: None,
                            now=self.day(day), months=1)

    def test_a_new_route_waits_for_its_first_price(self):
        self.track()
        route = tracking.list_routes(self.conn, self.user)[0]
        self.assertEqual((route["status"], route["latest"], route["history"]), ("waiting", None, []))

    def test_history_grows_and_status_follows_the_price(self):
        self.track(target=300)
        self.check({("DXB", "MAD"): 400}, 1)
        route = tracking.list_routes(self.conn, self.user)[0]
        self.assertEqual((route["status"], route["latest"]["price_eur"], route["below_target"]), ("new", 400, False))
        self.check({("DXB", "MAD"): 350}, 2)
        route = tracking.list_routes(self.conn, self.user)[0]
        self.assertEqual((route["status"], route["change_since_last_eur"]), ("down", -50))
        self.check({("DXB", "MAD"): 350}, 3)
        self.assertEqual(tracking.list_routes(self.conn, self.user)[0]["status"], "flat")
        self.check({("DXB", "MAD"): 380}, 4)
        self.assertEqual(tracking.list_routes(self.conn, self.user)[0]["status"], "up")
        self.check({("DXB", "MAD"): 290}, 10)
        route = tracking.list_routes(self.conn, self.user)[0]
        self.assertTrue(route["below_target"])
        self.assertEqual((route["lowest_eur"], len(route["history"])), (290, 5))
        self.assertEqual(route["change_week_eur"], 290 - 350)        # against the check 7 or more days earlier
        self.assertIn("aviasales.com/search/DXB14", route["latest"]["link"])

    def test_checking_twice_in_a_day_keeps_one_point(self):
        self.track()
        self.check({("DXB", "MAD"): 400}, 1)
        self.check({("DXB", "MAD"): 390}, 1)
        history = tracking.list_routes(self.conn, self.user)[0]["history"]
        self.assertEqual([h["price_eur"] for h in history], [390])

    def test_starting_to_track_uses_the_price_already_known(self):
        self.check({("DXB", "MAD"): 410}, 1)    # the weekly job found a price before anyone tracked it
        self.track()
        route = tracking.list_routes(self.conn, self.user)[0]
        self.assertEqual((route["status"], route["latest"]["price_eur"]), ("new", 410))

    def test_daily_job_only_checks_tracked_routes_and_leaves_fares_alone(self):
        self.track()
        before = self.conn.execute("SELECT COUNT(*) AS n FROM fares").fetchone()["n"]
        asked = []

        def fetch(o, d, m):
            asked.append((o, d, m))
            return [{"price": 333, "currency": "eur", "departs_on": f"{m}-20", "transfers": 0}]
        counts = ingest_fares.ingest_tracked(self.conn, fetch, pause=0, log=lambda *_: None, now=self.day(5))
        self.assertEqual(asked, [("DXB", "MAD", self.month)])
        self.assertEqual((counts["routes"], counts["recorded"]), (1, 1))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) AS n FROM fares").fetchone()["n"], before)
        self.assertEqual(tracking.list_routes(self.conn, self.user)[0]["latest"]["price_eur"], 333)

    def test_two_people_tracking_the_same_route_cost_one_request(self):
        self.track()
        self.track(user=self.other)
        asked = []
        ingest_fares.ingest_tracked(self.conn, lambda o, d, m: asked.append(1) or [], pause=0, log=lambda *_: None,
                                    now=self.day(5))
        self.assertEqual(len(asked), 1)

    def test_limits_and_bad_input(self):
        for place in ("Madrid", "Rome", "Paris", "Berlin", "Vienna"):
            self.track("Dubai", place)
        with self.assertRaises(tracking.LimitReached):
            self.track("Dubai", "Prague")
        self.track("Dubai", "Prague", user=self.other)           # the limit is per person
        for args in [("Dubai", "Dubai"), ("Dubai", "Atlantis"), ("Dubai", "Spain"), ("Dubai", "Rome", "2020-01"),
                     ("Dubai", "Rome", "nonsense"), ("Dubai", "Rome", "2099-01")]:
            with self.assertRaises(ValueError, msg=str(args)):
                tracking.add_route(self.conn, self.other, args[0], args[1], args[2] if len(args) > 2 else self.month)
        with self.assertRaises(ValueError):                       # already tracked
            self.track("Dubai", "Madrid")

    def test_target_and_removal_belong_to_their_owner(self):
        route_id = self.track()
        self.assertFalse(tracking.set_target(self.conn, self.other, route_id, 100))
        self.assertFalse(tracking.remove_route(self.conn, self.other, route_id))
        self.assertTrue(tracking.set_target(self.conn, self.user, route_id, 123))
        self.assertEqual(tracking.list_routes(self.conn, self.user)[0]["target_eur"], 123)
        self.assertTrue(tracking.remove_route(self.conn, self.user, route_id))
        self.assertEqual(tracking.list_routes(self.conn, self.user), [])

    def test_old_history_is_pruned(self):
        self.check({("DXB", "MAD"): 400}, 1)
        ingest_fares.prune_history(self.conn, "2028-01-01T00:00:00+00:00")
        self.assertEqual(self.conn.execute("SELECT COUNT(*) AS n FROM fare_history").fetchone()["n"], 0)


class TrackingApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "t.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        from server.app import app
        cls.app = app
        cls.month = next_month()

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def test_needs_an_account_and_enforces_the_limit(self):
        client = TestClient(self.app)
        self.assertEqual(client.get("/api/tracking").status_code, 401)
        auth._failures.clear()
        client.post("/api/auth/register", json={"email": "trk@example.com", "password": "password123", "name": "T"})
        body = {"origin": "Dubai", "destination": "Madrid", "month": self.month, "target_eur": 250}
        res = client.post("/api/tracking", json=body)
        self.assertEqual(res.status_code, 201)
        listed = client.get("/api/tracking").json()
        self.assertEqual((listed["limit"], listed["routes"][0]["destination"], listed["routes"][0]["target_eur"]),
                         (tracking.MAX_TRACKED, "Madrid", 250))
        self.assertEqual(client.post("/api/tracking", json=body).status_code, 400)          # duplicate
        rid = res.json()["id"]
        self.assertEqual(client.patch(f"/api/tracking/{rid}", json={"target_eur": 199}).status_code, 200)
        self.assertEqual(client.get("/api/tracking").json()["routes"][0]["target_eur"], 199)
        for place in ("Rome", "Paris", "Berlin", "Vienna"):
            client.post("/api/tracking", json={**body, "destination": place})
        self.assertEqual(client.post("/api/tracking", json={**body, "destination": "Prague"}).status_code, 403)
        stranger = TestClient(self.app)
        stranger.post("/api/auth/register", json={"email": "other@example.com", "password": "password123", "name": "O"})
        self.assertEqual(stranger.delete(f"/api/tracking/{rid}").status_code, 404)
        self.assertEqual(client.delete(f"/api/tracking/{rid}").status_code, 200)


if __name__ == "__main__":
    unittest.main()
