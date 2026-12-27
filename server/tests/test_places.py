import os
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import app as app_module, db, live, places, seed

CAIRO = (30.0444, 31.2357)
NOW = datetime(2026, 11, 27, 12, 0, tzinfo=timezone.utc)

# Shaped like SerpApi's Google Maps documentation: local_results with gps_coordinates, rating, reviews, price, type, address
MAPS = {"local_results": [
    {"position": 1, "title": "Abou El Sid", "place_id": "ChIJabcdefghij12345", "data_id": "0x1:0x2", "rating": 4.6, "reviews": 3210,
     "price": "$$", "type": "Egyptian restaurant", "address": "157 26th of July Corridor, Zamalek", "description": "Cosy Egyptian classics.",
     "gps_coordinates": {"latitude": 30.0626, "longitude": 31.2197}},
    {"position": 2, "title": "Zooba <script>alert(1)</script>", "rating": 4.4, "reviews": 880, "types": ["Street food", "Fast food"],
     "address": "Zamalek", "gps_coordinates": {"latitude": 30.0600, "longitude": 31.2200}, "place_id": "bad id&x=1"},
    {"position": 3, "title": "Closed for good", "permanently_closed": True, "gps_coordinates": {"latitude": 30.05, "longitude": 31.23}},
    {"position": 4, "title": "Alexandria seafood", "rating": 4.8, "address": "Alexandria", "gps_coordinates": {"latitude": 31.2, "longitude": 29.9}},
    {"position": 5, "title": "Abou El Sid", "address": "157 26th of July Corridor, Zamalek", "gps_coordinates": {"latitude": 30.0626, "longitude": 31.2197}},
    {"position": 6, "address": "No name"},
    {"position": 7, "title": "Koshary Abou Tarek", "rating": 7.0, "reviews": -3, "price": "€", "address": "40 Champollion St"},
]}

HOTELS = {"search_metadata": {"google_hotels_url": "https://www.google.com/travel/search?q=hotels"},
          "properties": [
              {"type": "hotel", "name": "Nile View Inn", "property_token": "tok1", "gps_coordinates": {"latitude": 30.05, "longitude": 31.23},
               "overall_rating": 4.4, "reviews": 1500, "hotel_class": "4-star hotel", "extracted_hotel_class": 4,
               "rate_per_night": {"lowest": "€85", "extracted_lowest": 85}, "total_rate": {"lowest": "€255", "extracted_lowest": 255}},
              {"type": "vacation rental", "name": "Downtown flat", "gps_coordinates": {"latitude": 30.04, "longitude": 31.24},
               "rate_per_night": {"lowest": "$1,200"}, "overall_rating": 9, "extracted_hotel_class": 9},
              {"name": "Faraway resort", "gps_coordinates": {"latitude": 27.18, "longitude": 33.8}, "rate_per_night": {"extracted_lowest": 50}},
              {"name": "Nile View Inn"},
          ]}


class Fake:
    """A stand-in for SerpApi that remembers what it was asked."""

    def __init__(self, answer):
        self.answer, self.calls = answer, []

    def __call__(self, params):
        self.calls.append(params)
        return self.answer


class Base(unittest.TestCase):
    def setUp(self):
        self.conn = db.memory()
        db.create_schema(self.conn)
        patch = mock.patch.dict(os.environ, {"SERPAPI_MONTHLY_LIMIT": "240", "DETOUR_PLACES_MONTHLY_LIMIT": "100", "SERPAPI_KEY": ""})
        patch.start()
        self.addCleanup(patch.stop)

    def usage(self):
        return (self.conn.execute("SELECT COALESCE(SUM(searches), 0) AS n FROM place_usage").fetchone()["n"],
                self.conn.execute("SELECT COALESCE(SUM(searches), 0) AS n FROM live_usage").fetchone()["n"])


