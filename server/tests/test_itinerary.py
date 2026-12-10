"""The itinerary pop-up's plan: the same guides and day planner as the trip deck, said to be AI-written where they are."""
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import ai_content, db, deck, itinerary, seed


def item(name, area="Centre", kind="sight", hours=2, note="A place"):
    return {"name": name, "area": area, "kind": kind, "hours": hours, "note": note}


def guide(source="ai", tip="Buy a weekly pass."):
    return {"items": [item("Old Gate", "Old town"), item("City Museum", "Old town", "museum", 3), item("Hill Park", "Hill", "walk"),
                      item("Corner Market", "Old town", "food", 1), item("View Point", "Hill", "view", 1),
                      item("Lake Castle", "Lakeside", "trip", 6), item("Tile Museum", "East", "museum", 2),
                      item("Fish Street", "Port", "food", 1)],
            "stay": [{"area": "Old town", "why": "Walkable."}], "tip": tip, "source": source,
            "model": "claude-haiku-5-5" if source == "ai" else None,
            "generated_at": "2026-11-25T10:00:00+00:00" if source == "ai" else None}


class Plan(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = db.memory()
        seed.seed(cls.conn)

    def build(self, stops, depart=None, guides=None):
        return deck.build_itinerary(self.conn, {"stops": stops, "depart": depart},
                                    guides={"Lisbon": guide(), "Madrid": guide("curated")} if guides is None else guides)

    def test_one_city_has_an_arrival_full_days_and_a_departure(self):
        plan = self.build([{"name": "Lisbon", "nights": 4}], depart=date(2026, 12, 20))
        days = plan["days"]
        self.assertEqual(len(days), 5)
        self.assertEqual(days[0]["title"], "Arrive in Lisbon")
        self.assertEqual(days[-1]["title"], "Departure day")
        self.assertEqual(days[0]["date"], "2026-12-20")
        self.assertEqual(days[-1]["date"], "2026-12-24")
        self.assertEqual(plan["nights"], 4)
        self.assertEqual(plan["title"], "Lisbon")

    def test_the_places_are_the_guides_and_nothing_else(self):
        plan = self.build([{"name": "Lisbon", "nights": 4}])
        known = {i["name"] for i in guide()["items"]}
        # a long stay gets a day out by train (server/ground.py): its fare is the ground model's estimate, said so on the day
        own = [d for d in plan["days"] if not d["title"].startswith("Day trip to ")]
        self.assertLess(len(own), len(plan["days"]))
        for day in own:
            for slot in day["slots"]:
                if slot["kind"] not in ("travel", "free"):
                    self.assertIn(slot["name"], known)
        text = str(own)
        self.assertNotIn("€", text)       # no prices, visa rules or fees here: those come from the cost and visa data
        self.assertNotIn("visa", text.lower().replace("visa free", ""))

    def test_two_cities_have_a_travel_day_between_them(self):
        plan = self.build([{"name": "Lisbon", "nights": 3}, {"name": "Madrid", "nights": 3}])
        titles = [d["title"] for d in plan["days"]]
        self.assertIn("On to Madrid", titles)
        self.assertEqual(plan["title"], "Lisbon → Madrid")
        self.assertEqual({d["stop"] for d in plan["days"]}, {"Lisbon", "Madrid"})

    def test_it_says_which_places_an_ai_model_wrote(self):
        plan = self.build([{"name": "Lisbon", "nights": 3}, {"name": "Madrid", "nights": 2}])
        self.assertEqual(plan["guide"]["ai"], ["Lisbon"])
        self.assertEqual(plan["guide"]["curated"], ["Madrid"])
        self.assertEqual(plan["guide"]["model"], "claude-haiku-5-5")
        self.assertIn("written by an AI model", plan["note"])
        self.assertIn("not a booked plan", plan["note"])
        self.assertIn("have not been checked by a person", plan["note"])
        self.assertEqual(plan["tips"]["Lisbon"], {"text": "Buy a weekly pass.", "ai": True})
        self.assertEqual(plan["tips"]["Madrid"], {"text": "Buy a weekly pass.", "ai": False})

    def test_a_city_with_no_guide_has_slow_days_and_says_so(self):
        plan = self.build([{"name": "Lisbon", "nights": 3}], guides={})
        self.assertIn("no guide", plan["note"].lower())
        self.assertEqual(plan["tips"], {})
        self.assertTrue(any(d["title"].startswith("A slow day") for d in plan["days"]))
        self.assertFalse(any("free day" in d["title"].lower() for d in plan["days"]))
        self.assertTrue(plan["advice"])

    def test_a_day_trip_is_one_day(self):
        plan = self.build([{"name": "Lisbon", "nights": 0}])
        self.assertEqual(len(plan["days"]), 1)

    def test_it_is_the_same_plan_as_the_deck(self):
        trip = {"stops": [{"name": "Lisbon", "nights": 3}, {"name": "Madrid", "nights": 2}], "travellers": [], "people": 1,
                "depart": date(2026, 12, 20), "flight": None, "discounts": []}
        guides = {"Lisbon": guide(), "Madrid": guide("curated")}
        built = deck.build_deck(self.conn, trip, guides=guides)
        slide = next(s for s in built["slides"] if s["kind"] == "days")
        plan = deck.build_itinerary(self.conn, {"stops": trip["stops"], "depart": trip["depart"]}, guides=guides)
        self.assertEqual(plan["days"], slide["days"])
        self.assertEqual(plan["note"], slide["note"])

    def test_an_unknown_place_is_refused(self):
        with self.assertRaises(ValueError):
            self.build([{"name": "Atlantis", "nights": 2}])


class Endpoint(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "test.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        from server import app as app_module
        cls.client = TestClient(app_module.app)

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def post(self, **body):
        body.setdefault("stops", [{"name": "Lisbon", "nights": 3}])
        with mock.patch.object(ai_content, "guides_for", lambda conn, stops, **kw: {"Lisbon": guide()}):
            return self.client.post("/api/itinerary", json=body)

    def test_it_answers_with_days_tips_and_where_they_came_from(self):
        res = self.post(depart="2026-12-20")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(len(data["days"]), 4)
        self.assertEqual(data["days"][0]["date"], "2026-12-20")
        self.assertEqual(data["guide"]["ai"], ["Lisbon"])
        self.assertIn("AI model", data["note"])
        self.assertEqual(data["tips"]["Lisbon"]["ai"], True)

    def test_it_asks_for_the_guides_of_the_places_in_the_trip(self):
        seen = []

        def fake(conn, stops, **kw):
            seen.append([s["name"] for s in stops])
            return {"Lisbon": guide()}
        with mock.patch.object(ai_content, "guides_for", fake):
            self.client.post("/api/itinerary", json={"stops": [{"name": "Lisbon", "nights": 2}, {"name": "Madrid", "nights": 2}]})
        self.assertEqual(seen, [["Lisbon", "Madrid"]])

    def test_bad_requests_are_refused(self):
        self.assertEqual(self.post(stops=[{"name": "Atlantis", "nights": 2}]).status_code, 400)
        self.assertEqual(self.post(stops=[]).status_code, 422)
        self.assertEqual(self.post(stops=[{"name": "Lisbon", "nights": 99}]).status_code, 422)
        self.assertEqual(self.post(stops=[{"name": "Lisbon", "nights": 1}] * 9).status_code, 422)
        self.assertEqual(self.post(depart="not a date").status_code, 422)


class StayKinds(unittest.TestCase):
    """Where someone sleeps need not be a hotel: an Airbnb with its link, a friend's place, their own home."""

    def test_a_stay_keeps_its_kind_and_a_safe_link(self):
        doc = {"id": "trip-1", "stops": [{"name": "Dubai", "nights": 3}], "days": [], "hotels": [
            {"stop": "Dubai", "name": "Airbnb in Jumeirah", "kind": "rental", "link": "https://www.airbnb.com/rooms/123"},
            {"stop": "Oman", "name": "Natalie's flat", "kind": "friend", "link": "javascript:alert(1)"},
            {"stop": "Muscat", "name": "Somewhere", "kind": "castle"}]}
        hotels = itinerary.clean_document(doc)["hotels"]
        self.assertEqual(hotels[0]["kind"], "rental")
        self.assertEqual(hotels[0]["link"], "https://www.airbnb.com/rooms/123")
        self.assertEqual(hotels[1]["kind"], "friend")
        self.assertNotIn("link", hotels[1])
        self.assertNotIn("kind", hotels[2])           # an unknown kind is a hotel


class TransportWho(unittest.TestCase):
    def test_who_is_kept_only_when_not_everyone(self):
        leg = itinerary.clean_flight({"code": "EK 924", "date": "2027-03-30", "who": ["Natalie", " Natalie ", "Hannah", 3, "<b>"]})
        self.assertEqual(leg["who"], ["Natalie", "Hannah", "b"])
        self.assertNotIn("who", itinerary.clean_flight({"code": "EK 924", "date": "2027-03-30", "who": []}))
