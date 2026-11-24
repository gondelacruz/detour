import unittest
from pathlib import Path

from server import optimizer
from server import db
from server.db import create_schema

NOW = "2026-11-23T10:00:00+00:00"


def build_db():
    """A tiny made-up world so every expected number can be worked out by hand."""
    conn = db.memory()
    create_schema(conn)
    conn.executemany("INSERT INTO countries VALUES (?, ?)",
                     [("AA", "Aland"), ("BB", "Bland"), ("CC", "Cland"), ("DD", "Dland"), ("EE", "Eland")])
    places = [  # id, name, kind, country, is_destination
        (1, "Home1", "country", "AA", 0), (2, "Home2", "country", "BB", 0),
        (3, "Sunny", "city", "CC", 1), (4, "Cold", "city", "DD", 1), (5, "Closed", "city", "EE", 1),
    ]
    conn.executemany("INSERT INTO places (id, name, kind, country_code, lat, lon, is_destination) "
                     "VALUES (?, ?, ?, ?, 0, 0, ?)", [(i, n, k, c, d) for i, n, k, c, d in places])
    rules = {"AA": {"CC": "F", "DD": "E", "EE": "X"}, "BB": {"CC": "R", "DD": "F", "EE": "F"}}
    conn.executemany("INSERT INTO visa_rules VALUES (?, ?, ?, NULL, 'test', '2026-01-01')",
                     [(p, d, s) for p, row in rules.items() for d, s in row.items()])
    fares = [(1, 3, 100, 50), (1, 4, 200, 40), (1, 5, 50, 30), (2, 3, 120, 50), (2, 4, 80, 40), (2, 5, 60, 30)]
    conn.executemany("INSERT INTO fares (origin_id, destination_id, flight_eur, stay_nightly_eur, source, "
                     "is_estimate, snapshot_at) VALUES (?, ?, ?, ?, 'test', 1, ?)",
                     [(o, d, f, s, NOW) for o, d, f, s in fares])
    conn.commit()
    return conn


MIXED = [{"name": "A", "passports": ["AA"], "origin": "Home1"}, {"name": "B", "passports": ["BB"], "origin": "Home2"}]


def names(out):
    return [r["destination"]["name"] for r in out["results"]]


class OptimizerTests(unittest.TestCase):
    def setUp(self):
        self.conn = build_db()

    def test_group_friction_is_the_worst_member(self):
        by_name = {r["destination"]["name"]: r for r in optimizer.search(self.conn, MIXED)["results"]}
        self.assertEqual(by_name["Sunny"]["group"]["friction"], "visa")      # A free, B needs a visa
        self.assertEqual(by_name["Cold"]["group"]["friction"], "electronic")  # A e-visa, B free

    def test_banned_is_hidden_by_default_and_shown_on_request(self):
        self.assertNotIn("Closed", names(optimizer.search(self.conn, MIXED)))
        out = optimizer.search(self.conn, MIXED, max_friction="banned")
        closed = next(r for r in out["results"] if r["destination"]["name"] == "Closed")
        self.assertEqual(closed["group"]["friction"], "banned")

    def test_sorted_by_average_cost(self):
        out = optimizer.search(self.conn, MIXED)
        self.assertEqual(names(out), ["Sunny", "Cold"])  # (100+120)/2 = 110 and (200+80)/2 = 140
        self.assertEqual(out["results"][0]["group"]["avg_total_pp_eur"], 110)

    def test_sorted_by_friction(self):
        self.assertEqual(names(optimizer.search(self.conn, MIXED, sort="friction")), ["Cold", "Sunny"])

    def test_round_trip_and_stay_cost(self):
        out = optimizer.search(self.conn, MIXED, nights=2)
        person_a = out["results"][0]["travellers"][0]  # Sunny, from Home1
        # CC has no price level, so it gets the world average (100): 31 a night, 27 food and 8 transport a day
        self.assertEqual((person_a["flight_eur"], person_a["stay_eur"], person_a["food_eur"], person_a["transport_eur"]),
                         (170, 62, 54, 16))
        self.assertEqual((person_a["visa_fee_eur"], person_a["total_eur"]), (0, 170 + 62 + 54 + 16))   # visa free: nothing to pay

    def test_budget_uses_the_worst_off_traveller(self):
        self.assertEqual(names(optimizer.search(self.conn, MIXED, budget_per_person=150)), ["Sunny"])

    def test_prices_say_where_they_come_from(self):
        prices = optimizer.search(self.conn, MIXED)["results"][0]["prices"]
        self.assertTrue(prices["is_estimate"])
        self.assertEqual((prices["snapshot_at"], prices["sources"]), (NOW, ["test"]))

    def test_destination_where_someone_lives_is_skipped(self):
        group = [{"passports": ["AA"], "origin": "Sunny"}]
        self.assertNotIn("Sunny", names(optimizer.search(self.conn, group)))

    def test_missing_visa_data_is_flagged_not_hidden(self):
        group = [{"passports": ["CC"], "origin": "Home1"}]  # no rules for passport CC
        out = optimizer.search(self.conn, group)
        friction = {r["destination"]["name"]: r["group"]["friction"] for r in out["results"]}
        self.assertEqual(friction, {"Sunny": "free", "Cold": "unknown", "Closed": "unknown"})  # Sunny is in CC: own country

    def test_fares_from_one_origin(self):
        out = optimizer.fares_from(self.conn, "Home1", nights=2)
        sunny = out["fares"]["Sunny"]
        self.assertEqual((sunny["flight"], sunny["kind"]), (170, "estimate"))   # 100 one way x 1.7
        self.assertEqual((sunny["stay"], sunny["food"], sunny["transport"]), (31, 27, 8))   # the stored 50 a night is ignored
        self.assertEqual(out["costs"]["basis"], "estimate")
        self.assertEqual(set(out["fares"]), {"Sunny", "Cold", "Closed"})
        self.assertEqual((out["prices"]["snapshot_at"], out["prices"]["is_estimate"]), (NOW, True))
        self.assertEqual(optimizer.fares_from(self.conn, "Home1")["fares"]["Sunny"]["flight"], 100)  # one way

    def test_fares_from_unknown_origin(self):
        with self.assertRaises(ValueError):
            optimizer.fares_from(self.conn, "Nowhere")

    def test_bad_input(self):
        with self.assertRaises(ValueError):
            optimizer.search(self.conn, [{"passports": ["AA"], "origin": "Nowhere"}])
        with self.assertRaises(ValueError):
            optimizer.search(self.conn, [{"passports": ["ZZ"], "origin": "Home1"}])
        with self.assertRaises(ValueError):
            optimizer.search(self.conn, [])


if __name__ == "__main__":
    unittest.main()
