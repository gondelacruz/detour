"""The saved itinerary: its cleaning rules, a new one built from the trip deck's plan, the endpoint, and keeping it in an account."""
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import ai_content, auth, db, deck, itinerary, seed


def item(name, area="Centre", kind="sight", hours=2, note="A place"):
    return {"name": name, "area": area, "kind": kind, "hours": hours, "note": note}


def guide(source="ai"):
    return {"items": [item("Old Gate", "Old town"), item("City Museum", "Old town", "museum", 3), item("Hill Park", "Hill", "walk"),
                      item("Corner Market", "Old town", "food", 1), item("View Point", "Hill", "view", 1),
                      item("Lake Castle", "Lakeside", "trip", 6), item("Tile Museum", "East", "museum", 2),
                      item("Fish Street", "Port", "food", 1)],
            "stay": [{"area": "Old town", "why": "Walkable."}, {"area": "Hill", "why": "Quiet."}], "tip": "Buy a weekly pass.",
            "source": source, "model": "claude-haiku-5-5" if source == "ai" else None,
            "generated_at": "2026-11-25T10:00:00+00:00" if source == "ai" else None}


def doc(**changes):
    base = {"id": "trip-1", "title": "Lisbon", "depart": "2027-03-30", "people": 2, "stops": [{"name": "Lisbon", "nights": 3}],
            "days": [{"stop": "Lisbon", "title": "Arrive in Lisbon", "items": [
                {"when": "Afternoon", "kind": "sight", "name": "Old Gate", "area": "Old town", "hours": 2, "note": "x", "source": "guide", "ai": True}]}]}
    base.update(changes)
    return base


