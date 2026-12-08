import unittest
from datetime import date

from server import dashcards
from server.tests.test_airports import seeded


class DashCards(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def make(self, text):
        return dashcards.make(self.conn, text, "Dubai", today=date(2026, 12, 8), use_ai=False)["card"]

    def test_cheapest_weekend_trip_card(self):
        card = self.make("create a card that has the dates and prices for the cheapest 3 day trip (including weekend) "
                         "from UAE to Madrid within the next 6 months")
        self.assertEqual(card["kind"], "cheapest_dates")
        self.assertEqual(card["params"], {"to": "Madrid", "from": None, "nights": 2, "weekend": True, "months": 6})

    def test_a_destination_a_day_for_the_holiday(self):
        card = self.make("put a destination a day with the price for the next big holiday with pictures")
        self.assertEqual(card["kind"], "holiday_daily")
        self.assertEqual(card["params"]["nights"], 3)

    def test_questions_are_not_cards(self):
        self.assertIsNone(self.make("what is the weather in Rome"))

    def test_the_model_can_only_make_catalogue_cards(self):
        def call(messages, **kw):
            return '{"card": {"kind": "hack", "params": {}}, "say": "x"}'
        got = dashcards.make(self.conn, "add a card with flights to Tokyo", "Dubai", call=call, use_ai=True)
        self.assertFalse(got["by_ai"])                      # the model's card was refused: the reader made it
        self.assertEqual(got["card"]["kind"], "watch")

        def good(messages, **kw):
            return '{"card": {"kind": "cheapest_dates", "title": "Madrid weekends", "params": {"to": "Madrid", "nights": 99, "evil": 1}}, "say": "Done."}'
        got = dashcards.make(self.conn, "anything", "Dubai", call=good, use_ai=True)
        self.assertTrue(got["by_ai"])
        self.assertEqual(got["card"]["params"]["nights"], 3)   # out of range: the default
        self.assertNotIn("evil", got["card"]["params"])

    def test_cheapest_dates_live_and_estimate(self):
        def search(conn, o, d, leave, back):
            return {"options": [{"price": 100 + leave.day, "carrier": "X", "stops": 0, "minutes": 400, "segments": []}]}
        got = dashcards.cheapest_dates(self.conn, "Dubai", "Madrid", 2, True, 2, today=date(2026, 12, 8), search=search)
        self.assertTrue(got["live"])
        self.assertEqual([i["price"] for i in got["items"]], sorted(i["price"] for i in got["items"]))
        for i in got["items"]:
            self.assertIn(date.fromisoformat(i["depart"]).weekday(), (3, 4, 5))   # a 2-night stay over Saturday and Sunday
        est = dashcards.cheapest_dates(self.conn, "Dubai", "Madrid", 2, True, 2, today=date(2026, 12, 8), use_live=False)
        self.assertFalse(est["live"])
        self.assertIn("note", est)
