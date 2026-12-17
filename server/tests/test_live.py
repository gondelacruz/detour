import os
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import app as app_module, codes, db, live, seed

# An answer shaped like SerpApi's Google Flights documentation: a direct flight and one with a stop and an overnight arrival
DIRECT = {
    "flights": [{"departure_airport": {"name": "Dubai International Airport", "id": "DXB", "time": "2026-12-23 08:15"},
                 "arrival_airport": {"name": "Heydar Aliyev International Airport", "id": "GYD", "time": "2026-12-23 11:50"},
                 "duration": 215, "airline": "flydubai", "flight_number": "FZ 153", "airplane": "Boeing 737",
                 "travel_class": "Economy", "legroom": "30 in", "extensions": ["Wi-Fi for a fee", "Carbon emissions estimate: 150 kg"]}],
    "total_duration": 215, "carbon_emissions": {"this_flight": 150000}, "price": 342, "type": "Round trip",
    "departure_token": "tok1",
}
ONE_STOP = {
    "flights": [{"departure_airport": {"name": "Dubai International Airport", "id": "DXB", "time": "2026-12-23 21:40"},
                 "arrival_airport": {"name": "Istanbul Airport", "id": "IST", "time": "2026-12-24 01:50"},
                 "duration": 250, "airline": "Turkish Airlines", "flight_number": "TK 761", "extensions": ["In-seat power"]},
                {"departure_airport": {"name": "Istanbul Airport", "id": "IST", "time": "2026-12-24 04:10"},
                 "arrival_airport": {"name": "Heydar Aliyev International Airport", "id": "GYD", "time": "2026-12-24 07:20"},
                 "duration": 190, "airline": "AZAL", "flight_number": "J2 118"}],
    "layovers": [{"duration": 140, "name": "Istanbul Airport", "id": "IST"}],
    "total_duration": 580, "price": 301,
}
ANSWER = {"best_flights": [DIRECT], "other_flights": [ONE_STOP],
          "price_insights": {"lowest_price": 301, "price_level": "high", "typical_price_range": [240, 310]}}


class Parse(unittest.TestCase):
    def test_options_and_times(self):
        res = live.parse(ANSWER)
        direct, stop = res["options"]
        self.assertEqual((direct["price"], direct["carrier"], direct["stops"], direct["minutes"]), (342, "flydubai", 0, 215))
        self.assertEqual((direct["depart"], direct["arrive"]), (8 * 60 + 15, 11 * 60 + 50))
        self.assertEqual(direct["segments"][0]["number"], "FZ 153")
        self.assertTrue(direct["best"])
        self.assertEqual(direct["co2_kg"], 150)
        self.assertIn("Wi-Fi for a fee", direct["details"])
        self.assertFalse(any("Carbon" in d for d in direct["details"]))   # shown on its own line
        # A stop, an overnight arrival (minutes past midnight of the first day) and the wait
        self.assertEqual((stop["stops"], stop["hubs"], stop["carrier"]), (1, ["IST"], "Turkish Airlines + AZAL"))
        self.assertEqual(stop["arrive"], 24 * 60 + 7 * 60 + 20)
        self.assertEqual((stop["segments"][0]["layover"], stop["segments"][1]["layover"]), (140, 0))
        self.assertEqual(res["insights"], {"level": "high", "lowest": 301, "typical_low": 240, "typical_high": 310, "history": []})

    def test_empty_and_errors(self):
        self.assertEqual(live.parse({"best_flights": [], "other_flights": []})["options"], [])
        self.assertEqual(live.parse({"error": "Google Flights hasn't returned any results for this query."})["options"], [])
        with self.assertRaises(live.Upstream):
            live.parse({"error": "Invalid API key. Your API key should be here: https://serpapi.com/manage-api-key"})
        with self.assertRaises(live.Upstream):
            live.parse("nonsense")

    def test_broken_options_are_skipped_and_duplicates_dropped(self):
        bad = {"flights": [{"departure_airport": {"time": "not a time"}}], "price": 10}
        no_price = {k: v for k, v in DIRECT.items() if k != "price"}
        res = live.parse({"best_flights": [DIRECT, bad, no_price], "other_flights": [DIRECT]})
        self.assertEqual(len(res["options"]), 1)

    def test_metro_codes_become_airports(self):
        self.assertEqual(codes.airport_ids("LON"), "LHR,LGW,STN,LTN,LCY")
        self.assertEqual(codes.airport_ids("DXB"), "DXB")
        self.assertEqual(codes.airport_ids("BAK"), "GYD")
        # Everything else we send must already be a three-letter airport code
        for code in codes.PLACE_CODES.values():
            for airport in codes.airport_ids(code).split(","):
                self.assertRegex(airport, r"^[A-Z]{3}$")


