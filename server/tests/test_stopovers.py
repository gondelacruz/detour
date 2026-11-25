"""Stopovers and self-transfers: ticket labels, risks, entry rules and the cost of the nights in the stop.

The world is a line along the equator, so distances follow from the longitudes and every number can be worked out by hand.
"""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import costs, db, optimizer, seed, stopovers
from server.db import create_schema

NOW = "2026-11-23T10:00:00+00:00"


def build_db():
    conn = db.memory()
    create_schema(conn)
    conn.executemany("INSERT INTO countries VALUES (?, ?)",
                     [("AA", "Aland"), ("BB", "Bland"), ("CC", "Cland"), ("AZ", "Azerbaijan"), ("EE", "Eland"),
                      ("FF", "Fland"), ("GG", "Gland")])
    places = [  # id, name, country, longitude on the equator, is_destination
        (1, "Home", "AA", 0, 0), (2, "Goal", "CC", 90, 1), (3, "Mid", "AZ", 45, 1), (4, "Gate", "EE", 60, 1),
        (5, "Back", "FF", -80, 1), (6, "Chain", "GG", 20, 1), (7, "Near", "GG", 10, 1),
    ]
    conn.executemany("INSERT INTO places (id, name, kind, country_code, lat, lon, is_destination) VALUES (?, ?, 'city', ?, 0, ?, ?)",
                     [(i, n, c, lon, d) for i, n, c, lon, d in places])
    rules = {"AA": {"AZ": "F", "EE": "R", "FF": "F", "GG": "F", "CC": "F"},
             "BB": {"AZ": "E", "EE": "F", "FF": "F", "GG": "F", "CC": "F"}}
    conn.executemany("INSERT INTO visa_rules VALUES (?, ?, ?, NULL, 'test', '2026-01-01')",
                     [(p, d, s) for p, row in rules.items() for d, s in row.items()])
    #        origin, destination, euros, is_estimate
    fares = [(1, 2, 400, 0),                       # Home to Goal, the direct fare
             (1, 3, 150, 0), (3, 2, 180, 0),       # through Mid: 330
             (1, 4, 120, 0), (4, 2, 150, 0),       # through Gate: 270
             (1, 5, 100, 0), (5, 2, 100, 0),       # through Back, far in the wrong direction
             (1, 6, 300, 1), (7, 6, 60, 0), (1, 7, 150, 0), (6, 2, 90, 0)]   # Home to Chain only exists as an estimate
    conn.executemany("INSERT INTO fares (origin_id, destination_id, flight_eur, stay_nightly_eur, source, is_estimate, snapshot_at) "
                     "VALUES (?, ?, ?, 30, 'test', ?, ?)", [(o, d, f, e, NOW) for o, d, f, e in fares])
    conn.commit()
    return conn


