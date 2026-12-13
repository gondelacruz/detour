import os
import tempfile
import unittest
import urllib.error
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import app as app_module, db, geo, seed

BERLIN = (52.52, 13.405)
NOW = datetime(2026, 11, 27, 12, 0, tzinfo=timezone.utc)


def answer(lat, lon):
    return [{"lat": str(lat), "lon": str(lon), "display_name": "Somewhere"}]


class Lookup(unittest.TestCase):
    def setUp(self):
        self.conn = db.memory()
        db.create_schema(self.conn)
        geo._state.update(last=0.0, waiting=0)
        self.asked = []
        self.slept = []
        self.clock_now = 1000.0

    def fetcher(self, rows):
        def run(query, centre, wide):
            self.asked.append((query, centre, wide))
            if isinstance(rows, Exception):
                raise rows
            return rows
        return run

    def clock(self):
        return self.clock_now

    def sleeper(self, seconds):
        self.slept.append(round(seconds, 2))
        self.clock_now += seconds

    def look(self, query="Brandenburg Gate, Berlin", rows=None, now=NOW, wide=False):
        return geo.lookup(self.conn, query, BERLIN, wide, fetcher=self.fetcher(answer(52.516, 13.378) if rows is None else rows),
                          sleeper=self.sleeper, clock=self.clock, now=now)

    def test_found_and_kept(self):
        first = self.look()
        self.assertEqual((first["found"], first["lat"], first["lon"], first["cached"]), (True, 52.516, 13.378, False))
        second = self.look()
        self.assertEqual((second["found"], second["lat"], second["cached"]), (True, 52.516, True))
        self.assertEqual(len(self.asked), 1)

    def test_the_same_question_in_other_words_is_the_same_question(self):
        self.look("Brandenburg Gate, Berlin")
        self.look("  brandenburg   GATE, berlin ")
        self.assertEqual(len(self.asked), 1)

    def test_a_miss_is_kept_too_but_only_for_two_weeks(self):
        self.assertEqual(self.look(rows=[])["found"], False)
        again = self.look(rows=[])
        self.assertEqual((again["found"], again["cached"]), (False, True))
        self.assertEqual(len(self.asked), 1)
        self.look(rows=[], now=NOW + timedelta(days=15))
        self.assertEqual(len(self.asked), 2)

    def test_a_found_place_is_kept_for_months(self):
        self.look()
        self.look(now=NOW + timedelta(days=100))
        self.assertEqual(len(self.asked), 1)
        self.look(now=NOW + timedelta(days=181))
        self.assertEqual(len(self.asked), 2)

    def test_an_answer_far_from_the_city_is_no_answer(self):
        far = self.look(rows=answer(55.52, 13.4))              # 330 km north
        self.assertFalse(far["found"])
        self.assertFalse(self.look(rows=answer(55.52, 13.4))["found"])
        self.assertEqual(len(self.asked), 1)

    def test_a_day_trip_may_be_further_away(self):
        self.assertTrue(55 < geo.km_between(BERLIN, (52.0, 13.4)) < 60)
        self.assertTrue(60 < geo.km_between(BERLIN, (51.9, 13.4)) < 140)
        self.assertTrue(geo.km_between(BERLIN, (51.05, 13.74)) > 140)
        self.assertTrue(self.look("close", rows=answer(52.0, 13.4))["found"])
        self.assertFalse(self.look("middle", rows=answer(51.9, 13.4))["found"])                 # too far for a place in town
        self.assertTrue(self.look("middle trip", rows=answer(51.9, 13.4), wide=True)["found"])  # fine for a day trip
        self.assertFalse(self.look("far trip", rows=answer(51.05, 13.74), wide=True)["found"])  # too far even for that

    def test_nonsense_is_no_answer(self):
        self.assertFalse(self.look("x one", rows=[{"lat": "abc", "lon": "1"}])["found"])
        self.assertFalse(self.look("x two", rows=[{"lat": "95", "lon": "13"}])["found"])
        self.assertFalse(self.look("x three", rows=[{"display_name": "no position"}])["found"])

    def test_the_service_being_down_is_not_remembered(self):
        with self.assertRaises(geo.GeoError) as caught:
            self.look(rows=geo.GeoError("The map service could not be reached."))
        self.assertEqual(caught.exception.code, "upstream")
        self.assertEqual(self.conn.execute("SELECT COUNT(*) AS n FROM geo_cache").fetchone()["n"], 0)
        self.assertTrue(self.look()["found"])                    # and the next try works
        self.assertEqual(geo._state["waiting"], 0)               # nobody is left queued

    def test_the_gap_is_kept_with_a_clock_that_does_not_move(self):
        times = iter([1000.0] * 100)
        clock = lambda: next(times)
        for q in ("a place", "b place", "c place"):
            geo.lookup(self.conn, q, BERLIN, False, fetcher=self.fetcher(answer(52.5, 13.4)), sleeper=self.sleeper, clock=clock, now=NOW)
        self.assertEqual(self.slept, [geo.GAP_SECONDS, geo.GAP_SECONDS])

    def test_an_answer_from_the_table_does_not_use_up_the_gap(self):
        self.look("kept place")
        self.look("kept place")          # from the table
        self.look("kept place")
        self.assertEqual(len(self.asked), 1)
        self.assertEqual(self.slept, [])

    def test_too_many_waiting_is_busy(self):
        geo._state["waiting"] = geo.MAX_WAITING
        with self.assertRaises(geo.GeoError) as caught:
            self.look("busy place")
        self.assertEqual(caught.exception.code, "busy")
        self.assertEqual(geo._state["waiting"], geo.MAX_WAITING)     # and the count is not changed by the one turned away

    def test_the_box_is_around_the_city(self):
        left, top, right, bottom = [float(x) for x in geo.viewbox(BERLIN, False).split(",")]
        self.assertTrue(left < 13.405 < right and bottom < 52.52 < top)
        wide = [float(x) for x in geo.viewbox(BERLIN, True).split(",")]
        self.assertTrue(wide[0] < left and wide[1] > top)


