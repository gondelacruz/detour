"""Going by land: the train and bus estimates, the places close by, and the day trips they put into long stays."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import db, deck, ground, optimizer, seed


def place(name, code, lat, lon, iata=""):
    return {"name": name, "country_code": code, "lat": lat, "lon": lon, "iata": iata}


MADRID = place("Madrid", "ES", 40.4168, -3.7038)
VALENCIA = place("Valencia", "ES", 39.4699, -0.3763)
PALMA = place("Palma", "ES", 39.5696, 2.6502, "PMI")
GUANGZHOU = place("Guangzhou", "CN", 23.1291, 113.2644)
HONG_KONG = place("Hong Kong", "HK", 22.3193, 114.1694)
LONDON = place("London", "GB", 51.5074, -0.1278)
PARIS = place("Paris", "FR", 48.8566, 2.3522)
NEW_YORK = place("New York", "US", 40.7128, -74.0060)


class OptionsTests(unittest.TestCase):
    def test_madrid_valencia_is_a_fast_train_that_beats_flying(self):
        found = ground.compare(MADRID, VALENCIA, 60)
        self.assertEqual(found["best"]["mode"], "hsr")
        self.assertLess(found["best"]["hours"], 3)
        self.assertLess(found["best"]["price"]["high"], 60)
        self.assertTrue(found["better_than_flying"])

    def test_china_to_hong_kong_has_a_fast_train(self):
        self.assertEqual(ground.options(GUANGZHOU, HONG_KONG)[0]["mode"], "hsr")

    def test_no_land_route_to_an_island_or_across_an_ocean(self):
        self.assertEqual(ground.options(MADRID, PALMA), [])
        self.assertEqual(ground.options(LONDON, NEW_YORK), [])

    def test_the_channel_tunnel_is_a_train(self):
        modes = [o["mode"] for o in ground.options(LONDON, PARIS)]
        self.assertEqual(modes, ["hsr"])

    def test_prices_are_a_range_and_options_quickest_first(self):
        found = ground.options(MADRID, VALENCIA)
        self.assertEqual([o["hours"] for o in found], sorted(o["hours"] for o in found))
        for o in found:
            self.assertLessEqual(o["price"]["low"], o["price"]["high"])

    def test_hours_text(self):
        self.assertEqual(ground.hours_text(0.9), "55 min")
        self.assertEqual(ground.hours_text(2.0), "2 h")
        self.assertEqual(ground.hours_text(2.25), "2 h 15")


class RealDataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.path = Path(cls.tmp.name) / "test.db"
        cls.patch = mock.patch.object(db, "DB_PATH", cls.path)
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        from server.app import app
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def test_nearby_madrid_has_classic_day_trips(self):
        conn = db.connect()
        near = ground.nearby(conn, dict(optimizer._place(conn, "Madrid")), 3.5, 30)
        names = {n["name"] for n in near}
        self.assertIn("Toledo", names)
        self.assertTrue(all(n["best"]["hours"] <= 3.5 for n in near))
        self.assertNotIn("Madrid", names)

    def test_a_long_stay_gets_a_day_trip_and_a_short_one_does_not(self):
        conn = db.connect()
        long = deck.build_itinerary(conn, {"stops": [{"name": "Madrid", "nights": 5}]}, guides={})
        titles = [d["title"] for d in long["days"]]
        trips = [t for t in titles if t.startswith("Day trip to ")]
        self.assertEqual(len(trips), 1)
        self.assertNotEqual(titles.index(trips[0]), 0)                 # not the arrival day
        self.assertNotEqual(titles.index(trips[0]), len(titles) - 1)   # nor the day you leave
        day = long["days"][titles.index(trips[0])]
        self.assertEqual([s["kind"] for s in day["slots"]], ["travel", "trip", "travel"])
        self.assertIn("estimate", day["slots"][0]["note"])
        short = deck.build_itinerary(conn, {"stops": [{"name": "Madrid", "nights": 3}]}, guides={})
        self.assertFalse(any(d["title"].startswith("Day trip") for d in short["days"]))

    def test_api(self):
        r = self.client.get("/api/ground", params={"origin": "Madrid", "destination": "Valencia", "flight_eur": 80})
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertTrue(body["estimate"])
        self.assertEqual(body["best"]["mode"], "hsr")
        r = self.client.get("/api/ground/nearby", params={"place": "Madrid"})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["nearby"])


if __name__ == "__main__":
    unittest.main()