class StopoverTests(unittest.TestCase):
    def setUp(self):
        self.conn = build_db()

    def layover(self, **kw):
        return optimizer.layover_options(self.conn, "Home", "Goal", **kw)

    def test_every_stop_is_two_separate_tickets_and_the_direct_fare_is_one(self):
        out = self.layover()
        self.assertEqual((out["direct"]["ticket"], out["direct"]["ticket_label"]), ("single", "One ticket"))
        for name, hub in out["hubs"].items():
            self.assertEqual((hub["ticket"], hub["ticket_label"]), ("self_transfer", "Two separate tickets (self-transfer)"), name)
            self.assertIn(hub["risk"], ("medium", "high"))   # never "low": separate tickets always carry some risk
            self.assertTrue(any(r["key"] == "separate_tickets" for r in hub["risks"]))

    def test_the_stop_is_never_the_origin_or_the_destination(self):
        # No hidden-city options: both flights are flown and the stop is somewhere else
        self.assertTrue({"Home", "Goal"}.isdisjoint(self.layover()["hubs"]))

    def test_the_price_of_the_stop_against_the_direct_flight(self):
        mid = self.layover(nights=2)["hubs"]["Mid"]
        self.assertEqual((mid["flights_eur"], mid["vs_direct_eur"]), (330, -70))
        # Azerbaijan: stay 17, food 14, transport 5 a day, two nights
        self.assertEqual((mid["time_there"]["eur"], mid["time_there"]["basis"]), (72, "estimate"))
        self.assertEqual(mid["extra_eur"], 2)   # -70 + 72, and no passports so no visa fee
        self.assertEqual(mid["priced_on"], "real")

    def test_stops_come_cheapest_first(self):
        self.assertEqual(list(self.layover()["hubs"]), ["Gate", "Mid"])   # 270 and 330 against 400 direct

    def test_a_same_day_change_is_high_risk_and_a_night_in_the_stop_lowers_it(self):
        same_day = self.layover(nights=0)["hubs"]["Mid"]
        self.assertEqual((same_day["risk"], same_day["time_there"]["eur"], same_day["time_there"]["basis"]), ("high", 0, "none"))
        night = self.layover(nights=1)["hubs"]["Mid"]
        self.assertEqual(night["risk"], "medium")
        levels = {r["key"]: r["level"] for r in night["risks"]}
        self.assertEqual((levels["missed_connection"], levels["separate_tickets"]), ("low", "medium"))
        self.assertIn("1 night in Mid", next(r["text"] for r in night["risks"] if r["key"] == "missed_connection"))

    def test_a_stop_too_far_out_of_the_way_is_skipped_and_says_why(self):
        out = self.layover()
        self.assertNotIn("Back", out["hubs"])
        # Home to Back to Goal is 250 degrees against 90 flown directly
        self.assertIn(("Back", "detour"), [(s["hub"], s["reason"]) for s in out["skipped"]])
        self.assertEqual(out["hubs"]["Mid"]["detour"], 1.0)

    def test_a_flight_that_is_already_two_tickets_is_not_chained_into_a_third(self):
        out = self.layover()
        self.assertNotIn("Chain", out["hubs"])
        self.assertIn(("Chain", "chained"), [(s["hub"], s["reason"]) for s in out["skipped"]])

    def test_short_trips_still_get_stops(self):
        self.assertFalse(stopovers.is_detour(300, 1200))     # 4x the line but only 900 km longer
        self.assertTrue(stopovers.is_detour(300, 1400))
        self.assertFalse(stopovers.is_detour(0, 50))         # no distance to compare with

    def test_without_passports_the_entry_rules_are_not_checked_and_the_page_is_told(self):
        out = self.layover()
        self.assertEqual(out["travellers_checked"], 0)
        self.assertIsNone(out["hubs"]["Mid"]["visa"])
        self.assertIn("Gate", out["hubs"])    # nobody has said they cannot enter
        self.assertTrue(any("passport" in n for n in out["notes"]))

    def test_a_stop_a_traveller_cannot_enter_is_skipped_and_named(self):
        out = self.layover(passports=["AA"])
        self.assertNotIn("Gate", out["hubs"])
        gate = next(s for s in out["skipped"] if s["hub"] == "Gate")
        self.assertEqual((gate["reason"], gate["text"]), ("visa", "Aland passport: visa needed for Gate"))
        self.assertEqual(out["hubs"]["Mid"]["visa"]["fee_eur"], 0.0)
        self.assertEqual([r["key"] for r in out["hubs"]["Mid"]["risks"]], ["missed_connection", "separate_tickets"])

    def test_the_entry_fee_is_the_average_of_the_group_and_comes_with_a_risk(self):
        out = self.layover(nights=1, passports=["AA", "Bland"])   # a code and a country name both work
        mid = out["hubs"]["Mid"]
        self.assertAlmostEqual(mid["visa"]["fee_eur"], 25 / 1.08 / 2)   # Azerbaijan e-Visa $25 for B, free for A
        self.assertFalse(mid["visa"]["fee_partial"])
        self.assertEqual([t["label"] for t in mid["visa"]["travellers"]], ["Visa free", "e-Visa"])
        entry = next(r for r in mid["risks"] if r["key"] == "hub_entry")
        self.assertEqual(entry["level"], "medium")
        self.assertIn("Bland passport: e-visa", entry["text"])
        # -70 flights, 36 for the night, 11.57 visa
        self.assertEqual(mid["extra_eur"], round(-70 + 36 + 25 / 1.08 / 2))
        self.assertNotIn("Gate", out["hubs"])    # B could enter Gate but A cannot, and a stop has to work for everyone
        self.assertEqual(out["travellers_checked"], 2)

    def test_a_fee_nobody_checked_is_not_guessed(self):
        self.conn.execute("UPDATE places SET country_code = 'EE' WHERE name = 'Mid'")
        self.conn.execute("DELETE FROM visa_rules WHERE passport = 'AA' AND destination = 'EE'")
        self.conn.execute("INSERT INTO visa_rules VALUES ('AA', 'EE', 'E', NULL, 'test', '2026-01-01')")
        mid = self.layover(passports=["AA"])["hubs"]["Mid"]
        self.assertTrue(mid["visa"]["fee_partial"])
        self.assertIsNone(mid["visa"]["travellers"][0]["fee_eur"])

    def test_dates_pick_the_fare_for_each_flight(self):
        self.conn.executemany(
            "INSERT INTO fares (origin_id, destination_id, travel_date, flight_eur, stay_nightly_eur, source, is_estimate, snapshot_at) "
            "VALUES (?, ?, ?, ?, 30, 'test', 0, ?)", [(1, 3, "2026-12-20", 140, NOW), (3, 2, "2026-12-22", 99, NOW)])
        out = self.layover(nights=2, depart="2026-12-20", flex=0)
        self.assertEqual(out["second_depart"], "2026-12-22")
        mid = out["hubs"]["Mid"]
        self.assertEqual((mid["inbound"]["flight"], mid["outbound"]["flight"], mid["flights_eur"]), (140, 99, 239))
        self.assertTrue(mid["inbound"]["on_dates"] and mid["outbound"]["on_dates"])
        self.assertEqual(self.layover()["second_depart"], None)

    def test_estimated_fares_are_marked(self):
        self.conn.execute("UPDATE fares SET is_estimate = 1 WHERE origin_id = 3 AND destination_id = 2")
        self.assertEqual(self.layover()["hubs"]["Mid"]["priced_on"], "estimate")

    def test_unknown_place_or_passport(self):
        with self.assertRaises(ValueError):
            optimizer.layover_options(self.conn, "Atlantis", "Goal")
        with self.assertRaises(ValueError):
            self.layover(passports=["Narnia"])


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "test.db")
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

    def get(self, **extra):
        params = [("origin", "Dubai"), ("destination", "Madrid")] + [(k, v) for k, vs in extra.items() for v in (vs if isinstance(vs, list) else [vs])]
        return self.client.get("/api/layover", params=params)

    def test_a_mixed_group_loses_the_stops_someone_cannot_enter(self):
        body = self.get(nights="1", passport=["Spain", "Algeria"]).json()
        self.assertEqual(body["travellers_checked"], 2)
        self.assertTrue(body["hubs"])
        self.assertTrue(all(h["ticket"] == "self_transfer" for h in body["hubs"].values()))
        visa_skips = [s for s in body["skipped"] if s["reason"] == "visa"]
        self.assertTrue(visa_skips and all("Algeria passport" in s["text"] for s in visa_skips))
        for name in (s["hub"] for s in visa_skips):
            self.assertNotIn(name, body["hubs"])

    def test_the_old_call_still_works(self):
        body = self.get().json()
        self.assertTrue(body["direct"]["flight"] > 0 and "Istanbul" in body["hubs"] and "Madrid" not in body["hubs"])
        self.assertEqual(body["nights"], 1)

    def test_bad_requests(self):
        self.assertEqual(self.get(passport="Narnia").status_code, 400)
        self.assertEqual(self.get(nights="9").status_code, 422)
        self.assertEqual(self.get(depart="soon").status_code, 422)


if __name__ == "__main__":
    unittest.main()