class Request(unittest.TestCase):
    def test_what_is_sent_to_nominatim(self):
        seen = {}

        class Reply:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self):
                return b'[{"lat": "1", "lon": "2"}]'

        def fake_open(request, timeout=0, context=None):
            seen["url"], seen["headers"] = request.full_url, dict(request.header_items())
            return Reply()

        with mock.patch.dict(os.environ, {"DETOUR_GEO_CONTACT": "me@example.com"}), mock.patch("urllib.request.urlopen", fake_open):
            rows = geo.fetch("Brandenburg Gate, Berlin", BERLIN, False)
        self.assertEqual(rows[0]["lat"], "1")
        self.assertTrue(seen["url"].startswith("https://nominatim.openstreetmap.org/search?"))
        self.assertIn("bounded=1", seen["url"])
        self.assertIn("viewbox=", seen["url"])
        self.assertEqual(seen["headers"]["User-agent"], "Detour-trip-planner/1.0 (me@example.com)")

    def test_a_refusal_is_an_error_without_details(self):
        error = urllib.error.HTTPError("https://x", 429, "Too many", {}, None)
        with mock.patch("urllib.request.urlopen", side_effect=error):
            with self.assertRaises(geo.GeoError) as caught:
                geo.fetch("a place", BERLIN, False)
        self.assertIn("429", caught.exception.message)

    def test_the_agent_names_nobody_when_no_contact_is_set(self):
        with mock.patch.dict(os.environ, {"DETOUR_GEO_CONTACT": ""}):
            self.assertEqual(geo.user_agent(), "Detour-trip-planner/1.0")


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "g.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        cls.client = TestClient(app_module.app)

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def setUp(self):
        app_module._geo_hits.clear()
        geo._state.update(last=0.0, waiting=0)

    def ask(self, **params):
        return self.client.get("/api/geocode", params={"q": "Brandenburg Gate, Berlin", "lat": 52.52, "lon": 13.405, **params})

    def test_found(self):
        with mock.patch.object(geo, "fetch", return_value=answer(52.516, 13.378)) as fetch, mock.patch.object(geo.time, "sleep"):
            first = self.ask(q="Reichstag, Berlin")
            second = self.ask(q="Reichstag, Berlin")
        self.assertEqual(first.json(), {"found": True, "lat": 52.516, "lon": 13.378, "cached": False})
        self.assertEqual(second.json()["cached"], True)
        self.assertEqual(fetch.call_count, 1)

    def test_a_question_that_makes_no_sense(self):
        self.assertEqual(self.client.get("/api/geocode", params={"q": "x", "lat": 1, "lon": 1}).status_code, 422)
        self.assertEqual(self.client.get("/api/geocode", params={"q": "Berlin", "lat": 99, "lon": 1}).status_code, 422)
        self.assertEqual(self.client.get("/api/geocode", params={"q": "Berlin"}).status_code, 422)

    def test_too_many_in_an_hour(self):
        with mock.patch.object(app_module, "GEO_PER_HOUR", 2), mock.patch.object(geo, "fetch", return_value=[]), mock.patch.object(geo.time, "sleep"):
            codes = [self.ask(q=f"Place number {n}").status_code for n in range(3)]
        self.assertEqual(codes, [200, 200, 429])

    def test_service_down_is_a_502(self):
        with mock.patch.object(geo, "fetch", side_effect=geo.GeoError("The map service could not be reached.")), mock.patch.object(geo.time, "sleep"):
            res = self.ask(q="Somewhere down, Berlin")
        self.assertEqual((res.status_code, res.json()["detail"]["code"]), (502, "upstream"))

    def test_busy_is_a_503(self):
        geo._state["waiting"] = geo.MAX_WAITING
        res = self.ask(q="Somewhere busy, Berlin")
        self.assertEqual((res.status_code, res.json()["detail"]["code"]), (503, "busy"))