class Restaurants(Base):
    def find(self, fake, query="", now=NOW, **kw):
        return places.restaurants(self.conn, "Cairo, Egypt", CAIRO, query, now=now, fetcher=fake, **kw)

    def test_what_is_read(self):
        got = self.find(Fake(MAPS))
        names = [r["name"] for r in got["results"]]
        self.assertEqual(names, ["Abou El Sid", "Zooba scriptalert(1)/script", "Koshary Abou Tarek"])   # closed, far, duplicate and nameless are left out
        first = got["results"][0]
        self.assertEqual((first["rating"], first["reviews"], first["price"], first["category"]), (4.6, 3210, "$$", "Egyptian restaurant"))
        self.assertEqual((first["lat"], first["lon"]), (30.0626, 31.2197))
        self.assertIn("query_place_id=ChIJabcdefghij12345", first["maps_url"])
        self.assertEqual(got["results"][1]["category"], "Street food")
        self.assertNotIn("<", got["results"][1]["name"] + got["results"][1]["maps_url"])
        self.assertNotIn("query_place_id", got["results"][1]["maps_url"])            # an odd place id is not put in a link
        last = got["results"][2]
        self.assertEqual((last["rating"], last["reviews"], last["lat"]), (None, None, None))   # a rating of 7 or -3 reviews is nonsense
        self.assertEqual((got["source"], got["cached"], got["city"]), ("Google, through SerpApi", False, "Cairo, Egypt"))
        self.assertEqual(got["fetched_at"], "2026-11-27T12:00:00+00:00")

    def test_a_single_place_answer(self):
        got = self.find(Fake({"place_results": {"title": "Only One", "gps_coordinates": {"latitude": 30.05, "longitude": 31.23}}}))
        self.assertEqual([r["name"] for r in got["results"]], ["Only One"])

    def test_what_is_asked(self):
        fake = Fake(MAPS)
        self.find(fake)
        self.find(fake, "rooftop overlooking the Nile")
        self.find(fake, "cheap pizza")
        asked = [c["q"] for c in fake.calls]
        self.assertEqual(asked, ["restaurants", "rooftop overlooking the Nile restaurant", "cheap pizza"])
        self.assertEqual((fake.calls[0]["engine"], fake.calls[0]["type"], fake.calls[0]["ll"]), ("google_maps", "search", "@30.04440,31.23570,14z"))

    def test_the_same_search_is_paid_for_once(self):
        fake = Fake(MAPS)
        first = self.find(fake)
        second = self.find(fake, allow=lambda: self.fail("a kept answer must not ask for permission"))
        self.assertEqual((first["cached"], second["cached"]), (False, True))
        self.assertEqual(len(fake.calls), 1)
        self.assertEqual(self.usage(), (1, 1))                    # counted for places and in the pool flights share
        self.assertEqual(second["results"], first["results"])
        self.assertEqual(second["fetched_at"], first["fetched_at"])    # the page shows the day it was really looked up

    def test_an_answer_is_kept_three_weeks(self):
        fake = Fake(MAPS)
        self.find(fake)
        self.find(fake, now=NOW + timedelta(days=20))
        self.assertEqual(len(fake.calls), 1)
        self.find(fake, now=NOW + timedelta(days=22))
        self.assertEqual(len(fake.calls), 2)

    def test_budget_for_places_and_for_everything(self):
        os.environ["DETOUR_PLACES_MONTHLY_LIMIT"] = "2"
        fake = Fake(MAPS)
        self.find(fake, "one")
        self.find(fake, "two")
        with self.assertRaises(live.OverBudget):
            self.find(fake, "three")
        self.assertEqual(self.find(fake, "one")["cached"], True)  # what is kept is still free
        self.assertEqual(self.usage(), (2, 2))
        os.environ["DETOUR_PLACES_MONTHLY_LIMIT"] = "100"
        os.environ["SERPAPI_MONTHLY_LIMIT"] = "2"                 # flights used up the rest of the pool
        with self.assertRaises(live.OverBudget):
            self.find(fake, "four")
        self.assertEqual(places.budget(self.conn), {"used": 2, "limit": 100, "left": 0})

    def test_flights_keep_their_share(self):
        os.environ["SERPAPI_MONTHLY_LIMIT"] = "10"
        for _ in range(8):
            live.record_search(self.conn)                         # eight flight searches this month
        self.assertEqual(places.budget(self.conn)["left"], 2)

    def test_not_set_up(self):
        with self.assertRaises(live.NotConfigured):
            places.restaurants(self.conn, "Cairo", CAIRO, "", now=NOW)

    def test_a_visitor_over_the_limit_is_refused_before_anything_is_paid(self):
        fake = Fake(MAPS)
        with self.assertRaises(places.Refused):
            self.find(fake, allow=lambda: False)
        self.assertEqual((len(fake.calls), self.usage()), (0, (0, 0)))

    def test_an_error_from_serpapi_is_not_kept_or_counted(self):
        fake = Fake({"error": "Invalid API key. Your API key should be here: https://serpapi.com/manage-api-key"})
        with self.assertRaises(live.Upstream) as caught:
            self.find(fake)
        self.assertIn("Invalid API key", caught.exception.message)
        self.assertEqual(self.usage(), (0, 0))
        self.assertEqual(self.conn.execute("SELECT COUNT(*) AS n FROM place_cache").fetchone()["n"], 0)

    def test_no_results_is_an_answer(self):
        fake = Fake({"error": "Google Maps hasn't returned any results for this query."})
        got = self.find(fake, "nothing like this")
        self.assertEqual(got["results"], [])
        self.assertEqual(self.find(fake, "nothing like this")["cached"], True)


