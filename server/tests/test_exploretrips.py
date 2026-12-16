"""Explore's trips: the hand-written ones, matched without the model, and the model's checked."""
import json
import unittest
from datetime import date

from server import exploretrips
from server.tests.test_airports import seeded

TODAY = date(2026, 12, 16)


def find(conn, text, **extra):
    return exploretrips.reply(conn, {"text": text, **extra}, today=TODAY, use_ai=False)


class ExploreTrips(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_the_catalogue_is_ready_to_show(self):
        trips = exploretrips.catalogue(self.conn)
        self.assertGreaterEqual(len(trips), 30)
        self.assertEqual(len({t["id"] for t in trips}), len(trips))
        for t in trips:
            self.assertTrue(t["plan"] and t["summary"] and t["best"], t["id"])
            self.assertEqual(t["days"], sum(s["nights"] for s in t["stops"]))
            self.assertTrue(t["code"], t["id"])
            self.assertGreater(t["day_each"], 0)

    def test_a_country_gives_several_routes_there(self):
        got = find(self.conn, "Thailand")
        self.assertGreaterEqual(len(got["trips"]), 3)
        self.assertTrue(all(t["country"] == "Thailand" for t in got["trips"]))

    def test_a_kind_of_trip_and_a_month(self):
        got = find(self.conn, "skiing in February")
        self.assertIn("ski", got["trips"][0]["themes"])
        self.assertIn(2, got["trips"][0]["best"])

    def test_hours_away_keeps_it_close(self):
        got = find(self.conn, "a warm place in May 3 hours away", origins=["Madrid"])
        self.assertNotIn(got["trips"][0]["country"], ("Thailand", "Japan", "Mexico", "Peru", "Indonesia"))

    def test_meeting_a_friend_is_fair_to_both(self):
        got = find(self.conn, "somewhere to meet Ana in June", origins=["Madrid"], friends=[{"name": "Ana", "from": "Berlin"}])
        self.assertIn("fair", got["say"])
        self.assertNotIn(got["trips"][0]["country"], ("Thailand", "Japan", "Mexico", "Peru", "Indonesia", "Vietnam"))

    def test_the_models_trips_are_checked(self):
        answer = json.dumps({"say": "Here.", "trips": [
            {"title": "North Korea tour", "country": "North Korea", "stops": [{"name": "Pyongyang", "nights": 3}]},
            {"title": "Beaches", "country": "Thailand", "themes": ["beach", "bogus"], "best": [1, 13],
             "stops": [{"name": "Krabi", "nights": 4}, {"name": "Nowhere", "nights": 0}], "plan": [{"days": "1–4", "place": "Krabi", "text": "Swim."}]}]})
        got = exploretrips.reply(self.conn, {"text": "beach"}, today=TODAY, call=lambda *a, **k: answer)
        self.assertTrue(got["by_ai"])
        self.assertEqual([t["country"] for t in got["trips"]], ["Thailand"])
        t = got["trips"][0]
        self.assertEqual(t["themes"], ["beach"])
        self.assertEqual(t["best"], [1])
        self.assertEqual([s["name"] for s in t["stops"]], ["Krabi"])

    def test_the_model_can_ask_once(self):
        answer = json.dumps({"ask": {"question": "Where does Ana live?", "choices": ["Berlin", "Paris"]}})
        got = exploretrips.reply(self.conn, {"text": "meet Ana"}, today=TODAY, call=lambda *a, **k: answer)
        self.assertEqual(got["ask"]["question"], "Where does Ana live?")

    def test_nothing_typed_is_an_error(self):
        with self.assertRaises(ValueError):
            exploretrips.reply(self.conn, {"text": " "}, today=TODAY, use_ai=False)
