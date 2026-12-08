"""Trip decks: the content for every city, the day planner, and the deck built on the real seeded data."""
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import costs, db, deck, optimizer, seed

ITEM = {"name": "", "area": "", "kind": "sight", "hours": 2, "note": "x"}


def item(name, area="Centre", kind="sight", hours=2, note="A place"):
    return {"name": name, "area": area, "kind": kind, "hours": hours, "note": note}


class ContentTests(unittest.TestCase):
    def test_every_destination_has_content(self):
        cities = [c["name"] for c in seed.load("cities.json")]
        self.assertEqual(len(cities), 32)
        content = deck.things()
        self.assertEqual([c for c in cities if c not in content], [])
        self.assertEqual([c for c in content if c not in cities], [])

    def test_content_is_well_formed(self):
        for city, c in deck.things().items():
            names = [i["name"] for i in c["items"]]
            self.assertTrue(7 <= len(names) <= 10, city)
            self.assertEqual(len(names), len(set(names)), city)
            self.assertTrue(1 <= len(c["stay"]) <= 3 and c["tip"], city)
            for i in c["items"]:
                self.assertIn(i["kind"], deck.KINDS, (city, i["name"]))
                self.assertTrue(1 <= i["hours"] <= 12, (city, i["name"]))
                if i["kind"] == "trip":
                    self.assertGreaterEqual(i["hours"], 4, (city, i["name"]))   # a day trip fills most of a day
                self.assertTrue(i["area"] and i["note"] and not i["note"].endswith(" "), (city, i["name"]))
            for s in c["stay"]:
                self.assertTrue(s["area"] and s["why"], city)

    def test_every_city_has_something_to_photograph_and_somewhere_to_eat(self):
        for city, c in deck.things().items():
            kinds = [i["kind"] for i in c["items"]]
            self.assertGreaterEqual(sum(k in deck.PHOTO_KINDS for k in kinds), 3, city)
            self.assertIn("food", kinds, city)


