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
