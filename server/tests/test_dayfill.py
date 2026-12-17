import json
import unittest

from server import dayfill


class Fill(unittest.TestCase):
    def test_one_item_a_slot_asked(self):
        seen = {}

        def call(messages, **kw):
            seen["content"] = messages[0]["content"]
            return json.dumps({"items": [
                {"slot": "Lunch", "name": "Time Out Market", "kind": "market", "area": "Cais do Sodré", "note": "Many stalls.", "hours": 1.2},
                {"slot": "Lunch", "name": "Another lunch", "kind": "food"},
                {"slot": "Night", "name": "Not asked", "kind": "food"},
                {"slot": "Dinner", "name": "Cervejaria Ramiro", "kind": "spaceship"},
            ]})
        got = dayfill.fill({"place": "Lisbon", "slots": ["Lunch", "Dinner"], "day": [{"slot": "Morning", "name": "Belém Tower"}], "avoid": ["Alfama"]}, call=call)
        self.assertEqual([x["slot"] for x in got], ["Lunch", "Dinner"])
        self.assertEqual(got[0]["hours"], 1.0)
        self.assertEqual(got[1]["kind"], "food")
        self.assertIn("Belém Tower", seen["content"])
        self.assertIn("Alfama", seen["content"])

    def test_nothing_usable(self):
        with self.assertRaises(dayfill.NoFill):
            dayfill.fill({"place": "Lisbon", "slots": ["Lunch"]}, call=lambda m, **k: "no json here")

    def test_slots_needed(self):
        with self.assertRaises(ValueError):
            dayfill.fill({"place": "Lisbon", "slots": []}, call=lambda m, **k: "{}")


class FlightNumbers(unittest.TestCase):
    def test_same_flight(self):
        from server import app as a
        self.assertTrue(a._same_flight("tp 1023", "TP1023"))
        self.assertTrue(a._same_flight("TP01023", "TP 1023"))
        self.assertFalse(a._same_flight("TP 1024", "TP 1023"))


class Lookup(unittest.TestCase):
    def test_finds_the_option_with_the_numbers(self):
        from unittest import mock
        from server import app as a, live
        from server.tests.test_exploretrips import seeded
        conn = seeded()
        seg = lambda n, f, t: {"number": n, "from": f, "to": t, "airline": "TAP", "logo": "", "depart": 600, "arrive": 700, "length": 100, "layover": 0}  # noqa: E731
        options = [{"minutes": 100, "segments": [seg("IB 1", "MAD", "IST")], "details": []},
                   {"minutes": 400, "segments": [seg("TP 1023", "MAD", "LIS"), seg("TP 1758", "LIS", "IST")], "details": []}]
        with mock.patch.object(live, "configured", return_value=True), mock.patch.object(a, "_live_allowed", return_value=True), \
                mock.patch.object(live, "search", return_value={"options": options}):
            got = a.flight_lookup(None, "Madrid", "Istanbul", "2030-04-01", "tp1023, TP 1758", conn)
            self.assertTrue(got["found"])
            self.assertEqual([s["number"] for s in got["segments"]], ["TP 1023", "TP 1758"])
            self.assertFalse(a.flight_lookup(None, "Madrid", "Istanbul", "2030-04-01", "XX 9", conn)["found"])
