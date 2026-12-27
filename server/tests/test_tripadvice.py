import json
import unittest

from server import tripadvice

TRIP = {"title": "Spain for Easter", "destination": "Spain", "country": "Spain", "start": "2027-04-01", "end": "2027-04-05",
        "stops": [{"name": "Madrid", "nights": 2}, {"name": "Granada", "nights": 2}],
        "days": [{"title": "Old Madrid", "items": ["Royal Palace"]}], "places": ["Prado Museum"],
        "liked": [{"title": "Tapas and flamenco", "lines": ["Madrid: tapas on Cava Baja", "Granada: flamenco in Sacromonte"]}]}


class Picks(unittest.TestCase):
    def test_checked_and_nothing_the_trip_has(self):
        seen = {}

        def call(messages, **kw):
            seen["text"] = messages[0]["content"]
            return json.dumps({"line": "Late nights, small plates.", "picks": [
                {"name": "Cava Baja tapas crawl", "place": "Madrid, Spain", "kind": "food", "part": "night", "why": "You liked tapas."},
                {"name": "Royal Palace", "place": "Madrid", "kind": "sight", "part": "Morning"},          # already on a day
                {"name": "prado museum", "place": "Madrid", "kind": "museum"},                            # already saved
                {"name": "Sacromonte caves", "place": "granada", "kind": "spaceship", "part": "Dawn"},
                {"name": "Cava Baja tapas crawl", "place": "Madrid", "kind": "food"},                     # twice
            ]})
        got = tripadvice.picks(TRIP, call=call)
        self.assertEqual(got["line"], "Late nights, small plates.")
        self.assertEqual([p["name"] for p in got["picks"]], ["Cava Baja tapas crawl", "Sacromonte caves"])
        self.assertEqual(got["picks"][0]["place"], "Madrid")
        self.assertEqual(got["picks"][0]["part"], "Night")
        self.assertEqual(got["picks"][1], {"name": "Sacromonte caves", "place": "Granada", "kind": "sight", "why": "", "part": "Afternoon"})
        self.assertIn("flamenco in Sacromonte", seen["text"])

    def test_needs_something_liked(self):
        with self.assertRaises(ValueError):
            tripadvice.picks({**TRIP, "liked": [], "places": []}, call=lambda m, **k: "{}")

    def test_no_usable_answer(self):
        with self.assertRaises(tripadvice.NoAdvice):
            tripadvice.picks(TRIP, call=lambda m, **k: '{"picks": [{"name": "Royal Palace"}]}')


class Advice(unittest.TestCase):
    def test_tips_and_picks(self):
        got = tripadvice.advice(TRIP, call=lambda m, **k: json.dumps({
            "tips": [{"kind": "booking", "title": "Alhambra tickets", "text": "Book them weeks ahead."}, {"kind": "x", "text": "Dinner is late."}, {"kind": "money"}],
            "picks": [{"name": "Mercado de San Miguel", "place": "Madrid", "kind": "market", "why": "Snacks."}]}))
        self.assertEqual([t["kind"] for t in got["tips"]], ["booking", "culture"])
        self.assertEqual(got["tips"][1]["title"], "Good to know")
        self.assertEqual(got["picks"][0]["name"], "Mercado de San Miguel")
        self.assertNotIn("part", got["picks"][0])

    def test_nothing(self):
        with self.assertRaises(tripadvice.NoAdvice):
            tripadvice.advice(TRIP, call=lambda m, **k: '{"tips": [], "picks": []}')


class Endpoint(unittest.TestCase):
    def test_picks_need_likes(self):
        from fastapi.testclient import TestClient
        from server.app import app
        r = TestClient(app).post("/api/trip/picks", json={"destination": "Spain"})
        self.assertEqual(r.status_code, 400)


if __name__ == "__main__":
    unittest.main()


class Arrange(unittest.TestCase):
    REQ = {"destination": "Spain", "stops": [{"name": "Madrid", "nights": 2}, {"name": "Granada", "nights": 2}],
           "days": [{"title": "Museums", "stop": "Madrid", "items": ["Prado Museum"]}, {"title": "Alhambra", "stop": "Granada", "items": []}],
           "things": [{"name": "Casa Morales", "place": "Seville", "kind": "food"}, {"name": "Mirador de San Nicolás", "place": "Granada", "kind": "view"}]}

    def test_only_real_days_and_things_once(self):
        answer = json.dumps({"placed": [{"n": 2, "day": 2, "when": "night", "why": "sunset over the Alhambra"}, {"n": 2, "day": 1, "when": "Morning"},
                                        {"n": 9, "day": 1}, {"n": 1, "day": 7}, {"n": "x"}]})
        seen = {}
        out = tripadvice.arrange(self.REQ, call=lambda msgs, **kw: seen.update(text=msgs[0]["content"]) or answer)
        self.assertEqual(out["placed"], [{"n": 2, "day": 2, "when": "Night", "why": "sunset over the Alhambra"}])
        self.assertIn("Day 2 in Granada", seen["text"])
        self.assertIn("2. Mirador de San Nicolás (view), in Granada", seen["text"])

    def test_nothing_placed_is_no_advice(self):
        with self.assertRaises(tripadvice.NoAdvice):
            tripadvice.arrange(self.REQ, call=lambda *a, **kw: '{"placed": []}')
        with self.assertRaises(ValueError):
            tripadvice.arrange({**self.REQ, "things": []}, call=lambda *a, **kw: "{}")

    def test_picks_keep_the_wikipedia_page(self):
        answer = json.dumps({"line": "x", "picks": [{"name": "Cava Baja tapas crawl", "place": "Madrid", "kind": "food", "part": "Night", "why": "y", "wiki": "Calle de la Cava Baja"}]})
        out = tripadvice.picks({**self.REQ, "liked": [{"title": "Tapas", "lines": ["Casa Morales"]}]}, call=lambda *a, **kw: answer)
        self.assertEqual(out["picks"][0]["wiki"], "Calle de la Cava Baja")
