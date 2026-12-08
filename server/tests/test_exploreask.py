import unittest
from datetime import date

from server import exploreask
from server.tests.test_airports import seeded


class ExploreAsk(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_month_words(self):
        today = date(2026, 12, 8)
        self.assertEqual(exploreask.month_in("best countries in January", today), 1)
        self.assertEqual(exploreask.month_in("where next month?", today), 1)
        self.assertEqual(exploreask.month_in("somewhere in sept", today), 9)
        self.assertIsNone(exploreask.month_in("where may we go for a beach holiday", today))

    def test_beach_follows_the_season(self):
        winter = exploreask.guide(self.conn, "beach holiday", [], date(2026, 12, 8))
        summer = exploreask.guide(self.conn, "beach holiday in July", [], date(2026, 12, 8))
        self.assertIn("Thailand", winter["countries"])
        self.assertIn("Greece", summer["countries"])
        self.assertEqual(summer["month"], 7)

    def test_countries_advised_against_are_never_suggested(self):
        self.assertEqual(exploreask.clean_countries(self.conn, ["Russia", "Spain", "spain", "Atlantis", "UK"]),
                         ["Spain", "United Kingdom"])

    def test_the_model_answers_first_and_its_countries_are_cleaned(self):
        def call(messages, **kw):
            return '{"say": "Go south.", "countries": ["Syria", "Thailand", "Bali"], "cities": ["Phuket"], "month": 2}'
        got = exploreask.ask(self.conn, "where in February", ["Dubai"], date(2026, 12, 8), call=call)
        self.assertTrue(got["by_ai"])
        self.assertEqual(got["countries"], ["Thailand", "Indonesia"])
        self.assertEqual(got["month"], 2)

    def test_a_failing_model_falls_back_to_the_guide(self):
        def call(messages, **kw):
            raise ValueError("nope")
        got = exploreask.ask(self.conn, "best countries in January", [], date(2026, 12, 8), call=call)
        self.assertFalse(got["by_ai"])
        self.assertTrue(got["countries"])
