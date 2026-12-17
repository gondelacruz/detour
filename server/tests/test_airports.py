"""Every airport with scheduled service as a place: the data, the import, the search, and what works with them."""
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import airports, db, optimizer, seed, tracking
from server.codes import PLACE_CODES, airport_ids, place_code
from server.seed import model_flight_eur


def seeded():
    conn = db.memory()
    seed.seed(conn)
    return conn


def row(conn, name):
    return conn.execute("SELECT * FROM places WHERE name = ?", (name,)).fetchone()


class DataFile(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = airports.load()
        cls.rows = [dict(zip(cls.data["fields"], r)) for r in cls.data["airports"]]

    def test_it_is_all_of_them(self):
        self.assertGreater(len(self.rows), 4000)
        self.assertGreater(len(self.data["countries"]), 200)

    def test_codes_are_unique_and_places_are_on_earth(self):
        codes = [r["iata"] for r in self.rows]
        self.assertEqual(len(codes), len(set(codes)))
        for r in self.rows:
            self.assertRegex(r["iata"], r"^[A-Z]{3}$")
            self.assertTrue(-90 <= r["lat"] <= 90 and -180 <= r["lon"] <= 180, r)
            self.assertIn(r["size"], airports.SIZE_RANK)
            self.assertIn(r["country"], self.data["countries"], r)

    def test_every_airport_of_every_curated_city_is_there(self):
        have = {r["iata"] for r in self.rows}
        for name, code in PLACE_CODES.items():
            for iata in airport_ids(code).split(","):
                self.assertIn(iata, have, f"{name}: {iata}")

    def test_the_big_ones_are_in(self):
        have = {r["iata"] for r in self.rows}
        for iata in ("JFK", "LHR", "DXB", "SIN", "SYD", "GRU", "JNB", "NRT", "KTW", "OLA", "MLE", "KEF"):
            self.assertIn(iata, have)


class Importing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_every_airport_belongs_to_a_place(self):
        n = self.conn.execute("SELECT COUNT(*) AS n FROM airports").fetchone()["n"]
        self.assertGreater(n, 4000)
        orphans = self.conn.execute("SELECT COUNT(*) AS n FROM airports a LEFT JOIN places p ON p.id = a.place_id "
                                    "WHERE p.id IS NULL").fetchone()["n"]
        self.assertEqual(orphans, 0)

    def test_curated_cities_claim_their_airports(self):
        london = row(self.conn, "London")
        mine = {r["iata"] for r in self.conn.execute("SELECT iata FROM airports WHERE place_id = ?", (london["id"],))}
        self.assertEqual(mine, {"LHR", "LGW", "STN", "LTN", "LCY"})
        self.assertIsNone(row(self.conn, "London (LHR)"))
        tokyo = {r["iata"] for r in self.conn.execute("SELECT iata FROM airports WHERE place_id = ?", (row(self.conn, "Tokyo")["id"],))}
        self.assertEqual(tokyo, {"HND", "NRT"})

    def test_a_country_does_not_swallow_its_hub(self):
        self.assertIsNotNone(row(self.conn, "New Delhi"))     # India starts from DEL, and DEL is a place too
        self.assertEqual(row(self.conn, "India")["iata"], "DEL")

    def test_other_airports_of_a_curated_city_belong_to_it(self):
        # a city is one place: Dubai covers DWC too, and no "Dubai (DWC)" place is made
        self.assertIsNone(row(self.conn, "Dubai (DWC)"))
        owner = self.conn.execute("SELECT p.name FROM airports a JOIN places p ON p.id = a.place_id WHERE a.iata = 'DWC'").fetchone()
        self.assertEqual(owner["name"], "Dubai")

    def test_a_city_with_two_airports_is_one_place_named_after_the_city(self):
        beijing = row(self.conn, "Beijing")
        self.assertIsNotNone(beijing)
        codes = {r["iata"] for r in self.conn.execute("SELECT iata FROM airports WHERE place_id = ?", (beijing["id"],))}
        self.assertEqual(codes, {"PEK", "PKX"})
        self.assertEqual(set(airports.place_airports(self.conn, beijing).split(",")), {"PEK", "PKX"})
        self.assertIsNone(row(self.conn, "Beijing (PEK)"))
        # the old names still find the city (saved trips keep them)
        self.assertEqual(optimizer._place(self.conn, "Beijing (PKX)")["name"], "Beijing")

    def test_towns_with_the_same_name_far_apart_stay_apart(self):
        groups = airports.city_groups([
            {"iata": "CMH", "name": "John Glenn", "city": "Columbus", "country": "US", "lat": 39.99, "lon": -82.89, "size": "L"},
            {"iata": "LCK", "name": "Rickenbacker", "city": "Columbus", "country": "US", "lat": 39.81, "lon": -82.93, "size": "M"},
            {"iata": "CSG", "name": "Columbus Metropolitan", "city": "Columbus", "country": "US", "lat": 32.52, "lon": -84.94, "size": "M"},
        ])
        self.assertEqual(sorted(sorted(a["iata"] for a in g) for g in groups), [["CMH", "LCK"], ["CSG"]])
        names = airports.group_names(groups, {"US": "United States"})
        self.assertIn("Columbus", names)
        self.assertEqual(len(set(names)), 2)

    def test_airport_places_are_named_after_their_town_and_stay_out_of_the_pool(self):
        names = set()
        for r in self.conn.execute("SELECT name, iata, is_destination, kind, airport_type FROM places "
                                   "WHERE airport_type IS NOT NULL"):
            self.assertNotIn(r["name"], names)
            names.add(r["name"])
            self.assertEqual((r["is_destination"], r["kind"]), (0, "city"))
        self.assertIn("Katowice", names)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) AS n FROM places WHERE is_destination = 1").fetchone()["n"], 32)

    def test_countries_that_were_missing_are_added(self):
        for code in ("PR", "GL", "FO", "MV"):
            self.assertIsNotNone(self.conn.execute("SELECT 1 FROM countries WHERE code = ?", (code,)).fetchone(), code)

    def test_importing_again_changes_nothing(self):
        conn = seeded()
        before = conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"], \
            conn.execute("SELECT COUNT(*) AS n FROM airports").fetchone()["n"]
        airports.import_airports(conn)
        after = conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"], \
            conn.execute("SELECT COUNT(*) AS n FROM airports").fetchone()["n"]
        self.assertEqual(before, after)

    def test_an_airport_is_named_for_the_city_it_serves(self):
        conn = seeded()
        name = lambda code: conn.execute("SELECT p.name FROM airports a JOIN places p ON p.id = a.place_id WHERE a.iata = ?", (code,)).fetchone()["name"]
        self.assertEqual([name(c) for c in ("MRS", "TRN", "ADB", "JTR")], ["Marseille", "Turin", "Izmir", "Santorini"])

    def test_a_database_named_for_airport_towns_is_renamed_on_start(self):
        conn = seeded()
        conn.execute("UPDATE places SET name = 'Caselle Torinese' WHERE id = (SELECT place_id FROM airports WHERE iata = 'TRN')")
        conn.commit()
        self.assertIsNotNone(airports.ensure(conn))
        self.assertEqual(conn.execute("SELECT p.name FROM airports a JOIN places p ON p.id = a.place_id WHERE a.iata = 'TRN'").fetchone()["name"], "Turin")

    def test_a_database_made_before_airports_gets_them_on_start(self):
        conn = seeded()
        conn.execute("DELETE FROM airports")
        conn.execute("DELETE FROM places WHERE airport_type IS NOT NULL")
        conn.commit()
        self.assertEqual(conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"], 44)
        self.assertIsNotNone(airports.ensure(conn))
        self.assertGreater(conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"], 3900)
        self.assertIsNone(airports.ensure(conn))     # and only once

    def test_an_old_sqlite_file_gets_the_new_columns(self):
        conn = db.memory()
        conn.execute("CREATE TABLE places (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, "
                     "country_code TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, region TEXT, wiki TEXT, "
                     "highlights TEXT, is_destination INTEGER NOT NULL DEFAULT 0)")
        conn.execute("CREATE TABLE fares (id INTEGER PRIMARY KEY, origin_id INTEGER, destination_id INTEGER, "
                     "travel_date TEXT, flight_eur REAL, stay_nightly_eur REAL, source TEXT, is_estimate INTEGER, snapshot_at TEXT)")
        db.create_schema(conn)
        have = {r["name"] for r in conn.execute("PRAGMA table_info(places)")}
        self.assertTrue({"iata", "airport_type", "norm", "search"} <= have)

    def test_names_fold_and_tidy(self):
        self.assertEqual(airports.fold("Kraków-Łódź Ørland ÄÖ ß"), "krakow lodz orland ao ss")
        self.assertEqual(airports.short_name("Utirik Airport"), "Utirik")
        self.assertEqual(airports.short_name("Foo Bar International Airport"), "Foo Bar")
        self.assertEqual(airports.place_name("", "Foo Airport", "FOO"), "Foo (FOO)")
        self.assertEqual(airports.place_name("Sydney (Mascot)", "Sydney Airport", "SYD"), "Sydney (SYD)")
        self.assertEqual(airports.place_name("Dubai(Jebel Ali)", "Al Maktoum", "DWC"), "Dubai (DWC)")
        self.assertEqual(airports.place_name("", "", "FOO"), "FOO (FOO)")
        self.assertEqual(airports.region_of("AE", "AS"), "Middle East")
        self.assertEqual(airports.region_of("TR", "AS"), "Europe")
        self.assertEqual(airports.region_of("AU", "OC"), "Oceania")


class Searching(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def names(self, q, limit=8):
        return [r["name"] for r in airports.search(self.conn, q, limit)]

    def test_a_city_an_airport_name_and_a_code_all_find_it(self):
        self.assertEqual(self.names("krakow")[0], "Kraków")
        self.assertEqual(self.names("KRK")[0], "Kraków")
        self.assertEqual(self.names("john paul")[0], "Kraków")
        self.assertEqual(self.names("katowice")[0], "Katowice")
        self.assertEqual(self.names("ktw")[0], "Katowice")

    def test_a_curated_city_is_found_by_any_of_its_airports(self):
        for q in ("heathrow", "lgw", "Gatwick", "stansted"):
            self.assertEqual(self.names(q)[0], "London", q)
        london = airports.search(self.conn, "london", 1)[0]
        self.assertEqual({a["iata"] for a in london["airports"]}, {"LHR", "LGW", "STN", "LTN", "LCY"})

    def test_an_exact_name_comes_before_a_longer_one(self):
        self.assertEqual(self.names("madrid")[0], "Madrid")
        self.assertEqual(self.names("dubai")[:1], ["Dubai"])

    def test_accents_do_not_matter_either_way(self):
        self.assertEqual(self.names("zurich")[0], self.names("Zürich")[0])
        self.assertIn("São Paulo", self.names("sao paulo"))

    def test_a_country_lists_its_places_curated_first(self):
        found = airports.search(self.conn, "poland", 8)
        self.assertEqual(found[0]["name"], "Kraków")
        self.assertTrue(all(r["country"] == "Poland" for r in found))

    def test_short_or_empty_text_finds_nothing_and_the_limit_holds(self):
        self.assertEqual(airports.search(self.conn, "a"), [])
        self.assertEqual(airports.search(self.conn, ""), [])
        self.assertEqual(airports.search(self.conn, "   "), [])
        self.assertLessEqual(len(airports.search(self.conn, "san", 500)), 25)
        self.assertEqual(len(airports.search(self.conn, "san", 3)), 3)

    def test_odd_characters_are_only_text(self):
        for q in ("'; DROP TABLE places; --", "100%", "a_b", "\\", "\u0000x", "😀😀"):
            airports.search(self.conn, q)
        self.assertGreater(self.conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"], 3900)

    def test_results_say_what_they_are(self):
        r = airports.search(self.conn, "ktw", 1)[0]
        self.assertTrue(r["is_airport"])
        self.assertTrue(r["in_pool"])       # Katowice has scheduled flights abroad, so it is in the pool
        self.assertEqual((r["country"], r["country_code"], r["iata"]), ("Poland", "PL", "KTW"))
        self.assertEqual(r["airports"][0]["iata"], "KTW")
        k = airports.search(self.conn, "krk", 1)[0]
        self.assertFalse(k["is_airport"])
        self.assertTrue(k["in_pool"])


class Fares(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_an_airport_prices_every_destination_in_the_pool(self):
        out = optimizer.fares_from(self.conn, "Katowice", nights=5)
        pool = self.conn.execute(f"SELECT COUNT(*) AS n FROM places WHERE {airports.POOL} AND name != 'Katowice'").fetchone()["n"]
        self.assertEqual(len(out["fares"]), pool)
        self.assertGreater(pool, 1000)
        self.assertIn("Cape Town", out["fares"])
        self.assertEqual(len(optimizer.fares_from(self.conn, "Katowice", nights=5, pool=False)["fares"]), 32)
        self.assertTrue(all(f["kind"] == "estimate" for f in out["fares"].values()))
        self.assertTrue(out["prices"]["is_estimate"])
        self.assertTrue(all(f["flight"] > 0 and f["stay"] > 0 for f in out["fares"].values()))
        self.assertNotIn("Kraków", {n for n, f in out["fares"].items() if f["flight"] < 0})

    def test_a_far_airport_costs_more_than_a_near_one(self):
        out = optimizer.fares_from(self.conn, "Katowice")["fares"]
        self.assertLess(out["Kraków"]["flight"], out["Dubai"]["flight"])
        self.assertLess(out["Berlin"]["flight"], out["Tokyo"]["flight"])

    def test_the_same_model_gives_the_same_number_stored_or_asked_for(self):
        for a, b in (("Dubai", "Rome"), ("Madrid", "Tokyo"), ("Spain", "Nairobi")):
            stored = self.conn.execute(
                "SELECT f.flight_eur FROM fares f JOIN places o ON o.id = f.origin_id JOIN places d ON d.id = f.destination_id "
                "WHERE o.name = ? AND d.name = ? AND f.is_estimate = 1", (a, b)).fetchone()["flight_eur"]
            self.assertEqual(model_flight_eur(row(self.conn, a), row(self.conn, b)), stored, (a, b))

    def test_two_airports_next_to_each_other_have_no_fare(self):
        self.assertIsNone(model_flight_eur(row(self.conn, "Dubai"), row(self.conn, "Sharjah")))

    def test_the_search_works_from_an_airport(self):
        res = optimizer.search(self.conn, [{"name": "A", "passports": ["ES"], "origin": "Katowice"}], nights=3, limit=5)
        self.assertEqual(len(res["results"]), 5)
        self.assertEqual(res["results"][0]["travellers"][0]["origin"], "Katowice")

    def test_a_stop_between_two_airports(self):
        out = optimizer.layover_options(self.conn, "Katowice", "Hobart", nights=1)
        self.assertIsNotNone(out["direct"])
        self.assertEqual(out["direct"]["kind"], "estimate")
        self.assertGreater(len(out["hubs"]), 0)
        for hub in out["hubs"].values():
            self.assertEqual(hub["priced_on"], "estimate")

    def test_a_trip_to_an_airport_has_a_cost(self):
        out = optimizer.trip_cost(self.conn, [{"name": "Katowice", "nights": 3}], {"eur": 100, "basis": "estimate"})
        self.assertGreater(out["total_eur"], 100)


class InternationalPool(unittest.TestCase):
    """The destination pool: the curated cities plus every airport that flies to another country."""

    def setUp(self):
        self.conn = seeded()

    def pool_names(self):
        return {r["name"] for r in self.conn.execute(f"SELECT name FROM places WHERE {airports.POOL}")}

    def test_the_seed_file_is_read_and_cape_town_is_in(self):
        codes = airports.international_codes()
        self.assertGreater(len(codes), 1000)
        self.assertIn("CPT", codes)
        self.assertIn("Cape Town", self.pool_names())

    def test_curated_cities_stay_and_the_pool_is_bigger(self):
        names = self.pool_names()
        self.assertTrue({"Dubai", "Berlin", "Kraków"} <= names)
        self.assertGreater(len(names), 1000)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) AS n FROM places WHERE is_destination = 1").fetchone()["n"], 32)

    def test_a_domestic_only_airport_is_not_in_the_pool(self):
        domestic = self.conn.execute("SELECT name FROM places WHERE airport_type IS NOT NULL AND intl = 0 LIMIT 1").fetchone()
        self.assertIsNotNone(domestic)
        self.assertNotIn(domestic["name"], self.pool_names())

    def test_ensure_international_follows_the_list(self):
        self.assertEqual(airports.ensure_international(self.conn, ["CPT", "KTW"]), 2)
        self.assertEqual(self.pool_names() - {r["name"] for r in self.conn.execute("SELECT name FROM places WHERE is_destination = 1")},
                         {"Cape Town", "Katowice"})
        self.assertEqual(airports.ensure_international(self.conn, ["CPT", "KTW"]), 2)      # again: nothing to do
        airports.ensure_international(self.conn, ["CPT"])
        self.assertNotIn("Katowice", self.pool_names())
        airports.ensure_international(self.conn)                                           # back to the file
        self.assertIn("Katowice", self.pool_names())

    def test_search_ranks_over_the_pool_and_stays_quick(self):
        import time
        started = time.time()
        found = optimizer.search(self.conn, [{"name": "A", "passports": ["ES"], "origin": "Dubai"}], nights=5, limit=20)
        self.assertLess(time.time() - started, 3)
        self.assertEqual(len(found["results"]), 20)
        everything = optimizer.search(self.conn, [{"name": "A", "passports": ["ES"], "origin": "Dubai"}], nights=5, limit=5000)
        self.assertGreater(everything["meta"]["count"], 500)

    def test_the_layover_hubs_stay_the_curated_cities(self):
        out = optimizer.layover_options(self.conn, "Dubai", "Madrid", 1)
        self.assertLessEqual(len(out["hubs"]), 32)


class Codes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_curated_places_keep_their_codes_and_airports_use_their_own(self):
        self.assertEqual(place_code(row(self.conn, "London")), "LON")
        self.assertEqual(place_code(row(self.conn, "Katowice")), "KTW")
        self.assertEqual(place_code({"name": "Nowhere"}), None)

    def test_tracking_works_between_airports(self):
        conn = self.conn
        conn.execute("INSERT INTO users (email, name, password_hash, created_at) VALUES ('a@b.c', 'A', 'x', 'now')")
        user = conn.execute("SELECT id FROM users").fetchone()["id"]
        month = (date.today().replace(day=1) + timedelta(days=40)).strftime("%Y-%m")
        rid = tracking.add_route(conn, user, "Katowice", "Hobart", month)
        self.assertEqual(tracking.list_routes(conn, user)[0]["id"], rid)
        # A country is tracked to its best airport (server/fly_into.py): a city in it, never the country itself
        rid = tracking.add_route(conn, user, "Dubai", "Spain", month)
        got = conn.execute("SELECT p.kind, p.country_code FROM tracked_routes r JOIN places p ON p.id = r.destination_id WHERE r.id = ?", (rid,)).fetchone()
        self.assertEqual((got["kind"], got["country_code"]), ("city", "ES"))


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "test.db")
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

    def test_the_place_list_stays_short_unless_airports_are_asked_for(self):
        self.assertEqual(len(self.client.get("/api/places").json()), 44)
        self.assertGreater(len(self.client.get("/api/places", params={"with_airports": "true"}).json()), 3900)
        self.assertEqual(len(self.client.get("/api/places", params={"destinations_only": "true"}).json()), 32)

    def test_search_endpoint(self):
        body = self.client.get("/api/places/search", params={"q": "heathrow"}).json()
        self.assertEqual(body["results"][0]["name"], "London")
        self.assertEqual(self.client.get("/api/places/search", params={"q": "k"}).json()["results"], [])
        self.assertEqual(self.client.get("/api/places/search", params={"q": "san", "limit": 3}).json()["results"].__len__(), 3)
        self.assertEqual(self.client.get("/api/places/search", params={"q": "san", "limit": 0}).status_code, 422)
        self.assertEqual(self.client.get("/api/places/search", params={"q": "x" * 61}).status_code, 422)

    def test_fares_from_an_airport(self):
        body = self.client.get("/api/fares", params={"origin": "Katowice", "nights": 4}).json()
        self.assertGreater(len(body["fares"]), 1000)
        body = self.client.get("/api/fares", params={"origin": "Katowice", "nights": 4, "scope": "curated"}).json()
        self.assertEqual(len(body["fares"]), 32)

    def test_destinations_lists_the_pool_compactly(self):
        body = self.client.get("/api/destinations").json()
        self.assertEqual(body["count"], len(body["places"]))
        names = {p[0]: p for p in body["places"]}
        self.assertEqual(names["Cape Town"][5], 0)
        self.assertEqual(names["Berlin"][5], 1)
        self.assertEqual(sum(p[5] for p in body["places"]), 32)

    def test_a_flight_link_between_two_airports(self):
        tomorrow = (date.today() + timedelta(days=30)).isoformat()
        body = self.client.get("/api/book/flight", params={"origin": "Katowice", "destination": "Hobart",
                                                          "depart": tomorrow}).json()
        self.assertIn("KTW", body["url"])
        self.assertIn("HBA", body["url"])

    def test_a_stay_search_for_an_airport_place_names_its_country(self):
        body = self.client.get("/api/book/stay", params={"city": "Katowice", "checkin": "2027-03-01", "checkout": "2027-03-04"}).json()
        self.assertIn("ss=Katowice%2C%20Poland", body["url"])
        body = self.client.get("/api/book/stay", params={"city": "Dubai", "checkin": "2027-03-01", "checkout": "2027-03-04"}).json()
        self.assertIn("ss=Dubai&", body["url"])

    def test_health_still_says_seeded(self):
        self.assertTrue(self.client.get("/api/health").json()["seeded"])


if __name__ == "__main__":
    unittest.main()