class Search(unittest.TestCase):
    def setUp(self):
        live._cache.clear()
        self.tmp = tempfile.TemporaryDirectory()
        self.patch = mock.patch.object(db, "DB_PATH", Path(self.tmp.name) / "s.db")
        self.patch.start()
        self.conn = db.connect()
        seed.seed(self.conn)
        self.soon = date.today() + timedelta(days=20)
        self.back = date.today() + timedelta(days=27)
        self.calls = []

    def tearDown(self):
        self.conn.close()
        self.patch.stop()
        self.tmp.cleanup()

    def fetcher(self, params):
        self.calls.append(params)
        return ANSWER

    def test_asks_for_one_adult_in_euros(self):
        live.search(self.conn, "DXB", "GYD", self.soon, self.back, fetcher=self.fetcher)
        live.search(self.conn, "DXB", "GYD", self.soon, None, fetcher=self.fetcher)
        round_trip, one_way = self.calls
        self.assertEqual((round_trip["type"], round_trip["adults"], round_trip["currency"]), (1, 1, "EUR"))
        self.assertEqual(round_trip["return_date"], self.back.isoformat())
        self.assertEqual((one_way["type"], "return_date" in one_way), (2, False))
        self.assertEqual((round_trip["departure_id"], round_trip["arrival_id"]), ("DXB", "GYD"))

    def test_same_search_is_reused_then_paid_for_again_later(self):
        first = live.search(self.conn, "DXB", "GYD", self.soon, self.back, now=1000, fetcher=self.fetcher)
        again = live.search(self.conn, "DXB", "GYD", self.soon, self.back, now=1000 + 600, fetcher=self.fetcher)
        self.assertEqual((first["cached"], again["cached"], len(self.calls)), (False, True, 1))
        self.assertEqual(again["checked_at"], first["checked_at"])
        live.search(self.conn, "DXB", "GYD", self.soon, self.back, now=1000 + 16 * 60, fetcher=self.fetcher)
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(live.spent_this_month(self.conn), 2)          # only real searches are counted

    def test_monthly_budget_stops_searches(self):
        with mock.patch.dict(os.environ, {"SERPAPI_MONTHLY_LIMIT": "2"}):
            live.search(self.conn, "DXB", "GYD", self.soon, None, fetcher=self.fetcher)
            live.search(self.conn, "DXB", "IST", self.soon, None, fetcher=self.fetcher)
            with self.assertRaises(live.OverBudget):
                live.search(self.conn, "DXB", "CAI", self.soon, None, fetcher=self.fetcher)
            live.search(self.conn, "DXB", "GYD", self.soon, None, fetcher=self.fetcher)   # a cached one is still free
        self.assertEqual(len(self.calls), 2)

    def test_a_failed_search_costs_nothing(self):
        def broken(params):
            raise live.Upstream("down")
        with self.assertRaises(live.Upstream):
            live.search(self.conn, "DXB", "GYD", self.soon, None, fetcher=broken)
        self.assertEqual(live.spent_this_month(self.conn), 0)

    def test_without_a_key_nothing_is_called(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(live.NotConfigured):
                live.search(self.conn, "DXB", "GYD", self.soon, None)


    def test_empty_answer_for_several_airports_is_asked_again_with_the_main_ones(self):
        asked = []

        def fetcher(params):
            asked.append((params["departure_id"], params["arrival_id"]))
            return {"best_flights": []} if len(asked) == 1 else {"best_flights": [{"price": 500, "flights": [
                {"departure_airport": {"id": "MAD", "time": "2027-05-01 10:00"}, "arrival_airport": {"id": "SYD", "time": "2027-05-02 22:00"},
                 "duration": 1500, "airline": "Qantas", "flight_number": "QF 1"}]}]}

        found = live.search(self.conn, "MAD", "SYD,WSI", date(2027, 5, 1), date(2027, 5, 10), fetcher=fetcher, now=1.0)
        assert asked == [("MAD", "SYD,WSI"), ("MAD", "SYD")]
        assert found["options"][0]["price"] == 500

class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "a.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        cls.client = TestClient(app_module.app)
        cls.depart = (date.today() + timedelta(days=20)).isoformat()
        cls.back = (date.today() + timedelta(days=27)).isoformat()

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def setUp(self):
        live._cache.clear()
        app_module._live_hits.clear()

    def get(self, **params):
        base = {"origin": "Dubai", "destination": "Baku", "depart": self.depart}
        return self.client.get("/api/flights/live", params={**base, **params})

    def test_live_flights(self):
        with mock.patch.dict(os.environ, {"SERPAPI_KEY": "k"}), mock.patch.object(live, "fetch", return_value=ANSWER) as fetch:
            res = self.get(**{"return": self.back})
        body = res.json()
        self.assertEqual(res.status_code, 200)
        self.assertEqual((body["source"], body["currency"], body["per"]), ("live", "EUR", "adult"))
        self.assertEqual(body["options"][0]["price"], 342)
        self.assertEqual(body["return"], self.back)
        self.assertTrue(body["options"][0]["google_url"].startswith("https://www.google.com/travel/flights/search?tfs="))
        sent = fetch.call_args[0][0]
        self.assertEqual((sent["departure_id"], sent["arrival_id"]), ("DXB,DWC", "GYD"))   # every airport of Dubai; Aviasales says BAK (a city), Google wants the airport

    def test_not_configured_is_a_clear_503(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            res = self.get()
        self.assertEqual((res.status_code, res.json()["detail"]["code"]), (503, "not_configured"))

    def test_bad_requests(self):
        with mock.patch.dict(os.environ, {"SERPAPI_KEY": "k"}):
            self.assertEqual(self.get(depart="2001-01-01").status_code, 400)
            self.assertEqual(self.get(depart="soon").status_code, 400)
            self.assertEqual(self.get(**{"return": self.depart}).status_code, 400)
            self.assertEqual(self.get(destination="Atlantis").status_code, 400)
            self.assertEqual(self.get(destination="Dubai").status_code, 400)

    def test_one_visitor_cannot_drain_the_budget(self):
        with mock.patch.dict(os.environ, {"SERPAPI_KEY": "k"}), mock.patch.object(live, "fetch", return_value=ANSWER), \
                mock.patch.object(app_module, "LIVE_PER_HOUR", 2):
            codes_seen = [self.get().status_code for _ in range(3)]
        self.assertEqual(codes_seen, [200, 200, 429])

    def test_upstream_trouble_and_budget_are_reported(self):
        with mock.patch.dict(os.environ, {"SERPAPI_KEY": "k"}):
            with mock.patch.object(live, "fetch", side_effect=live.Upstream("down")):
                res = self.get()
            self.assertEqual((res.status_code, res.json()["detail"]["code"]), (502, "upstream"))
            with mock.patch.dict(os.environ, {"SERPAPI_MONTHLY_LIMIT": "0"}):
                res = self.get()
            self.assertEqual((res.status_code, res.json()["detail"]["code"]), (429, "budget"))

    def test_health_says_whether_live_prices_are_on(self):
        with mock.patch.dict(os.environ, {"SERPAPI_KEY": "k"}):
            self.assertTrue(self.client.get("/api/health").json()["live_prices"])
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertFalse(self.client.get("/api/health").json()["live_prices"])


if __name__ == "__main__":
    unittest.main()