class Cleaning(unittest.TestCase):
    def test_an_item_loses_markup_and_control_characters_and_is_bounded(self):
        got = itinerary.clean_item({"name": "  <b>Tower</b>\n of  London ", "area": "A" * 200, "note": "x" * 999, "hours": 99})
        self.assertEqual(got["name"], "bTower/b of London")
        self.assertEqual(len(got["area"]), 60)
        self.assertEqual(len(got["note"]), 240)
        self.assertEqual(got["hours"], 12)
        self.assertNotIn("<", str(got))

    def test_an_item_needs_a_name_and_an_unknown_kind_or_part_of_day_gets_a_default(self):
        with self.assertRaises(ValueError):
            itinerary.clean_item({"name": "   "})
        with self.assertRaises(ValueError):
            itinerary.clean_item("a string")
        got = itinerary.clean_item({"name": "X", "kind": "casino", "when": "Midnight", "source": "robot"})
        self.assertEqual((got["kind"], got["when"], got["source"], got["ai"]), ("sight", "Afternoon", "manual", False))

    def test_coordinates_come_as_a_pair_inside_the_world_or_not_at_all(self):
        self.assertEqual(itinerary.clean_item({"name": "X", "lat": 38.7139, "lon": -9.1334})["lat"], 38.7139)
        for bad in ({"lat": 38.7}, {"lon": 9.1}, {"lat": 91, "lon": 0}, {"lat": 0, "lon": 181}, {"lat": "38", "lon": "9"},
                    {"lat": float("nan"), "lon": 0}, {"lat": True, "lon": 0}):
            got = itinerary.clean_item({"name": "X", **bad})
            self.assertNotIn("lat", got, bad)
            self.assertNotIn("lon", got, bad)

    def test_an_exact_time_sets_the_part_of_the_day_and_bad_ones_are_dropped(self):
        got = itinerary.clean_item({"name": "Lunch", "when": "Evening", "time": "11:45"})
        self.assertEqual((got["time"], got["when"]), ("11:45", "Morning"))
        self.assertEqual(itinerary.clean_item({"name": "Lunch", "time": "13:00"})["when"], "Afternoon")
        self.assertEqual(itinerary.clean_item({"name": "Dinner", "time": "19:30"})["when"], "Evening")
        for bad in ("25:00", "9:5", "noon", "12:60", 1145, None, "11:45 pm"):
            got = itinerary.clean_item({"name": "X", "when": "Afternoon", "time": bad})
            self.assertNotIn("time", got, bad)
            self.assertEqual(got["when"], "Afternoon")

    def test_a_meal_is_one_of_three_and_a_link_only_google_maps(self):
        for meal in ("breakfast", "lunch", "dinner"):
            self.assertEqual(itinerary.clean_item({"name": "X", "meal": meal})["meal"], meal)
        for bad in ("brunch", "Lunch", "", None, 3):
            self.assertNotIn("meal", itinerary.clean_item({"name": "X", "meal": bad}), bad)
        for good in ("https://maps.app.goo.gl/abc123", "https://www.google.com/maps/place/X/@30.04,31.23,17z", "https://maps.google.com/?q=30.0,31.2",
                     "https://goo.gl/maps/abc"):
            self.assertEqual(itinerary.clean_item({"name": "X", "url": good})["url"], good, good)
        for bad in ("http://maps.app.goo.gl/abc", "https://evil.example/maps/", "javascript:alert(1)", "https://maps.app.goo.gl/<b>",
                    "https://www.google.com/search?q=x", "https://maps.app.goo.gl/" + "a" * 300, "maps.app.goo.gl/abc", 5):
            self.assertNotIn("url", itinerary.clean_item({"name": "X", "url": bad}), bad)

    def test_a_chosen_hotel_keeps_a_picture_only_from_googles_image_servers(self):
        def photo(url):
            raw = doc(hotels=[{"stop": "Lisbon", "name": "Hotel Sol", "photo": url}])
            return itinerary.clean_document(raw)["hotels"][0].get("photo")
        self.assertEqual(photo("https://lh3.googleusercontent.com/abc=s287-w287-h192"), "https://lh3.googleusercontent.com/abc=s287-w287-h192")
        self.assertEqual(photo("https://encrypted-tbn0.gstatic.com/images?q=tbn:x"), "https://encrypted-tbn0.gstatic.com/images?q=tbn:x")
        for bad in ("http://lh3.googleusercontent.com/a", "https://evil.example/a.jpg", "https://googleusercontent.com.evil.example/a", "javascript:alert(1)",
                    "https://lh3.googleusercontent.com/" + "a" * 500, "", 5, None):
            self.assertIsNone(photo(bad), bad)

    def test_item_ids_are_kept_when_good_and_made_when_not(self):
        self.assertEqual(itinerary.clean_item({"name": "X", "id": "i_abc123"})["id"], "i_abc123")
        for bad in ("a b", "x", "../../etc", "é" * 6, 5, None):
            got = itinerary.clean_item({"name": "X", "id": bad})["id"]
            self.assertRegex(got, r"^i_[0-9a-f]{8}$")

    def test_a_document_keeps_what_it_should_and_drops_the_rest(self):
        raw = doc(evil="<script>", rev=3, note="n" * 2000, guide={"ai": ["Lisbon"], "model": "claude-haiku-5-5", "generated_at": "2026-11-25T10:00:00"},
                  pool={"Lisbon": [item("Gate")]}, stay=[{"stop": "Lisbon", "area": "Alfama", "why": "Old"}],
                  tips=[{"stop": "Lisbon", "text": "Walk", "ai": True}])
        got = itinerary.clean_document(raw)
        self.assertNotIn("evil", got)
        self.assertEqual((got["v"], got["rev"], got["people"], got["depart"]), (1, 3, 2, "2027-03-30"))
        self.assertEqual(len(got["note"]), 700)
        self.assertEqual(got["guide"], {"ai": ["Lisbon"], "curated": [], "none": [], "model": "claude-haiku-5-5", "generated_at": "2026-11-25"})
        self.assertEqual(got["pool"], {"Lisbon": [item("Gate")]})
        self.assertEqual(got["stay"][0]["area"], "Alfama")
        self.assertEqual(got["tips"], [{"stop": "Lisbon", "text": "Walk", "ai": True}])

    def test_a_document_needs_an_id_a_place_and_matches_its_key(self):
        with self.assertRaises(ValueError):
            itinerary.clean_document(doc(id=""))
        with self.assertRaises(ValueError):
            itinerary.clean_document(doc(id="has space"))
        with self.assertRaises(ValueError):
            itinerary.clean_document(doc(stops=[]))
        with self.assertRaises(ValueError):
            itinerary.clean_document(doc(stops=[{"name": "  ", "nights": 2}]))
        with self.assertRaises(ValueError):
            itinerary.clean_document(doc(), key="another-id")
        self.assertEqual(itinerary.clean_document(doc(), key="trip-1")["id"], "trip-1")

    def test_a_bad_date_people_or_nights_get_safe_values(self):
        got = itinerary.clean_document(doc(depart="soon", people=999, stops=[{"name": "Lisbon", "nights": -4}]))
        self.assertEqual((got["depart"], got["people"], got["stops"][0]["nights"]), (None, 30, 0))
        self.assertEqual(itinerary.clean_document(doc(people="x"))["people"], 1)

    def test_size_limits(self):
        many_days = [{"stop": "Lisbon", "title": "d", "items": []} for _ in range(itinerary.MAX_DAYS + 1)]
        with self.assertRaises(ValueError):
            itinerary.clean_document(doc(days=many_days))
        crowded = [{"stop": "Lisbon", "title": "d", "items": [{"name": f"P{i}"} for i in range(itinerary.MAX_ITEMS_PER_DAY + 1)]}]
        with self.assertRaises(ValueError):
            itinerary.clean_document(doc(days=crowded))
        got = itinerary.clean_document(doc(stops=[{"name": f"C{i}", "nights": 1} for i in range(20)],
                                           pool={f"C{i}": [item(f"P{j}") for j in range(40)] for i in range(20)}))
        self.assertEqual(len(got["stops"]), itinerary.MAX_STOPS)
        self.assertEqual(len(got["pool"]), itinerary.MAX_STOPS)
        self.assertTrue(all(len(v) == itinerary.MAX_POOL_PER_STOP for v in got["pool"].values()))

    def test_ids_are_unique_across_the_document(self):
        days = [{"id": "d_same1", "stop": "L", "title": "a", "items": [{"name": "A", "id": "i_dupe1"}, {"name": "B", "id": "i_dupe1"}]},
                {"id": "d_same1", "stop": "L", "title": "b", "items": [{"name": "C", "id": "i_dupe1"}]}]
        got = itinerary.clean_document(doc(days=days))
        item_ids = [i["id"] for d in got["days"] for i in d["items"]]
        self.assertEqual(len(set(item_ids)), 3)
        self.assertEqual(item_ids[0], "i_dupe1")
        self.assertEqual(len({d["id"] for d in got["days"]}), 2)

    def test_the_store_is_a_bounded_object_of_documents(self):
        self.assertEqual(itinerary.clean_store(None), {})
        self.assertEqual(list(itinerary.clean_store({"trip-1": doc()})), ["trip-1"])
        with self.assertRaises(ValueError):
            itinerary.clean_store([doc()])
        with self.assertRaises(ValueError) as caught:
            itinerary.clean_store({"trip-1": doc(), "trip-2": doc(id="trip-9")})
        self.assertIn("trip-2", str(caught.exception))
        with self.assertRaises(ValueError):
            itinerary.clean_store({f"t{i}": doc(id=f"t{i}") for i in range(itinerary.MAX_DOCS + 1)})