class Hotels(Base):
    start = date(2026, 12, 10)
    end = date(2026, 12, 13)

    def find(self, fake, **kw):
        args = {"check_in": self.start, "check_out": self.end, "adults": 2, "query": "", "currency": "EUR", **kw}
        return places.hotels(self.conn, "Cairo, Egypt", CAIRO, args["check_in"], args["check_out"], args["adults"],
                             args["query"], args["currency"], now=NOW, fetcher=fake)

    def test_what_is_read(self):
        got = self.find(Fake(HOTELS))
        self.assertEqual([h["name"] for h in got["results"]], ["Nile View Inn", "Downtown flat"])     # the far one and the repeat are left out
        inn, flat = got["results"]
        self.assertEqual((inn["per_night"], inn["total"], inn["stars"], inn["rating"], inn["reviews"], inn["currency"]), (85, 255, 4, 4.4, 1500, "EUR"))
        self.assertEqual((flat["per_night"], flat["total"], flat["stars"], flat["rating"]), (1200, None, None, None))   # "$1,200" is read, 9 stars and a 9 rating are not
        self.assertTrue(inn["maps_url"].startswith("https://www.google.com/maps/search/?api=1&query="))
        self.assertEqual(got["google_url"], "https://www.google.com/travel/search?q=hotels")
        self.assertEqual((got["check_in"], got["check_out"], got["adults"]), ("2026-12-10", "2026-12-13", 2))

    def test_pictures_reviews_and_the_rest_come_only_in_a_safe_shape(self):
        rich = {"properties": [{
            "name": "Nile View Inn", "gps_coordinates": {"latitude": 30.05, "longitude": 31.23}, "location_rating": 4.26, "link": "https://nileview.example/",
            "images": [{"thumbnail": "https://lh3.googleusercontent.com/a=s287-w287-h192"}, {"thumbnail": "https://evil.example/x.jpg"},
                       {"thumbnail": "http://lh3.googleusercontent.com/insecure"}, {"thumbnail": "https://lh3.googleusercontent.com/a=s287-w287-h192"},
                       {"thumbnail": "https://encrypted-tbn0.gstatic.com/b"}, {"original_image": "https://lh3.googleusercontent.com/big"}, "nope",
                       {"thumbnail": "https://lh4.googleusercontent.com/c"}, {"thumbnail": "https://lh5.googleusercontent.com/d"},
                       {"thumbnail": "https://lh6.googleusercontent.com/e"}, {"thumbnail": "https://lh3.googleusercontent.com/f"}],
            "reviews_breakdown": [{"name": "Service", "total_mentioned": 200, "positive": 180}, {"name": "Rooms", "total_mentioned": 300, "positive": 240},
                                  {"name": "Rare", "total_mentioned": 4, "positive": 4}, {"name": "Odd", "total_mentioned": 50, "positive": 80},
                                  {"name": "Location", "total_mentioned": 100, "positive": 50}, {"name": "Food", "total_mentioned": 20, "positive": 10}],
            "amenities": ["Pool", "  Free   Wi-Fi ", 7, "Spa", "Bar", "Gym", "Parking", "Breakfast", "Kids club"],
            "nearby_places": [{"name": "Tahrir Square", "transportations": [{"type": "Walking", "duration": "8 min"}]}, {"name": "No way"},
                              {"name": "Airport", "transportations": [{"type": "Taxi", "duration": "35 min"}]}, {"name": "<i>Museum</i>"}, {"name": "Fourth"}]},
            {"name": "Plain place", "link": "javascript:alert(1)", "location_rating": 9}]}
        a, b = self.find(Fake(rich))["results"]
        self.assertEqual(a["images"], ["https://lh3.googleusercontent.com/a=s287-w287-h192", "https://encrypted-tbn0.gstatic.com/b",
                                       "https://lh4.googleusercontent.com/c", "https://lh5.googleusercontent.com/d", "https://lh6.googleusercontent.com/e"])
        self.assertEqual(a["location_rating"], 4.3)
        self.assertEqual(a["aspects"], [{"name": "Rooms", "mentioned": 300, "good": 80}, {"name": "Service", "mentioned": 200, "good": 90},
                                        {"name": "Location", "mentioned": 100, "good": 50}])
        self.assertEqual(a["amenities"], ["Pool", "Free Wi-Fi", "Spa", "Bar", "Gym", "Parking"])
        self.assertEqual(a["nearby"], [{"name": "Tahrir Square", "trip": "8 min walking"}, {"name": "No way", "trip": ""}, {"name": "Airport", "trip": "35 min taxi"}])
        self.assertEqual(a["website"], "https://nileview.example/")
        self.assertEqual((b["images"], b["location_rating"], b["aspects"], b["amenities"], b["nearby"], b["website"]), ([], None, [], [], [], None))

    def test_what_is_asked(self):
        fake = Fake(HOTELS)
        self.find(fake)
        self.find(fake, query="near the pyramids, with a pool", adults=30, currency="usd")
        self.find(fake, query="cheap", currency="euro!")
        one, two, three = fake.calls
        self.assertEqual((one["engine"], one["q"], one["check_in_date"], one["check_out_date"], one["adults"], one["currency"]),
                         ("google_hotels", "hotels Cairo, Egypt", "2026-12-10", "2026-12-13", 2, "EUR"))
        self.assertEqual((two["q"], two["adults"], two["currency"]), ("near the pyramids, with a pool Cairo, Egypt", 9, "USD"))
        self.assertEqual(three["currency"], "EUR")

    def test_prices_are_kept_two_days_and_per_dates(self):
        fake = Fake(HOTELS)
        self.find(fake)
        self.assertTrue(self.find(fake)["cached"])
        self.find(fake, check_out=date(2026, 12, 14))               # other dates are another search
        self.assertEqual(len(fake.calls), 2)
        self.assertEqual(self.usage(), (2, 2))
        old = places.hotels(self.conn, "Cairo, Egypt", CAIRO, self.start, self.end, 2, "", "EUR", now=NOW + timedelta(hours=49), fetcher=fake)
        self.assertFalse(old["cached"])

    def test_a_link_that_is_not_google_is_dropped(self):
        got = self.find(Fake({**HOTELS, "search_metadata": {"google_hotels_url": "https://evil.example/x"}}))
        self.assertIsNone(got["google_url"])

    def test_dates_must_make_sense(self):
        for bad in ({"check_in": date(2026, 11, 20)}, {"check_out": self.start}, {"check_out": date(2027, 2, 1)}):
            with self.assertRaises(ValueError):
                self.find(Fake(HOTELS), **bad)
        self.assertEqual(self.usage(), (0, 0))


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "p.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        cls.client = TestClient(app_module.app)
        cls.start = (date.today() + timedelta(days=20)).isoformat()
        cls.end = (date.today() + timedelta(days=23)).isoformat()

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def setUp(self):
        app_module._find_hits.clear()
        conn = db.connect()
        for table in ("place_cache", "place_usage", "live_usage"):
            conn.execute(f"DELETE FROM {table}")
        conn.commit()
        conn.close()
        env = mock.patch.dict(os.environ, {"SERPAPI_KEY": "k", "DETOUR_PLACES_MONTHLY_LIMIT": "100", "SERPAPI_MONTHLY_LIMIT": "240"})
        env.start()
        self.addCleanup(env.stop)

    def food(self, **params):
        return self.client.get("/api/find/restaurants", params={"city": "Cairo", "lat": 30.04, "lon": 31.23, **params})

    def hotels(self, **params):
        return self.client.get("/api/find/hotels", params={"city": "Cairo", "lat": 30.04, "lon": 31.23, "checkin": self.start, "checkout": self.end, **params})

    def test_restaurants(self):
        with mock.patch.object(live, "fetch", return_value=MAPS) as fetch:
            res = self.food(q="falafel")
            again = self.food(q="falafel")
        body = res.json()
        self.assertEqual(res.status_code, 200)
        self.assertEqual(body["results"][0]["name"], "Abou El Sid")
        self.assertEqual((body["searches_left"], again.json()["searches_left"], again.json()["cached"]), (99, 99, True))
        self.assertEqual(fetch.call_count, 1)

    def test_hotels(self):
        with mock.patch.object(live, "fetch", return_value=HOTELS) as fetch:
            res = self.hotels(adults=3, currency="USD")
        body = res.json()
        self.assertEqual((res.status_code, body["results"][0]["per_night"], body["currency"], body["adults"]), (200, 85, "USD", 3))
        self.assertEqual(fetch.call_args[0][0]["adults"], 3)

    def test_not_set_up(self):
        with mock.patch.dict(os.environ, {"SERPAPI_KEY": ""}):
            res = self.food()
        self.assertEqual((res.status_code, res.json()["detail"]["code"]), (503, "not_configured"))

    def test_bad_dates_and_bad_questions(self):
        self.assertEqual(self.hotels(checkin="2020-01-01", checkout="2020-01-03").status_code, 400)
        self.assertEqual(self.hotels(checkin="tomorrow").status_code, 422)
        self.assertEqual(self.client.get("/api/find/restaurants", params={"city": "Cairo"}).status_code, 422)
        self.assertEqual(self.food(lat=120).status_code, 422)

    def test_a_visitor_can_only_start_so_many_searches(self):
        with mock.patch.object(app_module, "FIND_PER_HOUR", 2), mock.patch.object(live, "fetch", return_value=MAPS) as fetch:
            codes = [self.food(q=f"kind {n}").status_code for n in range(3)]
            kept = self.food(q="kind 0").status_code          # an answer that is kept does not count against anyone
        self.assertEqual((codes, kept, fetch.call_count), ([200, 200, 429], 200, 2))

    def test_the_month_running_out_is_a_429(self):
        with mock.patch.dict(os.environ, {"DETOUR_PLACES_MONTHLY_LIMIT": "0"}):
            res = self.food()
        self.assertEqual((res.status_code, res.json()["detail"]["code"]), (429, "budget"))

    def test_serpapi_failing_is_a_502(self):
        with mock.patch.object(live, "fetch", side_effect=live.Upstream("Could not reach SerpApi")):
            res = self.food()
        self.assertEqual((res.status_code, res.json()["detail"]["code"]), (502, "upstream"))


