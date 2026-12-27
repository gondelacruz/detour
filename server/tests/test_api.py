"""End to end on the real seeded data: seed a temporary database, then call the API."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import db, seed


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.path = Path(cls.tmp.name) / "test.db"
        cls.patch = mock.patch.object(db, "DB_PATH", cls.path)
        cls.patch.start()
        conn = db.connect()
        cls.counts = seed.seed(conn)
        conn.close()
        from server.app import app
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def test_seed_loaded_everything(self):
        self.assertGreater(self.counts["visa_rules"], 30000)
        self.assertEqual(self.counts["places"], 44)
        self.assertTrue(self.client.get("/api/health").json()["seeded"])

    def test_explore_country_lists_cities_and_weather(self):
        from server import climate
        month = lambda v: {"high": v, "low": v - 8, "rain_mm": 40}
        months = [month(10 + i * 2 if i < 6 else 32 - (i - 5) * 2) for i in range(12)]
        with mock.patch.object(climate, "monthly", return_value={"months": months, "fetched_at": "2026-12-01T00:00:00+00:00"}):
            res = self.client.get("/api/explore/country", params={"name": "spain", "month": 7})
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["country"], "Spain")
        self.assertTrue(body["cities"])
        self.assertEqual(len(body["climate"]["best_months"]), 3)
        self.assertEqual(body["climate"]["month"]["name"], "July")

    def test_explore_country_without_weather_still_answers(self):
        from server import climate
        with mock.patch.object(climate, "monthly", side_effect=climate.ClimateError("down")):
            body = self.client.get("/api/explore/country", params={"name": "Spain"}).json()
        self.assertTrue(body["climate"]["rough"])             # a rough guess from the latitude: summer months in Spain
        self.assertEqual(body["climate"]["best_months"], ["May", "June", "September"])
        self.assertTrue(body["cities"])
        self.assertEqual(self.client.get("/api/explore/country", params={"name": "Atlantis"}).status_code, 404)

    def test_explore_country_has_facts_safety_costs_and_a_best_place(self):
        from server import climate
        with mock.patch.object(climate, "monthly", side_effect=climate.ClimateError("down")):
            body = self.client.get("/api/explore/country", params={"name": "Japan"}).json()
            russia = self.client.get("/api/explore/country", params={"name": "Russia"}).json()
        self.assertEqual(body["facts"]["capital"], "Tokyo")
        self.assertEqual(body["safety"]["level"], 0)
        self.assertIn("gov.uk/foreign-travel-advice/japan", body["safety"]["advice_url"])
        self.assertGreater(body["costs"]["stay"], 0)
        self.assertTrue(body["best_place"]["name"])
        self.assertTrue(all("lat" in d for d in body["dots"]))
        self.assertEqual(russia["safety"]["level"], 2)

    def test_explore_ask_marks_countries_without_the_model(self):
        with mock.patch("server.ai_content.configured", return_value=False):
            body = self.client.post("/api/explore/ask", json={"text": "best countries to visit in January", "origins": ["Dubai"]}).json()
        self.assertEqual(body["month"], 1)
        self.assertFalse(body["by_ai"])
        self.assertIn("Thailand", body["countries"])
        self.assertNotIn("United Arab Emirates", body["countries"])     # not home
        self.assertNotIn("Austria", body["countries"][:3])              # far from Dubai, so lower down

    def test_search_real_data(self):
        body = {"travellers": [{"name": "Gon", "passports": ["ES"], "origin": "Dubai"},
                               {"name": "Jose", "passports": ["EC"], "origin": "Madrid"}], "nights": 4}
        res = self.client.post("/api/search", json=body)
        self.assertEqual(res.status_code, 200)
        results = res.json()["results"]
        self.assertGreater(len(results), 5)
        costs = [r["group"]["avg_total_pp_eur"] for r in results]
        self.assertEqual(costs, sorted(costs))
        self.assertTrue(all(r["prices"]["snapshot_at"] for r in results))
        self.assertTrue(all(r["group"]["friction"] != "banned" for r in results))

    def test_ecuadorian_living_in_spain_is_free_in_schengen(self):
        res = self.client.get("/api/visa/EC/FR", params={"residence": "ES"}).json()
        self.assertEqual((res["status"], res["via"]), ("F", "schengen"))

    def test_visa_lookup_has_source_and_date(self):
        res = self.client.get("/api/visa/ES/JP").json()
        self.assertTrue(res["source"] and res["verified_date"])

    def test_fares_for_find_destinations(self):
        body = self.client.get("/api/fares", params={"origin": "Dubai", "nights": 5}).json()
        self.assertNotIn("Dubai", body["fares"])
        self.assertIn("Istanbul", body["fares"])
        self.assertTrue({"flight", "stay", "kind"} <= set(body["fares"]["Istanbul"]))
        self.assertTrue(body["prices"]["is_estimate"] and body["prices"]["snapshot_at"])
        self.assertEqual(self.client.get("/api/fares", params={"origin": "Atlantis"}).status_code, 400)

    def test_layover_prices(self):
        body = self.client.get("/api/layover", params={"origin": "Dubai", "destination": "Madrid"}).json()
        self.assertTrue(body["direct"]["flight"] > 0)
        self.assertIn("Istanbul", body["hubs"])
        self.assertNotIn("Madrid", body["hubs"])
        self.assertNotIn("Dubai", body["hubs"])
        self.assertTrue(body["hubs"]["Istanbul"]["inbound"]["flight"] > 0)
        self.assertEqual(self.client.get("/api/layover", params={"origin": "Atlantis", "destination": "Madrid"}).status_code, 400)

    def test_bad_requests(self):
        self.assertEqual(self.client.post("/api/search", json={"travellers": []}).status_code, 422)
        bad = {"travellers": [{"passports": ["ES"], "origin": "Atlantis"}]}
        self.assertEqual(self.client.post("/api/search", json=bad).status_code, 400)

    def test_site_is_served_but_not_server_code(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        for path in ("/server/app.py", "/.git/config", "/..%2Fserver%2Fapp.py"):
            self.assertNotIn("import", self.client.get(path).text[:300], path)

    def test_installable_app_files(self):
        manifest = self.client.get("/manifest.webmanifest")
        self.assertEqual(manifest.status_code, 200)
        self.assertTrue(manifest.headers["content-type"].startswith("application/manifest+json"))
        self.assertEqual(manifest.json()["scope"], "/")
        for icon in manifest.json()["icons"]:
            self.assertEqual(self.client.get(icon["src"]).status_code, 200, icon["src"])
        # The offline worker: asked for fresh each time, clears what older workers kept, and never keeps the API
        worker = self.client.get("/sw.js")
        self.assertEqual(worker.status_code, 200)
        self.assertEqual(worker.headers["cache-control"], "no-cache")
        self.assertIn("caches.delete", worker.text)
        self.assertIn("'/api/'", worker.text)
        self.assertEqual(self.client.get("/icons/apple-touch-icon.png").status_code, 200)


if __name__ == "__main__":
    unittest.main()