class FlightsAndHotels(unittest.TestCase):
    def test_a_flight_code_is_tidied_to_the_airline_and_the_number(self):
        for typed in ("ek924", "EK 924", " ek-0924 ", "EK0924"):
            got = itinerary.clean_flight({"code": typed, "date": "2027-03-30"})
            self.assertEqual(got["code"], "EK 924", typed)
        self.assertEqual(itinerary.clean_flight({"code": "u2 1234a", "date": "2027-03-30"})["code"], "U2 1234A")
        self.assertEqual(itinerary.clean_flight({"code": "6E 204", "date": "2027-03-30"})["code"], "6E 204")

    def test_a_bad_flight_code_or_date_is_refused(self):
        for code in ("", "E", "EKK924", "EK", "EK 99999", "EK 0", "<b>", "924 EK", None, 924):
            with self.assertRaises(ValueError, msg=str(code)):
                itinerary.clean_flight({"code": code, "date": "2027-03-30"})
        for day in (None, "", "soon", "2027-13-40", 20270330):
            with self.assertRaises(ValueError, msg=str(day)):
                itinerary.clean_flight({"code": "EK 924", "date": day})
        with self.assertRaises(ValueError):
            itinerary.clean_flight("EK 924")

    def test_airports_and_times_are_kept_only_when_they_look_right(self):
        got = itinerary.clean_flight({"code": "EK 924", "date": "2027-03-30", "from": "dxb", "to": "CAI", "dep": "08:05", "arr": "10:20", "arr_days": 1, "note": "<i>Window</i>"})
        self.assertEqual((got["from"], got["to"], got["dep"], got["arr"], got["arr_days"], got["note"]), ("DXB", "CAI", "08:05", "10:20", 1, "iWindow/i"))
        bad = itinerary.clean_flight({"code": "EK 924", "date": "2027-03-30", "from": "Dubai", "to": "C4", "dep": "25:00", "arr": "9:5", "arr_days": 9})
        self.assertEqual((bad["from"], bad["to"], bad["dep"], bad["arr"], bad["arr_days"]), ("", "", "", "", 2))

    def test_flights_are_kept_in_the_document_in_date_order_with_their_own_ids(self):
        got = itinerary.clean_document(doc(flights=[{"code": "ek 925", "date": "2027-04-02", "dep": "22:10"}, {"code": "ek 924", "date": "2027-03-30", "id": "f_same1"},
                                                    {"code": "ek 926", "date": "2027-04-02", "dep": "07:00", "id": "f_same1"}]))
        self.assertEqual([f["code"] for f in got["flights"]], ["EK 924", "EK 926", "EK 925"])
        self.assertEqual(len({f["id"] for f in got["flights"]}), 3)

    def test_one_bad_flight_refuses_the_document_and_says_which(self):
        with self.assertRaises(ValueError) as caught:
            itinerary.clean_document(doc(flights=[{"code": "EK 924", "date": "2027-03-30"}, {"code": "nonsense", "date": "2027-03-30"}]))
        self.assertIn("Transport 2", str(caught.exception))
        with self.assertRaises(ValueError):
            itinerary.clean_document(doc(flights=[{"code": f"EK {n}", "date": "2027-03-30"} for n in range(1, itinerary.MAX_FLIGHTS + 2)]))
        self.assertEqual(itinerary.clean_document(doc())["flights"], [])

    def test_other_transport_is_typed_by_hand_with_no_codes_to_check(self):
        train = itinerary.clean_flight({"mode": "train", "code": " <b>ICE</b> 123 ", "from": "Cairo Ramses", "to": "Luxor", "date": "2027-04-01", "dep": "08:00", "arr": "17:40"})
        self.assertEqual((train["mode"], train["code"], train["from"], train["to"], train["dep"], train["arr"]), ("train", "bICE/b 123", "Cairo Ramses", "Luxor", "08:00", "17:40"))
        boat = itinerary.clean_flight({"mode": "boat", "from": "Piraeus", "to": "Naxos", "date": "2027-04-01"})
        self.assertEqual((boat["mode"], boat["code"], boat["from"]), ("boat", "", "Piraeus"))
        self.assertEqual(itinerary.clean_flight({"mode": "car", "code": "Rental", "date": "2027-04-01"})["code"], "Rental")
        self.assertEqual(len(itinerary.clean_flight({"mode": "bus", "code": "x" * 90, "date": "2027-04-01"})["code"]), 30)
        self.assertEqual(len(itinerary.clean_flight({"mode": "bus", "from": "y" * 90, "date": "2027-04-01"})["from"]), 40)

    def test_other_transport_needs_something_to_say_and_a_date_and_a_known_kind(self):
        with self.assertRaises(ValueError):
            itinerary.clean_flight({"mode": "train", "date": "2027-04-01"})
        with self.assertRaises(ValueError):
            itinerary.clean_flight({"mode": "train", "code": "ICE 1", "date": "soon"})
        # a kind we do not know is a plane, and then it has to be a real flight code
        with self.assertRaises(ValueError):
            itinerary.clean_flight({"mode": "rocket", "code": "Falcon", "date": "2027-04-01"})
        self.assertEqual(itinerary.clean_flight({"mode": ["train"], "code": "EK 924", "date": "2027-04-01"})["mode"], "plane")

    def test_an_older_flight_has_no_kind_and_is_a_plane(self):
        got = itinerary.clean_document(doc(flights=[{"code": "EK 924", "date": "2027-03-30"}, {"mode": "train", "code": "Nile Express", "date": "2027-04-01"}]))
        self.assertEqual([f["mode"] for f in got["flights"]], ["plane", "train"])

    def test_a_hotel_is_text_the_person_typed_one_per_place(self):
        got = itinerary.clean_document(doc(hotels=[{"stop": "Lisbon", "name": " <b>Hotel</b> Sol ", "address": "Rua 1", "note": "x" * 500},
                                                   {"stop": "Lisbon", "name": "Second hotel"}, {"stop": "Madrid", "name": ""}, {"stop": "", "name": "Nameless place"}, "no"]))
        self.assertEqual(len(got["hotels"]), 1)
        self.assertEqual((got["hotels"][0]["stop"], got["hotels"][0]["name"], len(got["hotels"][0]["note"])), ("Lisbon", "bHotel/b Sol", 160))
        self.assertEqual(itinerary.clean_document(doc())["hotels"], [])

    def test_a_place_keeps_its_position_as_a_pair_or_not_at_all(self):
        got = itinerary.clean_document(doc(stops=[{"name": "Lisbon", "nights": 3, "lat": 38.7139, "lon": -9.1334}, {"name": "Porto", "nights": 2, "lat": 41.1}]))
        self.assertEqual((got["stops"][0]["lat"], got["stops"][0]["lon"]), (38.7139, -9.1334))
        self.assertNotIn("lat", got["stops"][1])