class DayTests(unittest.TestCase):
    WORLD = {"A": {"items": [
        item("Old gate", "Old town", "sight", 2), item("Museum", "Old town", "museum", 3), item("Park", "Hill", "walk", 2),
        item("View", "Hill", "view", 1), item("Market", "Old town", "market", 2), item("Soup", "Old town", "food", 1),
        item("Castle trip", "Outside", "trip", 6), item("Book ahead tower", "Hill", "sight", 1, "Book ahead, it sells out"),
    ], "stay": [], "tip": "t"}, "B": {"items": [item("Bridge", "River", "sight", 1), item("Dumplings", "River", "food", 1)],
                                     "stay": [], "tip": "t"}}

    def plan(self, stops, depart=None):
        with mock.patch.object(deck, "_things", self.WORLD):
            return deck.plan_days(stops, depart)

    def test_one_place_has_arrival_full_days_and_departure(self):
        days = self.plan([{"name": "A", "nights": 3}])
        self.assertEqual([d["n"] for d in days], [1, 2, 3, 4])
        self.assertEqual(days[0]["title"], "Arrive in A")
        self.assertEqual(days[-1]["title"], "Departure day")
        self.assertTrue(all(d["stop"] == "A" for d in days))

    def test_arrival_is_light_and_a_meal_closes_the_day(self):
        first = self.plan([{"name": "A", "nights": 3}])[0]
        self.assertTrue(all(s["hours"] <= 2 for s in first["slots"] if s["kind"] != "food"))
        self.assertEqual(first["slots"][-1]["kind"], "food")

    def test_a_day_never_holds_more_than_seven_hours_or_three_places(self):
        for d in self.plan([{"name": "A", "nights": 5}]):
            sights = [s for s in d["slots"] if s["kind"] not in ("food", "travel", "free")]
            self.assertLessEqual(len(sights), deck.MAX_PER_DAY)
            self.assertLessEqual(sum(s["hours"] for s in sights), deck.DAY_HOURS)

    def test_places_in_one_area_share_a_day(self):
        full = self.plan([{"name": "A", "nights": 4}])[1]
        areas = {s["area"] for s in full["slots"] if s["kind"] not in ("food",)}
        self.assertEqual(areas, {"Old town"})

    def test_the_meal_is_near_the_places_of_the_day(self):
        world = {"A": {"items": [item("Gate", "North", "sight", 2), item("Far food", "South", "food", 3),
                                 item("North food", "North", "food", 2)], "stay": [], "tip": "t"}}
        with mock.patch.object(deck, "_things", world):
            days = deck.plan_days([{"name": "A", "nights": 2}])
        self.assertEqual(days[0]["slots"][-1]["name"], "North food")
        with mock.patch.object(deck, "_things", {"A": {"items": [item("Gate", "North", "sight", 2), item("Far food", "South", "food", 3),
                                                                  item("Quick food", "East", "food", 1)], "stay": [], "tip": "t"}}):
            days = deck.plan_days([{"name": "A", "nights": 2}])
        self.assertEqual(days[0]["slots"][-1]["name"], "Quick food")   # nothing nearby: the quickest

    def test_nothing_is_used_twice(self):
        days = self.plan([{"name": "A", "nights": 6}])
        names = [s["name"] for d in days for s in d["slots"] if s["kind"] not in ("free", "relax", "travel")]
        self.assertEqual(len(names), len(set(names)))

    def test_the_day_trip_gets_a_whole_day_and_only_on_a_long_stay(self):
        long_stay = self.plan([{"name": "A", "nights": 4}])
        trip_days = [d for d in long_stay if any(s["kind"] == "trip" for s in d["slots"])]
        self.assertEqual(len(trip_days), 1)
        self.assertEqual(trip_days[0]["slots"][0]["when"], "All day")
        short = self.plan([{"name": "A", "nights": 2}])
        self.assertFalse(any(s["kind"] == "trip" for d in short for s in d["slots"]))

    def test_running_out_of_places_gives_slow_days_not_repeats_or_free_days(self):
        days = self.plan([{"name": "B", "nights": 5}])
        slow = [d for d in days if d["slots"][0]["kind"] == "relax"]
        self.assertTrue(slow)
        self.assertFalse(any("free day" in d["title"].lower() or d["slots"][0]["name"] == "Free day" for d in days))
        self.assertEqual(len({d["title"] for d in slow}), len(slow))   # each slow day is a different idea

    def test_too_long_a_stay_is_said_in_a_sentence(self):
        days = self.plan([{"name": "B", "nights": 9}])
        advice = deck.spare_advice(days, [{"name": "B", "nights": 9, "country": "China"}], {"B": {"items": [1]}})
        self.assertEqual(len(advice), 1)
        self.assertIn("not that much to do in B for 9 nights", advice[0])
        self.assertIn("another city in China", advice[0])
        self.assertEqual(deck.spare_advice(self.plan([{"name": "A", "nights": 2}]), [{"name": "A", "nights": 2}], {"A": {"items": [1]}}), [])

    def test_a_big_city_is_never_said_to_have_little_to_do(self):
        days = self.plan([{"name": "B", "nights": 8}])
        stops = [{"name": "Paris", "nights": 8, "country": "France"}]
        renamed = [dict(d, stop="Paris", slots=[dict(sl, area="Paris") for sl in d["slots"]]) for d in days]
        self.assertEqual(deck.spare_advice(renamed, stops, {"Paris": {"items": [1]}}), [])
        short = [dict(d, stop="B") for d in days]
        self.assertEqual(deck.spare_advice(short, [{"name": "B", "nights": 6}], {"B": {"items": [1]}}), [])

    def test_second_place_starts_with_a_travel_day(self):
        days = self.plan([{"name": "A", "nights": 2}, {"name": "B", "nights": 2}])
        self.assertEqual([d["stop"] for d in days], ["A", "A", "B", "B", "B"])
        self.assertEqual(days[2]["title"], "On to B")
        self.assertEqual(days[2]["slots"][0]["name"], "Travel from A to B")
        self.assertEqual(days[2]["slots"][0]["kind"], "travel")

    def test_a_stop_with_no_nights_has_no_days(self):
        days = self.plan([{"name": "A", "nights": 2}, {"name": "B", "nights": 0}, {"name": "A", "nights": 1}])
        self.assertEqual([d["stop"] for d in days], ["A", "A", "A", "A"])
        self.assertEqual(days[2]["slots"][0]["name"], "Travel from A to A")   # nothing in between has nights

    def test_dates_follow_the_start(self):
        days = self.plan([{"name": "A", "nights": 2}], date(2027, 3, 30))
        self.assertEqual([d["date"] for d in days], ["2027-03-30", "2027-03-31", "2027-04-01"])
        self.assertTrue(all(d["date"] is None for d in self.plan([{"name": "A", "nights": 2}])))

    def test_a_place_without_content_gets_slow_days(self):
        days = self.plan([{"name": "Nowhere", "nights": 3}])
        self.assertEqual(days[0]["slots"][0]["kind"], "walk")
        self.assertEqual(days[1]["slots"][0]["kind"], "relax")
        self.assertEqual(len(days), 4)

    def test_no_nights_at_all_is_a_day_trip(self):
        days = self.plan([{"name": "A", "nights": 0}])
        self.assertEqual(len(days), 1)
        self.assertEqual(days[0]["title"], "A day in A")


class RealDataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.path = Path(cls.tmp.name) / "test.db"
        cls.patch = mock.patch.object(db, "DB_PATH", cls.path)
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

    def conn(self):
        return db.connect()

    TRIP = {"stops": [{"name": "Berlin", "nights": 3}, {"name": "Prague", "nights": 2}],
            "travellers": [{"name": "Gon", "passports": ["ES"], "origin": "Dubai"},
                           {"name": "Omar", "passports": ["EG"], "origin": "Cairo"}],
            "depart": date(2027, 3, 30),
            "flight": {"eur": 300, "basis": "cached", "detail": "Average of everyone's flights"},
            "discounts": ["10% off Emirates"]}

    def build(self, **changes):
        conn = self.conn()
        try:
            return deck.build_deck(conn, {**self.TRIP, **changes})
        finally:
            conn.close()

    def test_slides_come_in_the_order_of_the_spec(self):
        built = self.build()
        self.assertEqual([s["kind"] for s in built["slides"]],
                         ["cover", "route", "visa", "cost", "days", "stay", "photos", "tips", "checklist"])
        self.assertEqual(len({s["id"] for s in built["slides"]}), 9)
        self.assertEqual((built["title"], built["nights"], built["people"]), ("Berlin → Prague", 5, 2))

    def test_the_cost_slide_is_the_trip_cost_the_app_shows(self):
        built = self.build()
        conn = self.conn()
        try:
            expected = optimizer.trip_cost(conn, [{"name": "Berlin", "nights": 3}, {"name": "Prague", "nights": 2}],
                                           self.TRIP["flight"], self.TRIP["travellers"])
        finally:
            conn.close()
        cost = next(s for s in built["slides"] if s["kind"] == "cost")
        self.assertEqual(cost["lines"], expected["lines"])
        self.assertEqual(cost["total_eur"], expected["total_eur"])
        cover = built["slides"][0]
        self.assertIn(f"€{expected['total_eur']:,}", cover["facts"][3]["value"])

    def test_an_incomplete_cost_says_so_on_the_cover(self):
        cover = self.build(flight=None)["slides"][0]
        self.assertIn("not everything is priced yet", cover["facts"][3]["value"])

    def test_visa_rows_match_the_visa_rules(self):
        visa = next(s for s in self.build()["slides"] if s["kind"] == "visa")
        gon, omar = visa["travellers"]
        self.assertEqual([r["group"] for r in gon["rows"]], ["free", "free"])
        self.assertEqual(gon["fee_eur"], 0)
        self.assertEqual({r["place"] for r in omar["rows"]}, {"Berlin", "Prague"})
        for row in omar["rows"]:
            self.assertEqual(row["step"], deck.VISA_STEP[row["status"]])
        self.assertEqual(omar["from"], "Cairo")
        self.assertIn("not legal advice", visa["disclaimer"].lower())

    def test_a_visa_needed_traveller_gets_a_checklist_step_and_a_fee(self):
        built = self.build(travellers=[{"name": "Omar", "passports": ["EG"], "origin": "Cairo"}])
        visa = next(s for s in built["slides"] if s["kind"] == "visa")
        omar = visa["travellers"][0]
        needs = [r for r in omar["rows"] if r["group"] in ("visa", "electronic")]
        checklist = next(s for s in built["slides"] if s["kind"] == "checklist")
        text = " ".join(i for g in checklist["groups"] for i in g["items"])
        if needs:
            self.assertIn("Omar:", text)
            self.assertGreater(omar["fee_eur"], 0)   # the Schengen fee is priced once
        else:
            self.skipTest("EG no longer needs a visa for Berlin in the seed")

    def test_a_traveller_without_a_passport_is_named_not_guessed(self):
        built = self.build(travellers=[{"name": "Gon", "passports": ["ES"], "origin": "Dubai"},
                                       {"name": "Sam", "passports": [], "origin": "Madrid"}])
        visa = next(s for s in built["slides"] if s["kind"] == "visa")
        self.assertEqual(visa["no_passport"], ["Sam"])
        self.assertEqual(len(visa["travellers"]), 1)
        self.assertEqual(built["people"], 2)

    def test_route_has_the_starts_and_the_stops_with_coordinates(self):
        route = self.build()["slides"][1]
        self.assertEqual([s["name"] for s in route["starts"]], ["Dubai", "Cairo"])
        self.assertEqual([s["name"] for s in route["stops"]], ["Berlin", "Prague"])
        for p in route["starts"] + route["stops"]:
            self.assertTrue(-90 <= p["lat"] <= 90 and -180 <= p["lon"] <= 180)

    def test_days_carry_dates_and_use_the_written_content(self):
        days = next(s for s in self.build()["slides"] if s["kind"] == "days")
        self.assertEqual(len(days["days"]), 6)
        self.assertEqual(days["days"][0]["date"], "2027-03-30")
        self.assertEqual(days["days"][3]["title"], "On to Prague")
        allowed = {i["name"] for city in ("Berlin", "Prague") for i in deck.things()[city]["items"]}
        for d in days["days"]:
            for s in d["slots"]:
                if s["kind"] not in ("travel", "free"):
                    self.assertIn(s["name"], allowed)
        self.assertIn("not a booked plan", days["note"])

    def test_stays_are_estimates_with_dates_and_no_hotel_names(self):
        stay = next(s for s in self.build()["slides"] if s["kind"] == "stay")
        berlin, prague = stay["places"]
        self.assertEqual((berlin["nights"], berlin["book"]["checkin"], berlin["book"]["checkout"]),
                         (3, "2027-03-30", "2027-04-02"))
        self.assertEqual((prague["book"]["checkin"], prague["book"]["checkout"]), ("2027-04-02", "2027-04-04"))
        self.assertEqual(berlin["book"]["adults"], 2)
        self.assertEqual(berlin["nightly_eur"], costs.daily_costs("DE")["stay"])
        self.assertTrue(all(p["basis"] == "estimate" and p["areas"] for p in stay["places"]))
        self.assertIn("no hotel data", stay["note"])

    def test_undated_trip_says_the_stay_dates_are_assumed(self):
        stay = next(s for s in self.build(depart=None)["slides"] if s["kind"] == "stay")
        self.assertTrue(stay["assumed_dates"])
        self.assertFalse(next(s for s in self.build()["slides"] if s["kind"] == "stay")["assumed_dates"])

    def test_photos_are_named_places_not_food(self):
        photos = next(s for s in self.build()["slides"] if s["kind"] == "photos")
        self.assertEqual(len(photos["items"]), 6)
        content = {i["name"]: i["kind"] for c in ("Berlin", "Prague") for i in deck.things()[c]["items"]}
        for p in photos["items"]:
            self.assertIn(content[p["name"]], deck.PHOTO_KINDS)
            self.assertTrue(p["query"].endswith(p["stop"]))

    def test_tips_name_the_biggest_cost_and_list_the_users_discounts(self):
        tips = next(s for s in self.build()["slides"] if s["kind"] == "tips")
        self.assertIn("biggest part", tips["tips"][0])
        self.assertTrue(any(t.startswith("Berlin:") for t in tips["tips"]))
        self.assertTrue(any(t.startswith("Prague:") for t in tips["tips"]))
        self.assertEqual(tips["discounts"], ["10% off Emirates"])

    def test_checklist_books_ahead_only_what_the_content_says(self):
        checklist = next(s for s in self.build()["slides"] if s["kind"] == "checklist")
        self.assertEqual([g["title"] for g in checklist["groups"]], ["Before you book", "Book", "Before you fly"])
        book = checklist["groups"][1]["items"]
        self.assertTrue(any(i.startswith("3 nights in Berlin") for i in book))
        ahead = [i for i in book if i.startswith("Book ahead:")]
        self.assertTrue(ahead)
        for line in ahead:
            name = line[len("Book ahead: "):line.rindex(" (")]
            note = next(i["note"] for c in ("Berlin", "Prague") for i in deck.things()[c]["items"] if i["name"] == name)
            self.assertTrue(deck.BOOK_AHEAD.search(note), line)
        self.assertNotIn("deadline", " ".join(book).lower().replace("deadlines depend", ""))

    def test_unknown_place_origin_or_passport_is_an_error(self):
        for changes in ({"stops": [{"name": "Atlantis", "nights": 2}]},
                        {"travellers": [{"name": "A", "passports": ["ES"], "origin": "Nowhere"}]},
                        {"travellers": [{"name": "A", "passports": ["ZZZ"], "origin": "Dubai"}]}):
            with self.assertRaises(ValueError):
                self.build(**changes)

    def test_works_with_no_travellers_at_all(self):
        built = self.build(travellers=[], people=3, flight=None)
        self.assertEqual(built["people"], 3)
        visa = next(s for s in built["slides"] if s["kind"] == "visa")
        self.assertEqual(visa["travellers"], [])

    def test_every_destination_builds(self):
        conn = self.conn()
        try:
            for city in deck.things():
                built = deck.build_deck(conn, {"stops": [{"name": city, "nights": 3}],
                                               "travellers": [{"name": "Gon", "passports": ["ES"], "origin": "Madrid"}]})
                days = next(s for s in built["slides"] if s["kind"] == "days")["days"]
                self.assertEqual(len(days), 4, city)
                self.assertFalse(any(s["kind"] == "free" for d in days for s in d["slots"]), city)
        finally:
            conn.close()

    # ---- the API

    def body(self):
        return {"stops": self.TRIP["stops"], "travellers": self.TRIP["travellers"], "depart": "2027-03-30",
                "flight": self.TRIP["flight"], "discounts": self.TRIP["discounts"]}

    def test_api_returns_the_deck(self):
        res = self.client.post("/api/trip-deck", json=self.body())
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.json()["slides"]), 9)
        self.assertEqual(res.json()["slides"][4]["days"][0]["date"], "2027-03-30")

    def test_api_rejects_bad_requests(self):
        bad = self.body()
        self.assertEqual(self.client.post("/api/trip-deck", json={**bad, "stops": [{"name": "Atlantis", "nights": 1}]}).status_code, 400)
        self.assertEqual(self.client.post("/api/trip-deck", json={**bad, "stops": []}).status_code, 422)
        self.assertEqual(self.client.post("/api/trip-deck", json={**bad, "depart": "soon"}).status_code, 422)
        self.assertEqual(self.client.post("/api/trip-deck", json={**bad, "discounts": ["x" * 121]}).status_code, 422)
        self.assertEqual(self.client.post("/api/trip-deck", json={**bad, "discounts": ["x"] * 21}).status_code, 422)
        self.assertEqual(self.client.post("/api/trip-deck", json={**bad, "stops": [{"name": "Berlin", "nights": 99}]}).status_code, 422)


if __name__ == "__main__":
    unittest.main()
