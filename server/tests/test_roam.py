"""Roam's map: visas and prices for every country, for a group."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import db, roam, seed
from server.tests.test_airports import seeded


class World(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_one_person_gets_visas_and_prices(self):
        got = roam.world(self.conn, [{"from": "Madrid", "passports": ["Spain"]}])
        es, fr = got["countries"]["ES"], got["countries"]["FR"]
        self.assertEqual(es["visa"]["group"], "free")
        self.assertEqual(fr["visa"]["group"], "free")
        priced = [c for c in got["countries"].values() if c["price"]]
        self.assertTrue(priced)
        self.assertTrue(all(c["city"] and c["city_price"] <= c["price"] * 1.0001 for c in priced))
        self.assertEqual(got["priced"], 1)

    def test_nobody_known_means_nothing_painted(self):
        got = roam.world(self.conn, [{"from": "Nowhere at all", "passports": ["Atlantis"]}])
        self.assertTrue(all(c["visa"] is None and c["price"] is None for c in got["countries"].values()))

    def test_the_strictest_answer_counts_for_a_group(self):
        alone = roam.world(self.conn, [{"passports": ["ES"]}])["countries"]
        group = roam.world(self.conn, [{"passports": ["ES"]}, {"passports": ["IN"]}])["countries"]
        rank = {"free": 0, "electronic": 1, "visa": 2, "banned": 3}
        for code, c in group.items():
            if c["visa"] and alone[code]["visa"]:
                self.assertGreaterEqual(rank[c["visa"]["group"]], rank[alone[code]["visa"]["group"]])


class MixATrip(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()
        cls.two = [{"from": "Madrid", "name": "Gon"}, {"from": "London", "name": "Ana"}]

    def test_meeting_in_the_middle_is_somewhere_both_fly_to(self):
        got = roam.meet(self.conn, self.two, None, 4)
        self.assertTrue(got["cities"])
        for c in got["cities"]:
            self.assertNotIn(c["name"], ("Madrid", "London"))
            self.assertEqual(len(c["parts"]), 2)
            self.assertEqual(c["total"], sum(p["eur"] for p in c["parts"]))

    def test_meeting_needs_two_people(self):
        with self.assertRaises(ValueError):
            roam.meet(self.conn, self.two[:1])

    def test_meeting_inside_one_country(self):
        got = roam.meet(self.conn, self.two, None, 4, "Italy")
        names = {r["name"] for r in self.conn.execute("SELECT name FROM places WHERE country_code = 'IT'")}
        self.assertTrue(got["cities"])
        self.assertTrue(all(c["name"] in names for c in got["cities"]))

    def test_a_second_city_is_close_and_not_home(self):
        got = roam.pair(self.conn, self.two[:1], "Lisbon", None, 6)
        self.assertEqual(got["first"], "Lisbon")
        self.assertTrue(got["cities"])
        self.assertTrue(all(c["name"] not in ("Lisbon", "Madrid") and c["km"] <= 2500 for c in got["cities"]))
        self.assertTrue(all(c["between"]["eur"] >= 0 for c in got["cities"]))

    def test_prices_for_a_few_places_skip_unknown_ones(self):
        got = roam.place_prices(self.conn, self.two, ["Rome", "Nowhere at all", "Paris"])
        self.assertEqual(set(got["places"]), {"Rome", "Paris"})
        self.assertAlmostEqual(got["places"]["Rome"]["total"] / 2, got["places"]["Rome"]["each"], delta=1)
        rome = got["places"]["Rome"]["people"]
        self.assertEqual(len(rome), 2)
        self.assertEqual(sum(p["eur"] for p in rome), got["places"]["Rome"]["total"])
        self.assertTrue(all(p["from"] for p in rome))


class Endpoint(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "test.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def test_it_answers(self):
        from server.app import app
        r = TestClient(app).post("/api/roam/world", json={"people": [{"from": "Madrid", "passports": ["Spain"]}]})
        self.assertEqual(r.status_code, 200)
        self.assertIn("ES", r.json()["countries"])

    def test_the_mix_endpoints_answer(self):
        from server.app import app
        c = TestClient(app)
        two = [{"from": "Madrid", "name": "Gon"}, {"from": "London"}]
        self.assertEqual(c.post("/api/roam/meet", json={"people": two}).status_code, 200)
        self.assertEqual(c.post("/api/roam/meet", json={"people": two[:1]}).status_code, 400)
        self.assertEqual(c.post("/api/roam/pair", json={"people": two[:1], "first": "Lisbon", "nights": 6}).status_code, 200)
        r = c.post("/api/roam/places", json={"people": two, "places": ["Rome"]})
        self.assertEqual(r.status_code, 200)
        self.assertIn("Rome", r.json()["places"])
