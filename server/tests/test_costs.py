"""The trip cost: the price-level model, the visa fees and the per-person breakdown. Every number is worked out by hand."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import costs, db, seed


def line(result, key):
    return next(l for l in result["lines"] if l["key"] == key)


class ModelTests(unittest.TestCase):
    def test_daily_costs_follow_the_price_level(self):
        # Spain, level 110.7: stay 6 + 0.25 x 110.7 = 33.7, food 5 + 0.22 x 110.7 = 29.4, transport 2 + 0.06 x 110.7 = 8.6
        es = costs.daily_costs("ES")
        self.assertEqual((es["stay"], es["food"], es["transport"], es["index_known"]), (34, 29, 9, True))
        # Azerbaijan, level 42.6: 16.65, 14.37, 4.56
        az = costs.daily_costs("AZ")
        self.assertEqual((az["stay"], az["food"], az["transport"]), (17, 14, 5))
        self.assertLess(costs.daily_costs("EG")["stay"], es["stay"])
        self.assertLess(es["stay"], costs.daily_costs("DK")["stay"])

    def test_a_country_without_data_gets_the_world_average_and_says_so(self):
        x = costs.daily_costs("ZZ")   # level 100: 31, 27, 8
        self.assertEqual((x["stay"], x["food"], x["transport"], x["index_known"]), (31, 27, 8, False))

    def test_the_price_levels_cover_the_world_and_keep_the_old_values(self):
        self.assertGreaterEqual(len(costs.PRICE_LEVEL), 189)
        self.assertTrue(all(isinstance(v, float) and 20 < v < 200 for v in costs.PRICE_LEVEL.values()))
        for code, level in {"AE": 101.9, "TR": 48.6, "GB": 140.5, "JP": 142.5, "KE": 61.2, "US": 158.5, "IN": 44.4}.items():
            self.assertEqual(costs.PRICE_LEVEL[code], level, code)       # the values read on 2026-11-24 did not change
        self.assertGreater(costs.PRICE_LEVEL["CH"], costs.PRICE_LEVEL["ES"])
        self.assertLess(costs.PRICE_LEVEL["NP"], costs.PRICE_LEVEL["ES"])

    def test_a_trip_to_a_country_without_a_price_level_is_not_priced_and_says_so(self):
        out = costs.breakdown([{"country": "ZZ", "name": "Nowhere", "nights": 3}], {"eur": 100, "basis": "estimate"})
        for key in ("stay", "food", "transport"):
            self.assertEqual((line(out, key)["eur"], line(out, key)["basis"]), (None, "unknown"))
            self.assertIn("Nowhere", line(out, key)["detail"])
        self.assertEqual(out["total_eur"], 100)                           # nothing is guessed into the total
        self.assertFalse(out["complete"])
        self.assertIn("Stay, food and transport in Nowhere", out["unpriced"])

    def test_one_unpriced_stop_makes_the_others_a_minimum(self):
        out = costs.breakdown([{"country": "ES", "name": "Madrid", "nights": 2}, {"country": "ZZ", "name": "Nowhere", "nights": 3}])
        self.assertEqual((line(out, "stay")["eur"], line(out, "stay").get("partial")), (34 * 2, True))
        self.assertIn("not priced: Nowhere", line(out, "stay")["detail"])
        self.assertFalse(out["complete"])

    def test_visa_fee_cases(self):
        self.assertEqual((costs.visa_fee("ES", "F")["eur"], costs.visa_fee("ES", "F")["basis"]), (0.0, "none"))
        self.assertEqual(costs.visa_fee("ES", "S")["eur"], 0.0)
        self.assertIsNone(costs.visa_fee("ES", "X")["eur"])
        uk = costs.visa_fee("GB", "A")   # 20 pounds at 0.85 pounds to the euro
        self.assertAlmostEqual(uk["eur"], 20 / 0.85)
        self.assertEqual((uk["basis"], uk["currency"], uk["checked"]), ("published", "GBP", costs.FEES_CHECKED))
        self.assertIn("gov.uk", uk["source"])
        self.assertEqual(costs.visa_fee("ES", "R")["eur"], 90.0)   # Schengen visa
        self.assertAlmostEqual(costs.visa_fee("JP", "R")["eur"], 15000 / 165)
        none = costs.visa_fee("TH", "E")   # a fee nobody checked is not guessed
        self.assertEqual((none["eur"], none["basis"]), (None, "unknown"))
        self.assertIn("not priced", none["detail"])
        self.assertEqual(costs.visa_fee("ES", None)["basis"], "unknown")

    def test_schengen_visa_is_charged_once_for_a_trip(self):
        one = costs.traveller_visa(["ES", "FR", "IT"], {"ES": "R", "FR": "R", "IT": "R"})
        self.assertEqual((one["eur"], len(one["items"]), one["unpriced"]), (90.0, 1, []))
        two = costs.traveller_visa(["ES", "GB"], {"ES": "R", "GB": "R"})   # 90 euros, then 135 pounds at 0.85
        self.assertAlmostEqual(two["eur"], 90 + 135 / 0.85)

    def test_every_fee_has_a_source_and_a_check_date(self):
        for key, fee in costs.VISA_FEES.items():
            self.assertTrue(fee["source"].startswith("https://"), key)
            self.assertEqual(fee["checked"], costs.FEES_CHECKED)
            self.assertIn(fee["currency"], costs.PER_EURO)


class BreakdownTests(unittest.TestCase):
    BAKU = [{"country": "AZ", "name": "Baku", "nights": 5}]

    def test_a_complete_trip(self):
        flight = {"eur": 540, "basis": "live", "source": "Google Flights", "checked_at": "2026-11-24T10:00:00+00:00"}
        out = costs.breakdown(self.BAKU, flight, [{"name": "Gon", "statuses": {"AZ": "E"}}])
        self.assertEqual((line(out, "flights")["eur"], line(out, "flights")["basis"]), (540, "live"))
        self.assertEqual((line(out, "stay")["eur"], line(out, "stay")["basis"]), (85, "estimate"))        # 17 x 5
        self.assertEqual(line(out, "stay")["detail"], "€17 × 5 nights")
        self.assertEqual(line(out, "food")["eur"], 70)                                                     # 14 x 5
        self.assertEqual(line(out, "transport")["eur"], 25)                                                # 5 x 5
        self.assertEqual((line(out, "visa")["eur"], line(out, "visa")["basis"]), (23, "published"))        # 25 dollars at 1.08
        self.assertEqual(out["total_eur"], 540 + 85 + 70 + 25 + 23)
        self.assertEqual((out["complete"], out["unpriced"], out["nights"]), (True, [], 5))

    def test_without_passports_the_visa_line_says_it_is_not_included(self):
        out = costs.breakdown(self.BAKU, {"eur": 500, "basis": "cached"})
        self.assertEqual((line(out, "visa")["eur"], line(out, "visa")["basis"]), (None, "unknown"))
        self.assertEqual(out["total_eur"], 500 + 85 + 70 + 25)    # the missing line is left out, not counted as zero
        self.assertFalse(out["complete"])
        self.assertIn("Visa", out["unpriced"])

    def test_without_a_flight_or_nights(self):
        out = costs.breakdown(self.BAKU, None)
        self.assertEqual(line(out, "flights")["basis"], "unknown")
        one_way = costs.breakdown([{"country": "AZ", "name": "Baku", "nights": 0}], {"eur": 200, "basis": "live"})
        self.assertIsNone(line(one_way, "stay")["eur"])
        self.assertEqual(one_way["total_eur"], 200)

    def test_an_unpriced_visa_fee_is_named_and_not_guessed(self):
        out = costs.breakdown([{"country": "TH", "name": "Bangkok", "nights": 3}], {"eur": 600, "basis": "estimate"},
                              [{"statuses": {"TH": "E"}}])
        self.assertEqual((line(out, "visa")["eur"], line(out, "visa")["basis"]), (None, "unknown"))
        self.assertEqual(out["unpriced"], ["Visa fee for Bangkok"])
        self.assertFalse(out["complete"])

    def test_the_visa_line_is_the_average_over_travellers(self):
        gb = [{"country": "GB", "name": "London", "nights": 3}]
        out = costs.breakdown(gb, None, [{"statuses": {"GB": "F"}}, {"statuses": {"GB": "R"}}])
        self.assertEqual(line(out, "visa")["eur"], round(135 / 0.85 / 2))   # (0 + 158.8) / 2 = 79
        self.assertEqual([t["eur"] for t in out["travellers"]][0], 0.0)

    def test_everyone_visa_free(self):
        out = costs.breakdown([{"country": "ES", "name": "Madrid", "nights": 2}], None, [{"statuses": {"ES": "F"}}, {"statuses": {"ES": "S"}}])
        self.assertEqual((line(out, "visa")["eur"], line(out, "visa")["basis"]), (0, "none"))

    def test_a_partly_priced_visa_line_is_a_minimum(self):
        es = [{"country": "ES", "name": "Madrid", "nights": 2}]
        out = costs.breakdown(es, None, [{"statuses": {"ES": "R"}}, {"statuses": {"ES": None}}])
        visa = line(out, "visa")
        self.assertEqual((visa["eur"], visa.get("partial")), (45, True))   # 90 for one of two travellers
        self.assertFalse(out["complete"])

    def test_two_stops_use_each_countrys_prices(self):
        stops = [{"country": "ES", "name": "Madrid", "nights": 2}, {"country": "AZ", "name": "Baku", "nights": 3}]
        out = costs.breakdown(stops, None)
        self.assertEqual(line(out, "stay")["eur"], 34 * 2 + 17 * 3)
        self.assertEqual(line(out, "stay")["detail"], "5 nights across 2 places")


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "test.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        cls.countries = [r["country_code"] for r in conn.execute("SELECT DISTINCT country_code FROM places WHERE is_destination = 1")]
        conn.close()
        from server.app import app
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def test_every_destination_country_has_a_price_level(self):
        missing = [c for c in self.countries if c not in costs.PRICE_LEVEL]
        self.assertEqual(missing, [], "a new destination would silently get the world average")

    def test_fares_carry_the_modelled_costs(self):
        body = self.client.get("/api/fares", params={"origin": "Dubai", "nights": 5}).json()
        baku = body["fares"]["Baku"]
        self.assertEqual((baku["stay"], baku["food"], baku["transport"]), (17, 14, 5))
        self.assertEqual(body["costs"]["basis"], "estimate")
        self.assertLess(body["fares"]["Cairo"]["stay"], body["fares"]["Copenhagen"]["stay"])

    def test_trip_cost_with_visa_fees_for_a_mixed_group(self):
        body = {"stops": [{"name": "Berlin", "nights": 3}],
                "flight": {"eur": 400, "basis": "cached", "checked_at": "2026-11-20T10:00:00+00:00"},
                "travellers": [{"name": "Gon", "passports": ["Spain"], "origin": "Spain"},
                               {"name": "Omar", "passports": ["EG"], "origin": "Egypt"}]}
        res = self.client.post("/api/trip-cost", json=body)
        self.assertEqual(res.status_code, 200, res.text)
        out = res.json()
        # Germany, level 131.6: stay 38.9 -> 39, food 33.95 -> 34, transport 9.9 -> 10
        self.assertEqual([line(out, k)["eur"] for k in ("flights", "stay", "food", "transport")], [400, 117, 102, 30])
        visa = line(out, "visa")
        self.assertEqual((visa["eur"], visa["basis"]), (45, "published"))    # Spanish passport free, Egyptian pays 90
        omar = next(t for t in out["travellers"] if t["name"] == "Omar")
        self.assertEqual((omar["eur"], omar["items"][0]["currency"]), (90.0, "EUR"))
        self.assertIn("auswaertiges-amt.de", omar["items"][0]["source"])
        self.assertEqual(out["total_eur"], 400 + 117 + 102 + 30 + 45)
        self.assertTrue(out["complete"])

    def test_trip_cost_without_passports_leaves_visa_out(self):
        out = self.client.post("/api/trip-cost", json={"stops": [{"name": "Baku", "nights": 5}], "flight": {"eur": 540, "basis": "live"},
                                                      "travellers": [{"name": "You", "passports": [], "origin": "Dubai"}]}).json()
        self.assertEqual(line(out, "visa")["basis"], "unknown")
        self.assertEqual(out["total_eur"], 540 + 85 + 70 + 25)

    def test_trip_cost_bad_input(self):
        self.assertEqual(self.client.post("/api/trip-cost", json={"stops": [{"name": "Nowhere", "nights": 2}]}).status_code, 400)
        bad = {"stops": [{"name": "Baku", "nights": 2}], "travellers": [{"passports": ["Narnia"], "origin": "Dubai"}]}
        self.assertEqual(self.client.post("/api/trip-cost", json=bad).status_code, 400)
        self.assertEqual(self.client.post("/api/trip-cost", json={"stops": []}).status_code, 422)
        self.assertEqual(self.client.post("/api/trip-cost", json={"stops": [{"name": "Baku", "nights": 99}]}).status_code, 422)


if __name__ == "__main__":
    unittest.main()
