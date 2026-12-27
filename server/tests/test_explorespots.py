import json
import unittest
from unittest import mock

from server import db, explorespots, live
from server import places as finder


def said(**kw):
    base = {"places": True, "title": "Tapas in Madrid", "city": "Madrid", "country": "Spain", "lat": 40.4168, "lon": -3.7038, "food": True,
            "maps_query": "tapas bar", "spots": [{"name": "Casa Labra", "kind": "bar", "area": "Sol", "why": "Cod croquettes since 1860"},
                                                  {"name": "Casa Labra", "kind": "bar"}, {"name": "", "kind": "bar"}]}
    base.update(kw)
    return lambda *a, **k: json.dumps(base)


class ExploreSpots(unittest.TestCase):
    def setUp(self):
        self.conn = db.memory()
        db.create_schema(self.conn)
        explorespots._kept.clear()

    def test_a_trip_search_has_no_places(self):
        got = explorespots.answer(self.conn, "A warm place in March", call=lambda *a, **k: '{"places": false}')
        self.assertEqual(got, {"places": False})
        # kept: the same words do not ask again
        self.assertEqual(explorespots.kept(self.conn, "a warm place  in March"), {"places": False})

    def test_food_comes_from_google_maps_with_what_the_model_said(self):
        maps = {"results": [{"name": "Casa Labra", "category": "Tapas bar", "address": "Calle de Tetuán 12", "rating": 4.4, "reviews": 9000,
                             "price": "€", "photo": "https://lh5.googleusercontent.com/p/x", "maps_url": "https://maps.google.com/?cid=1", "lat": 40.41, "lon": -3.70}]}
        with mock.patch.object(finder, "restaurants", return_value=maps) as asked:
            got = explorespots.answer(self.conn, "tapas in Madrid", call=said())
        self.assertEqual(asked.call_args.args[1:4], ("Madrid", (40.4168, -3.7038), "tapas bar"))
        self.assertTrue(got["from_maps"])
        self.assertEqual((got["spots"][0]["name"], got["spots"][0]["kind"], got["spots"][0]["why"], got["spots"][0]["rating"]),
                         ("Casa Labra", "bar", "Cod croquettes since 1860", 4.4))

    def test_without_google_the_models_own_places(self):
        with mock.patch.object(finder, "restaurants", side_effect=live.NotConfigured("no key")):
            got = explorespots.answer(self.conn, "tapas in Madrid", call=said())
        self.assertFalse(got["from_maps"])
        self.assertEqual([s["name"] for s in got["spots"]], ["Casa Labra"])

    def test_an_attraction_is_not_sent_to_google(self):
        with mock.patch.object(finder, "restaurants") as asked:
            got = explorespots.answer(self.conn, "Sagrada Familia", call=said(food=False, city="Barcelona", title="Sagrada Família",
                                                                               spots=[{"name": "Sagrada Família", "kind": "sight", "why": "Gaudí's basilica"}]))
        asked.assert_not_called()
        self.assertEqual((got["city"], got["spots"][0]["kind"]), ("Barcelona", "sight"))


if __name__ == "__main__":
    unittest.main()
