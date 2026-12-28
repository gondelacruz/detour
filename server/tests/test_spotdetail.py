import json
import unittest
from unittest import mock

from server import ai_content, db, live, spotdetail
from server import places as finder

LISTING = {"place_results": {
    "title": "Pablo Gallego", "place_id": "ChIJ_pablo_gallego_1", "address": "Praza de María Pita 11, A Coruña", "phone": "+34 981 20 88 88",
    "website": "https://pablogallego.com", "menu": {"link": "https://pablogallego.com/carta", "source": "pablogallego.com"},
    "rating": 4.6, "reviews": 2100, "price": "€€€", "type": "Seafood restaurant",
    "operating_hours": {"monday": "Closed", "tuesday": "1–4 PM, 8:30–11:30 PM"},
    "extensions": [{"highlights": ["Great wine list"]}, {"planning": ["Reservations recommended", "Great wine list"]}],
    "user_reviews": {"summary": [{"snippet": "\"The octopus was the best we had in Galicia\""}],
                     "most_relevant": [{"username": "Ana", "rating": 5, "description": "The octopus and the rice with lobster were wonderful, service warm.", "date": "a month ago"},
                                       {"username": "Tom", "rating": 3, "description": "short"}]}}}

WRITTEN = {"summary": "A seafood room on María Pita where reviewers rave about the octopus.", "loved": ["Octopus", "Wine list"], "watch": ["Pricey"],
           "picks": [{"name": "Pulpo á feira", "why": "Tender, with smoked paprika"}], "menu": [{"name": "Arroz con bogavante", "price": "€38", "note": "for two"}],
           "tips": ["Book a table by the window"], "best_time": "weekday lunch", "known": True}


class Listing(unittest.TestCase):
    def test_a_google_maps_listing_read_in_full(self):
        got = finder.parse_place(LISTING)
        self.assertEqual((got["menu"], got["phone"], got["place_id"]), ("https://pablogallego.com/carta", "+34 981 20 88 88", "ChIJ_pablo_gallego_1"))
        self.assertEqual(got["hours"], [["Monday", "Closed"], ["Tuesday", "1–4 PM, 8:30–11:30 PM"]])
        self.assertEqual(got["tags"], ["Great wine list", "Reservations recommended"])
        self.assertEqual([r["name"] for r in got["review_list"]], ["Ana"])        # the two-word review is left out
        self.assertEqual(got["said"], ['"The octopus was the best we had in Galicia"'])

    def test_nothing_found(self):
        self.assertEqual(finder.parse_place({"local_results": []}), {"found": False})


class Detail(unittest.TestCase):
    def setUp(self):
        self.conn = db.memory()
        db.create_schema(self.conn)
        spotdetail._kept.clear()

    def test_the_model_reads_the_reviews_google_gave(self):
        seen = []
        call = lambda messages, **k: seen.append(messages[0]["content"]) or json.dumps(WRITTEN)
        with mock.patch.object(finder, "place", return_value={**finder.parse_place(LISTING), "cached": False}) as asked:
            got = spotdetail.detail(self.conn, {"name": "Pablo Gallego", "city": "A Coruña", "kind": "restaurant", "place_id": "ChIJ_pablo_gallego_1"}, call=call)
        self.assertEqual(asked.call_args.args[4], "ChIJ_pablo_gallego_1")
        self.assertIn("The octopus and the rice with lobster", seen[0])
        self.assertTrue(got["from_reviews"])
        self.assertEqual((got["google"]["menu"], got["menu"][0]["price"], got["picks"][0]["name"]), ("https://pablogallego.com/carta", "€38", "Pulpo á feira"))
        self.assertEqual(spotdetail.kept(self.conn, "pablo gallego", "a coruña")["summary"], WRITTEN["summary"])

    def test_a_place_the_model_does_not_know_gets_no_made_up_dishes(self):
        with mock.patch.object(finder, "place", side_effect=live.NotConfigured("no key")):
            got = spotdetail.detail(self.conn, {"name": "Casa Nobody", "city": "Lugo", "kind": "restaurant"},
                                    call=lambda *a, **k: json.dumps({**WRITTEN, "known": False}))
        self.assertIsNone(got["google"])
        self.assertEqual((got["picks"], got["menu"], got["tips"], got["known"], got["from_reviews"]), ([], [], [], False, False))

    def test_a_museum_has_no_menu_and_is_not_sent_to_google(self):
        with mock.patch.object(finder, "place") as asked:
            got = spotdetail.detail(self.conn, {"name": "Museo del Prado", "city": "Madrid", "kind": "museum"}, call=lambda *a, **k: json.dumps(WRITTEN))
        asked.assert_not_called()
        self.assertEqual((got["menu"], got["picks"][0]["name"]), ([], "Pulpo á feira"))

    def test_google_alone_when_the_model_fails_and_that_is_not_kept(self):
        with mock.patch.object(finder, "place", return_value=finder.parse_place(LISTING)):
            got = spotdetail.detail(self.conn, {"name": "Pablo Gallego", "city": "A Coruña", "kind": "restaurant"}, call=mock.Mock(side_effect=ai_content.AiError("x")))
        self.assertEqual((got["google"]["rating"], got["summary"], got["written"]), (4.6, "", False))
        self.assertIsNone(spotdetail.kept(self.conn, "Pablo Gallego", "A Coruña"))
        with mock.patch.object(finder, "place", side_effect=live.NotConfigured("no key")), self.assertRaises(spotdetail.NoDetail):
            spotdetail.detail(self.conn, {"name": "X", "city": "Y", "kind": "bar"}, call=mock.Mock(side_effect=ai_content.AiError("x")))


if __name__ == "__main__":
    unittest.main()
