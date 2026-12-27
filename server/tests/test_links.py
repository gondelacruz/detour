import io
import json
import os
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import db, links, seed


class LinkBuilding(unittest.TestCase):
    def setUp(self):
        links._cache.clear()

    def test_flight_url_has_origin_date_destination_return_passengers(self):
        self.assertEqual(links.flight_url("DXB", "MAD", date(2026, 12, 23)), "https://www.aviasales.com/search/DXB2312MAD1")
        self.assertEqual(links.flight_url("DXB", "MAD", date(2026, 12, 23), date(2027, 1, 3), 2),
                         "https://www.aviasales.com/search/DXB2312MAD03012")
        self.assertTrue(links.flight_url("DXB", "MAD", date(2026, 12, 23), None, 40).endswith("MAD9"))

    def test_stay_url_is_encoded(self):
        url = links.stay_url("Kuala Lumpur", date(2026, 12, 1), date(2026, 12, 4), 3)
        self.assertIn("ss=Kuala%20Lumpur", url)
        self.assertIn("checkin=2026-12-01", url)
        self.assertIn("checkout=2026-12-04", url)
        self.assertIn("group_adults=3", url)

    def test_dates_that_are_missing_or_past_are_replaced_and_flagged(self):
        soon = (date.today() + timedelta(days=10)).isoformat()
        later = (date.today() + timedelta(days=15)).isoformat()
        self.assertEqual(links.trip_dates(soon, later)[2], True)
        start, end, ok = links.trip_dates("2001-01-01", None)
        self.assertEqual((ok, start > date.today(), end), (False, True, None))
        self.assertEqual(links.trip_dates("nonsense", None)[2], False)
        self.assertIsNone(links.trip_dates(later, soon)[1])          # a return before the start is dropped

    def test_tracking_by_setting(self):
        url = "https://www.aviasales.com/search/DXB2312MAD1"
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertEqual(links.with_tracking(url, "flight"), (url, "none"))
        with mock.patch.dict(os.environ, {"AVIASALES_MARKER": "810554"}, clear=True):
            self.assertEqual(links.with_tracking(url, "flight"), (url + "?marker=810554", "marker"))
            self.assertEqual(links.with_tracking("https://www.booking.com/x", "stay"), ("https://www.booking.com/x", "none"))

    def test_partner_link_used_when_set_up_and_cached(self):
        env = {"AVIASALES_MARKER": "810554", "TRAVELPAYOUTS_TOKEN": "t", "TRAVELPAYOUTS_TRS": "123"}
        answer = {"result": {"links": [{"code": "success", "partner_url": "https://tp.st/abc"}]}}
        sent = []

        def fake_open(request, timeout=0, context=None):
            sent.append(json.loads(request.data))
            return io.BytesIO(json.dumps(answer).encode())
        with mock.patch.dict(os.environ, env, clear=True), mock.patch("urllib.request.urlopen", fake_open):
            url = "https://www.booking.com/searchresults.html?ss=Madrid"
            self.assertEqual(links.with_tracking(url, "stay"), ("https://tp.st/abc", "partner"))
            self.assertEqual(links.with_tracking(url, "stay"), ("https://tp.st/abc", "partner"))
        self.assertEqual(len(sent), 1)                                  # the second time came from the cache
        self.assertEqual((sent[0]["trs"], sent[0]["marker"], sent[0]["links"][0]["sub_id"]), (123, 810554, "detour-stay"))

    def test_a_failing_partner_service_falls_back_quietly(self):
        env = {"AVIASALES_MARKER": "810554", "TRAVELPAYOUTS_TOKEN": "t", "TRAVELPAYOUTS_TRS": "123"}
        failed = {"result": {"links": [{"code": "failed", "message": "trs is not subscribed for brand.", "partner_url": ""}]}}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch("urllib.request.urlopen",
                                                                      lambda *a, **k: io.BytesIO(json.dumps(failed).encode())):
            url = "https://www.aviasales.com/search/DXB2312MAD1"
            self.assertEqual(links.with_tracking(url, "flight"), (url + "?marker=810554", "marker"))
            self.assertEqual(links.with_tracking("https://www.booking.com/x", "stay"), ("https://www.booking.com/x", "none"))


class LinkApi(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "l.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        from server.app import app
        cls.client = TestClient(app)
        cls.soon = (date.today() + timedelta(days=20)).isoformat()
        cls.back = (date.today() + timedelta(days=27)).isoformat()

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def test_flight_link(self):
        with mock.patch.dict(os.environ, {"AVIASALES_MARKER": "810554"}, clear=True):
            res = self.client.get("/api/book/flight", params={"origin": "Dubai", "destination": "Madrid", "depart": self.soon,
                                                              "return": self.back, "adults": 2}).json()
        d, r = date.fromisoformat(self.soon), date.fromisoformat(self.back)
        self.assertEqual(res["url"], f"https://www.aviasales.com/search/DXB{d:%d%m}MAD{r:%d%m}2?marker=810554")
        self.assertEqual((res["tracking"], res["assumed_date"]), ("marker", False))

    def test_a_missing_date_is_assumed_and_says_so(self):
        res = self.client.get("/api/book/flight", params={"origin": "Spain", "destination": "Rome"}).json()
        self.assertTrue(res["assumed_date"])
        self.assertIn("/search/MAD", res["url"])

    def test_bad_flight_requests(self):
        for params in ({"origin": "Atlantis", "destination": "Rome"}, {"origin": "Madrid", "destination": "Madrid"},
                       {"origin": "Spain", "destination": "Madrid"}, {"origin": "Dubai", "destination": "Rome", "adults": 0}):
            self.assertIn(self.client.get("/api/book/flight", params=params).status_code, (400, 422), str(params))

    def test_stay_link(self):
        res = self.client.get("/api/book/stay", params={"city": "Lisbon", "checkin": self.soon, "checkout": self.back,
                                                        "adults": 3}).json()
        self.assertTrue(res["url"].startswith("https://www.booking.com/searchresults.html?ss=Lisbon"))
        self.assertIn("group_adults=3", res["url"])
        self.assertEqual(self.client.get("/api/book/stay", params={"city": "Atlantis"}).status_code, 400)

    def test_stay_link_can_be_narrowed_to_an_area_of_the_city(self):
        res = self.client.get("/api/book/stay", params={"city": "Lisbon", "area": "Alfama <>", "checkin": self.soon, "checkout": self.back}).json()
        self.assertIn("ss=Alfama%2C%20Lisbon&", res["url"])
        self.assertNotIn("%3C", res["url"])
        plain = self.client.get("/api/book/stay", params={"city": "Lisbon", "area": "   ", "checkin": self.soon, "checkout": self.back}).json()
        self.assertIn("ss=Lisbon&", plain["url"])
        self.assertEqual(self.client.get("/api/book/stay", params={"city": "Lisbon", "area": "x" * 61}).status_code, 422)


if __name__ == "__main__":
    unittest.main()


class TrackerLinks(unittest.TestCase):
    def test_tracker_fare_link_is_a_round_trip_for_everyone(self):
        from server.codes import search_link
        self.assertEqual(search_link("LON", "MAD", "2030-04-10", "2030-04-14", 2), "https://www.aviasales.com/search/LON1004MAD14042")
        self.assertEqual(search_link("LON", "MAD", "2030-04-10"), "https://www.aviasales.com/search/LON1004MAD1")
