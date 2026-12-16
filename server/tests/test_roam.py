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