try:
    from py_pglite import PGliteManager
    import psycopg  # noqa: F401
    HAVE_PG = True
except ImportError:
    HAVE_PG = False


@unittest.skipUnless(HAVE_PG, "py-pglite is not installed (optional: a throwaway real Postgres for tests)")
class OnPostgres(unittest.TestCase):
    """The place look-up and the searches keep their answers and their count the same way on Postgres as on SQLite."""

    def test_kept_answers_and_counts(self):
        from server import geo
        manager = PGliteManager()
        manager.start()
        self.addCleanup(manager.stop)
        conn = db.connect(url=manager.get_dsn())
        self.addCleanup(conn.close)
        db.create_schema(conn)
        geo._state.update(last=0.0, waiting=0)
        berlin = (52.52, 13.405)
        first = geo.lookup(conn, "Brandenburg Gate, Berlin", berlin, fetcher=lambda *a: answer_row(52.516, 13.378), sleeper=lambda s: None, now=NOW)
        again = geo.lookup(conn, "Brandenburg Gate, Berlin", berlin, fetcher=lambda *a: self.fail("asked twice"), now=NOW)
        miss = geo.lookup(conn, "Nowhere, Berlin", berlin, fetcher=lambda *a: [], sleeper=lambda s: None, now=NOW)
        missed = geo.lookup(conn, "Nowhere, Berlin", berlin, fetcher=lambda *a: self.fail("asked twice"), now=NOW)
        self.assertEqual((first["cached"], again["cached"], again["lat"], miss["found"], missed["cached"]), (False, True, 52.516, False, True))
        with mock.patch.dict(os.environ, {"SERPAPI_KEY": "k", "SERPAPI_MONTHLY_LIMIT": "240", "DETOUR_PLACES_MONTHLY_LIMIT": "100"}):
            places.restaurants(conn, "Cairo", CAIRO, "", now=NOW, fetcher=Fake(MAPS))
            kept = places.restaurants(conn, "Cairo", CAIRO, "", now=NOW, fetcher=lambda p: self.fail("paid twice"))
            places.hotels(conn, "Cairo", CAIRO, date(2026, 12, 10), date(2026, 12, 13), 2, "", "EUR", now=NOW, fetcher=Fake(HOTELS))
            self.assertEqual(places.budget(conn), {"used": 2, "limit": 100, "left": 98})
        self.assertTrue(kept["cached"])
        self.assertEqual(live.spent_this_month(conn), 2)


