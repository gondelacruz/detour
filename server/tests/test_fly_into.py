import json
import unittest

from server import db, fly_into, flightwatch, seed, tracking, auth


class FlyInto(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = db.memory()
        db.create_schema(cls.conn)
        seed.seed(cls.conn)
        fly_into._answers.clear()

    def test_without_the_ai_the_best_known_place(self):
        got = fly_into.choose(self.conn, "Morocco", ["London"], use_ai=False)
        self.assertEqual(got["country"], "Morocco")
        self.assertEqual(got["city"], "Marrakech")
        self.assertEqual(got["by"], "rules")
        self.assertTrue(got["why"])
        self.assertGreater(len(got["options"]), 1)
        self.assertNotIn("Marrakech", [o["city"] for o in got["options"][1:]])

    def test_a_place_the_plan_goes_to_wins(self):
        got = fly_into.choose(self.conn, "Morocco", ["London"], context="Eid in Morocco: Fes, Chefchaouen and Tangier", use_ai=False)
        self.assertEqual(got["city"], "Tangier")
        self.assertIn("plan", got["why"])

    def test_the_ai_picks_from_the_list_only(self):
        asked = []
        def call(messages):
            asked.append(messages[0]["content"])
            return json.dumps({"city": "Casablanca", "why": "Most flights from London land there.", "others": ["Rabat", "Nowhere"]})
        got = fly_into.choose(self.conn, "Morocco", ["London"], "2027-03", "Eid with family", use_ai=True, call=call)
        self.assertEqual((got["city"], got["by"]), ("Casablanca", "ai"))
        self.assertEqual(got["options"][1]["city"], "Rabat")
        self.assertIn("Eid with family", asked[0])
        # A city not in the list is not taken
        bad = fly_into.choose(self.conn, "Morocco", ["Paris"], use_ai=True, call=lambda m: json.dumps({"city": "Atlantis"}))
        self.assertEqual(bad["by"], "rules")

    def test_unknown_country(self):
        with self.assertRaisesRegex(ValueError, "does not know"):
            fly_into.choose(self.conn, "Narnia", [], use_ai=False)

    def test_watches_and_routes_take_a_country(self):
        from datetime import date, timedelta
        today = date(2027, 1, 10)
        spec = {"passengers": [{"name": "", "from": "London"}], "destination": "Morocco",
                "dates": {"mode": "set", "depart": (today + timedelta(days=40)).isoformat(), "return": None}}
        s = flightwatch.clean_spec(self.conn, spec, today)
        self.assertEqual(s["destination"], "Marrakech")
        user = auth.create_user(self.conn, "f@example.com", "F", "password123")
        month = (date.today().replace(day=1) + timedelta(days=40)).strftime("%Y-%m")
        rid = tracking.add_route(self.conn, user, "London", "Morocco", month)
        dest = self.conn.execute("SELECT p.name FROM tracked_routes r JOIN places p ON p.id = r.destination_id WHERE r.id = ?", (rid,)).fetchone()
        self.assertEqual(dest["name"], "Marrakech")


if __name__ == "__main__":
    unittest.main()
