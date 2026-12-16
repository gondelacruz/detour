"""Explore's trips: all written by the model, checked; nothing without it."""
import json
import unittest
from datetime import date

from server import ai_content, exploretrips
from server.tests.test_airports import seeded

TODAY = date(2026, 12, 16)


def answering(data):
    return lambda *a, **k: json.dumps(data)


class ExploreTrips(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_the_models_trips_are_checked(self):
        got = exploretrips.reply(self.conn, {"text": "safari in Africa"}, today=TODAY, call=answering({"say": "Here.", "trips": [
            {"title": "North Korea tour", "country": "North Korea", "stops": [{"name": "Pyongyang", "nights": 3}]},
            {"title": "Serengeti and Zanzibar", "country": "Tanzania", "themes": ["safari", "beach", "bogus"], "best": [6, 7, 13],
             "picture": "Serengeti National Park",
             "stops": [{"name": "Serengeti", "nights": 3, "lat": -2.33, "lon": 34.83}, {"name": "Nowhere", "nights": 0},
                       {"name": "Zanzibar", "nights": 4, "lat": 999, "lon": 0}]}]}))
        self.assertTrue(got["by_ai"])
        self.assertEqual([t["country"] for t in got["trips"]], ["Tanzania"])
        t = got["trips"][0]
        self.assertEqual(t["themes"], ["safari", "beach"])
        self.assertEqual(t["best"], [6, 7])
        self.assertEqual([s["name"] for s in t["stops"]], ["Serengeti", "Zanzibar"])
        self.assertEqual((t["stops"][0]["lat"], t["stops"][0]["lon"]), (-2.33, 34.83))
        self.assertEqual(t["days"], 7)
        self.assertEqual(t["plan"], [])
        self.assertGreater(t["day_each"], 0)
        self.assertEqual(t["picture"], "Serengeti National Park")

    def test_the_model_can_ask(self):
        got = exploretrips.reply(self.conn, {"text": "meet Ana"}, today=TODAY,
                                 call=answering({"ask": {"question": "Where does Ana live?", "choices": ["Berlin", "Paris"]}}))
        self.assertEqual(got["ask"]["question"], "Where does Ana live?")

    def test_no_model_no_trips(self):
        with self.assertRaises(exploretrips.NoTrips):
            exploretrips.reply(self.conn, {"text": "Thailand"}, today=TODAY, use_ai=False)

        def broken(*a, **k):
            raise ai_content.AiError("down")
        with self.assertRaises(exploretrips.NoTrips):
            exploretrips.reply(self.conn, {"text": "Thailand"}, today=TODAY, call=broken)
        with self.assertRaises(exploretrips.NoTrips):
            exploretrips.reply(self.conn, {"text": "Thailand"}, today=TODAY, call=answering({"trips": []}))

    def test_a_day_plan(self):
        plan = exploretrips.plan_for({"title": "Bangkok and the north", "country": "Thailand",
                                      "stops": [{"name": "Bangkok", "nights": 3}, {"name": "Chiang Mai", "nights": 4}]},
                                     call=answering({"plan": [{"days": "1–3", "place": "Bangkok", "text": "Temples."}, {"bad": 1}]}))
        self.assertEqual(plan, [{"days": "1–3", "place": "Bangkok", "text": "Temples."}])
        with self.assertRaises(ValueError):
            exploretrips.plan_for({"stops": []})

    def test_nothing_typed_is_an_error(self):
        with self.assertRaises(ValueError):
            exploretrips.reply(self.conn, {"text": " "}, today=TODAY, use_ai=False)


class Shelves(unittest.TestCase):
    def setUp(self):
        self.conn = seeded()

    def test_a_shelf_is_written_once_and_kept_for_a_week(self):
        calls = []

        def model(*a, **k):
            calls.append(1)
            return json.dumps({"say": "", "trips": [{"title": "Krabi beaches", "country": "Thailand", "themes": ["beach"], "best": [1],
                                                     "stops": [{"name": "Krabi", "nights": 5, "lat": 8.09, "lon": 98.91}]}]})
        self.assertIsNone(exploretrips.kept_shelf(self.conn, "beach", TODAY))
        trips = exploretrips.write_shelf(self.conn, "beach", TODAY, call=model)
        self.assertEqual(trips[0]["title"], "Krabi beaches")
        self.assertEqual(exploretrips.kept_shelf(self.conn, "beach", date(2026, 12, 20))[0]["title"], "Krabi beaches")
        self.assertIsNone(exploretrips.kept_shelf(self.conn, "beach", date(2026, 12, 24)))          # a week on: write again
        self.assertIsNotNone(exploretrips.kept_shelf(self.conn, "beach", date(2026, 12, 24), stale_ok=True))
        self.assertEqual(len(calls), 1)
        with self.assertRaises(ValueError):
            exploretrips.kept_shelf(self.conn, "nope", TODAY)
