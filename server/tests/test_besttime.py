import json
import unittest

from server import besttime

DAYS = [
    {"stop": "Madrid", "date": "2027-03-01", "weekday": "Mon", "items": [{"when": "Morning", "name": "Prado"}]},
    {"stop": "Granada", "date": "2027-03-02", "weekday": "Tue", "items": [{"when": "Morning", "name": "Albaicín walk"}]},
    {"stop": "Granada", "date": "2027-03-03", "weekday": "Wed", "items": []},
]


class BestTime(unittest.TestCase):
    def days(self):
        return json.loads(json.dumps(DAYS))

    def test_rules_pick_a_free_slot_in_the_right_city(self):
        got = besttime.choose(self.days(), {"name": "Alhambra", "kind": "sight", "stop": "Granada"}, use_ai=False)
        self.assertIn(got["day"], (2, 3))
        self.assertEqual(got["when"], "Morning" if got["day"] == 3 else "Afternoon")
        self.assertIn("Granada", got["why"])

    def test_a_restaurant_goes_to_dinner(self):
        got = besttime.choose(self.days(), {"name": "Casa Lucio", "kind": "restaurant", "stop": "Madrid"}, use_ai=False)
        self.assertEqual((got["day"], got["when"]), (1, "Dinner"))

    def test_the_ai_answer_is_checked(self):
        place = {"name": "Alhambra", "kind": "sight", "stop": "Granada"}
        got = besttime.choose(self.days(), place, use_ai=True, call=lambda m: json.dumps({"day": 3, "when": "afternoon", "why": "Golden light."}))
        self.assertEqual((got["day"], got["when"], got["why"], got["by"]), (3, "Afternoon", "Golden light.", "ai"))
        bad = besttime.choose(self.days(), place, use_ai=True, call=lambda m: json.dumps({"day": 9, "when": "Brunch"}))
        self.assertEqual(bad["by"], "rules")

    def test_needs_days(self):
        with self.assertRaisesRegex(ValueError, "no days"):
            besttime.choose([], {"name": "X"}, use_ai=False)


if __name__ == "__main__":
    unittest.main()