class Tiles(unittest.TestCase):
    def config(self, **env):
        base = {"DETOUR_TILE_URL": "", "DETOUR_TILE_KEY": "", "DETOUR_TILE_ATTRIBUTION": "", "DETOUR_TILE_MAX_ZOOM": ""}
        with mock.patch.dict(os.environ, {**base, **env}):
            return app_module.tile_config()

    def test_default_is_none(self):
        self.assertIsNone(self.config())

    def test_a_provider_with_a_key(self):
        got = self.config(DETOUR_TILE_URL="https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key={key}", DETOUR_TILE_KEY="abc123",
                          DETOUR_TILE_ATTRIBUTION="© MapTiler © OpenStreetMap contributors<script>", DETOUR_TILE_MAX_ZOOM="18")
        self.assertEqual(got["url"], "https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=abc123")
        self.assertEqual(got["max_zoom"], 18)
        self.assertTrue(got["attribution"].startswith("© MapTiler © OpenStreetMap contributors"))
        self.assertNotIn("<", got["attribution"])
        self.assertNotIn(">", got["attribution"])

    def test_a_key_that_is_asked_for_but_missing_is_none(self):
        self.assertIsNone(self.config(DETOUR_TILE_URL="https://t.example/{z}/{x}/{y}.png?key={key}"))

    def test_a_url_that_is_not_https_or_not_a_template_is_none(self):
        self.assertIsNone(self.config(DETOUR_TILE_URL="http://t.example/{z}/{x}/{y}.png"))
        self.assertIsNone(self.config(DETOUR_TILE_URL="https://t.example/tiles.png"))

    def test_the_endpoint(self):
        client = TestClient(app_module.app)
        with mock.patch.dict(os.environ, {"DETOUR_TILE_URL": "", "DETOUR_CARTO_KEY": ""}):
            self.assertEqual(client.get("/api/map/config").json(), {"tiles": None, "carto_key": None})
        with mock.patch.dict(os.environ, {"DETOUR_CARTO_KEY": " abc "}):
            self.assertEqual(client.get("/api/map/config").json()["carto_key"], "abc")
        with mock.patch.dict(os.environ, {"DETOUR_TILE_URL": "https://t.example/{z}/{x}/{y}.png"}):
            tiles = client.get("/api/map/config").json()["tiles"]
        self.assertEqual((tiles["url"], tiles["max_zoom"]), ("https://t.example/{z}/{x}/{y}.png", 19))


if __name__ == "__main__":
    unittest.main()