class FromPlan(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = db.memory()
        seed.seed(cls.conn)

    def make(self, stops, guides, depart=None):
        plan = deck.build_itinerary(self.conn, {"stops": stops, "depart": depart}, guides=guides)
        return plan, itinerary.document_from_plan(plan, "trip-1", stops, None, 2, depart.isoformat() if depart else None)

    def test_it_holds_the_same_days_as_the_deck_and_the_pop_up(self):
        stops = [{"name": "Lisbon", "nights": 3}, {"name": "Madrid", "nights": 2}]
        plan, made = self.make(stops, {"Lisbon": guide(), "Madrid": guide("curated")}, date(2027, 3, 30))
        self.assertEqual([d["title"] for d in made["days"]], [d["title"] for d in plan["days"]])
        self.assertEqual([[(i["when"], i["name"]) for i in d["items"]] for d in made["days"]],
                         [[(s["when"], s["name"]) for s in d["slots"]] for d in plan["days"]])
        self.assertEqual(made["title"], "Lisbon → Madrid")
        self.assertEqual((made["depart"], made["people"], made["rev"]), ("2027-03-30", 2, 0))
        self.assertEqual(made["stops"], stops)

    def test_it_says_what_an_ai_model_wrote_and_what_it_did_not(self):
        _, made = self.make([{"name": "Lisbon", "nights": 3}, {"name": "Madrid", "nights": 2}], {"Lisbon": guide(), "Madrid": guide("curated")})
        by_stop = {}
        for d in made["days"]:
            for i in d["items"]:
                by_stop.setdefault(d["stop"], []).append(i)
        self.assertTrue(any(i["ai"] for i in by_stop["Lisbon"] if i["kind"] not in ("travel", "free")))
        self.assertFalse(any(i["ai"] for i in by_stop["Madrid"]))
        self.assertFalse(any(i["ai"] for d in made["days"] for i in d["items"] if i["kind"] == "travel"))
        self.assertTrue(all(i["source"] == "guide" for d in made["days"] for i in d["items"]))
        self.assertEqual(made["guide"]["ai"], ["Lisbon"])
        self.assertEqual([t["ai"] for t in made["tips"]], [True, False])
        self.assertIn("written by an AI model", made["note"])

    def test_it_keeps_the_guides_other_places_and_areas_to_stay(self):
        _, made = self.make([{"name": "Lisbon", "nights": 3}], {"Lisbon": guide()})
        self.assertEqual(len(made["pool"]["Lisbon"]), 8)
        self.assertEqual([s["area"] for s in made["stay"]], ["Old town", "Hill"])
        self.assertTrue(all(s["stop"] == "Lisbon" for s in made["stay"]))

    def test_a_city_without_a_guide_has_slow_days_and_nothing_in_its_pool(self):
        _, made = self.make([{"name": "Lisbon", "nights": 3}], {})
        self.assertEqual(made["pool"], {"Lisbon": []})
        self.assertEqual(made["stay"], [])
        self.assertTrue(any(i["kind"] == "relax" for d in made["days"] for i in d["items"]))
        self.assertIn("no guide", made["note"].lower())

    def test_every_id_in_a_new_document_is_unique(self):
        _, made = self.make([{"name": "Lisbon", "nights": 6}], {"Lisbon": guide()})
        ids = [i["id"] for d in made["days"] for i in d["items"]] + [d["id"] for d in made["days"]]
        self.assertEqual(len(ids), len(set(ids)))


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "doc.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        from server.app import app
        cls.app = app

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def setUp(self):
        auth._failures.clear()
        self.client = TestClient(self.app)

    def create(self, **body):
        body.setdefault("trip_id", "trip-1")
        body.setdefault("stops", [{"name": "Lisbon", "nights": 3}])
        with mock.patch.object(ai_content, "guides_for", lambda conn, stops, **kw: {"Lisbon": guide()}):
            return self.client.post("/api/itinerary/document", json=body)

    def test_it_creates_a_document_the_page_can_keep(self):
        res = self.create(depart="2027-03-30", people=3, title="My Lisbon trip")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual((data["id"], data["title"], data["people"], data["depart"]), ("trip-1", "My Lisbon trip", 3, "2027-03-30"))
        self.assertEqual(len(data["days"]), 4)
        self.assertEqual(data["flights"], [])
        self.assertAlmostEqual(data["stops"][0]["lat"], 38.7, delta=0.5)         # its own position, from Detour's places
        self.assertAlmostEqual(data["stops"][0]["lon"], -9.1, delta=0.5)
        self.assertEqual(data["days"][0]["items"][0]["source"], "guide")
        self.assertEqual(itinerary.clean_document(data), data)     # what it sends is already what would be kept

    def test_it_saves_nothing_by_itself(self):
        def rows():
            conn = db.connect()
            try:
                return conn.execute("SELECT COUNT(*) AS n FROM user_data").fetchone()["n"]
            finally:
                conn.close()
        before = rows()
        self.create()
        self.assertEqual(rows(), before)

    def test_bad_requests_are_refused(self):
        self.assertEqual(self.create(stops=[{"name": "Atlantis", "nights": 2}]).status_code, 400)
        self.assertEqual(self.create(trip_id="has space").status_code, 422)
        self.assertEqual(self.create(trip_id="").status_code, 422)
        self.assertEqual(self.create(stops=[]).status_code, 422)
        self.assertEqual(self.create(people=0).status_code, 422)
        self.assertEqual(self.create(depart="never").status_code, 422)

    def sign_in(self, email="ana@example.com"):
        res = self.client.post("/api/auth/register", json={"email": email, "password": "correct horse", "name": "Ana"})
        self.assertEqual(res.status_code, 201)

    def test_itineraries_are_kept_in_the_account_cleaned(self):
        self.sign_in()
        made = self.create().json()
        made["days"][0]["items"][0]["name"] = "<img src=x>Tower"
        res = self.client.put("/api/me/data/itineraries", json={"value": {"trip-1": made}})
        self.assertEqual(res.status_code, 200)
        back = self.client.get("/api/me/data").json()["itineraries"]["value"]["trip-1"]
        self.assertEqual(back["days"][0]["items"][0]["name"], "img src=xTower")
        self.assertEqual(back["title"], made["title"])

    def test_a_broken_itinerary_is_refused_and_the_old_copy_stays(self):
        self.sign_in("bo@example.com")
        made = self.create().json()
        self.assertEqual(self.client.put("/api/me/data/itineraries", json={"value": {"trip-1": made}}).status_code, 200)
        bad = self.client.put("/api/me/data/itineraries", json={"value": {"trip-1": {**made, "stops": []}}})
        self.assertEqual(bad.status_code, 400)
        self.assertIn("trip-1", bad.json()["detail"])
        self.assertEqual(self.client.put("/api/me/data/itineraries", json={"value": [made]}).status_code, 400)
        self.assertEqual(self.client.get("/api/me/data").json()["itineraries"]["value"]["trip-1"]["id"], "trip-1")

    def test_signed_out_visitors_cannot_keep_them_on_the_server(self):
        self.assertEqual(self.client.put("/api/me/data/itineraries", json={"value": {}}).status_code, 401)


if __name__ == "__main__":
    unittest.main()
