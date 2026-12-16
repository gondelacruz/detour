"""Explore's trips: the hand-written shelves and searches they answer; anything else written by the model, checked."""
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


class HandWritten(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_shelves_show_at_once(self):
        got = exploretrips.shelves(self.conn, TODAY)
        self.assertEqual(got["month"], 1)
        self.assertEqual(set(got["shelves"]), set(exploretrips.SHELVES))
        self.assertTrue(got["shelves"]["best"])
        self.assertTrue(all(1 in t["best"] for t in got["shelves"]["best"]))
        self.assertTrue(all("beach" in t["themes"] for t in got["shelves"]["beach"]))
        self.assertTrue(all(t["plan"] for t in got["shelves"]["city"]))

    def test_a_search_they_answer_needs_no_model(self):
        thai = exploretrips.from_catalogue(self.conn, {"text": "Thailand"})
        self.assertGreaterEqual(len(thai["trips"]), 3)
        self.assertEqual({t["country"] for t in thai["trips"]}, {"Thailand"})
        self.assertFalse(thai["by_ai"])
        beaches = exploretrips.from_catalogue(self.conn, {"text": "Beaches in February"})
        self.assertTrue(all("beach" in t["themes"] and 2 in t["best"] for t in beaches["trips"]))
        safari = exploretrips.from_catalogue(self.conn, {"text": "safari"}, enough=1)
        self.assertEqual({t["country"] for t in safari["trips"]} - {"Tanzania", "Kenya", "South Africa"}, set())

    def test_one_town_needs_several_ways_to_see_it(self):
        towns = {}
        for t in exploretrips.catalogue(self.conn):
            for s in t["stops"]:
                towns.setdefault(s["name"], set()).add(t["title"])
        lone = next(n for n, titles in towns.items() if len(titles) == 1)
        self.assertIsNone(exploretrips.from_catalogue(self.conn, {"text": lone}), lone)
        self.assertEqual(len(exploretrips.from_catalogue(self.conn, {"text": lone}, enough=1)["trips"]), 1)

    def test_anything_else_goes_to_the_model(self):
        for text in ("a warm place in March 5 hours away", "safari in Africa", "somewhere to meet Ana in July", "France",
                     "trips for us"):
            self.assertIsNone(exploretrips.from_catalogue(self.conn, {"text": text, "friends": [{"name": "Ana", "from": "Lima"}]}), text)


class MoreTrips(unittest.TestCase):
    """"More like these": trips already shown never come back, from the hand-written ones or the model."""
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_the_hand_written_ones_skip_what_was_seen(self):
        first = exploretrips.from_catalogue(self.conn, {"text": "Thailand"})["trips"]
        more = exploretrips.from_catalogue(self.conn, {"text": "Thailand", "exclude": [first[0]["title"]]})
        self.assertNotIn(first[0]["title"], [t["title"] for t in more["trips"]])
        everything = [t["title"] for t in exploretrips.catalogue(self.conn) if t["country"] == "Thailand"]
        self.assertIsNone(exploretrips.from_catalogue(self.conn, {"text": "Thailand", "exclude": everything}))

    def test_the_model_is_told_and_checked(self):
        said = {}

        def call(messages, **k):
            said["text"] = messages[0]["content"]
            return json.dumps({"ask": {"question": "Which?"}, "trips": [
                {"title": "Old one", "country": "Tanzania", "stops": [{"name": "Zanzibar", "nights": 4}]},
                {"title": "New one", "country": "Tanzania", "stops": [{"name": "Arusha", "nights": 3}]}]})
        got = exploretrips.reply(self.conn, {"text": "safari", "exclude": ["Old one"]}, today=TODAY, call=call)
        self.assertIn("Old one", said["text"])
        self.assertEqual([t["title"] for t in got["trips"]], ["New one"])


class SearchEndpoint(unittest.TestCase):
    """The search bar: the model writes the trips whenever it can; the hand-written ones are there when it cannot."""

    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def search(self, configured, reply):
        from unittest import mock
        from fastapi import HTTPException
        from server import app as a
        a._explore_trip_hits.clear()
        with mock.patch.object(ai_content, "configured", return_value=configured), \
                mock.patch.object(ai_content, "_used_today", return_value=0), mock.patch.object(ai_content, "_count"), \
                mock.patch.object(a, "_within_limit", return_value=True), \
                mock.patch.object(exploretrips, "reply", side_effect=reply) as called:
            try:
                return a.explore_trips(a.ExploreTripsRequest(text="Thailand"), None, self.conn), called
            except HTTPException as err:
                return err, called

    def test_the_model_answers_even_what_the_hand_written_trips_cover(self):
        got, called = self.search(True, lambda *a, **k: {"say": "", "trips": [{"title": "Fresh"}], "by_ai": True})
        self.assertEqual(got["trips"], [{"title": "Fresh"}])
        self.assertTrue(called.called)

    def test_the_hand_written_trips_when_the_model_fails_or_is_not_set_up(self):
        def fail(*a, **k):
            raise exploretrips.NoTrips("No.")
        for configured in (True, False):
            got, _ = self.search(configured, fail)
            self.assertFalse(got["by_ai"])
            self.assertTrue(got["trips"] and all(t["country"] == "Thailand" for t in got["trips"]))