def answer_row(lat, lon):
    return [{"lat": str(lat), "lon": str(lon)}]


PHOTO = "https://lh5.googleusercontent.com/p/AF1QipOabc=w408-h306-k-no"
MADRID = (40.4168, -3.7038)


class PlacePhotos(Base):
    def get(self, fake, name="Casa Lucio", city="Madrid", now=NOW, **kw):
        return places.photo(self.conn, name, city, MADRID, now=now, fetcher=fake, **kw)

    def test_googles_own_answer_for_the_place(self):
        fake = Fake({"place_results": {"title": "Casa Lucio", "thumbnail": PHOTO, "address": "Cava Baja 35", "gps_coordinates": {"latitude": 40.412, "longitude": -3.709}}})
        got = self.get(fake)
        self.assertEqual((got["photo"], got["lat"], got["lon"]), (PHOTO, 40.412, -3.709))
        self.assertIn("google.com/maps", got["maps_url"])
        self.assertEqual(fake.calls[0]["q"], "Casa Lucio, Madrid")
        self.assertEqual(fake.calls[0]["ll"], "@40.41680,-3.70380,13z")

    def test_only_a_place_of_that_name_near_the_city(self):
        far = {"title": "Casa Lucio", "thumbnail": PHOTO, "gps_coordinates": {"latitude": 41.38, "longitude": 2.17}}           # Barcelona
        other = {"title": "Restaurante Botín", "thumbnail": PHOTO, "gps_coordinates": {"latitude": 40.414, "longitude": -3.708}}  # no shared name
        not_google = {"title": "Casa Lucio", "thumbnail": "https://example.com/x.jpg"}
        self.assertEqual(self.get(Fake({"local_results": [far, other, not_google]}))["photo"], "")
        near = {"title": "Casa Lucio Restaurante", "thumbnail": PHOTO, "gps_coordinates": {"latitude": 40.412, "longitude": -3.709}}
        self.assertEqual(self.get(Fake({"local_results": [other, near]}), name="Casa Lucio taberna")["photo"], PHOTO)

    def test_kept_and_capped(self):
        fake = Fake({"place_results": {"title": "Casa Lucio", "thumbnail": PHOTO}})
        self.get(fake)
        self.get(fake, now=NOW + timedelta(days=60))
        self.assertEqual(len(fake.calls), 1)
        with mock.patch.dict(os.environ, {"DETOUR_PLACE_PHOTOS_MONTHLY_LIMIT": "1"}):
            with self.assertRaises(live.OverBudget):
                self.get(fake, name="Sobrino de Botín")


if __name__ == "__main__":
    unittest.main()
