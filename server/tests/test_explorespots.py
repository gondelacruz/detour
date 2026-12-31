import json
import unittest
from unittest import mock

from server import ai_content, db, explorespots, geo, live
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

    CORUNA = {"results": [{"name": "Pablo Gallego", "category": "Seafood restaurant", "address": "Praza de María Pita 11", "rating": 4.6,
                           "reviews": 2100, "price": "€€€", "photo": "", "maps_url": "", "lat": 43.37, "lon": -8.40}]}

    def test_the_words_of_a_food_search(self):
        self.assertEqual(explorespots.food_search("restaurants in a Coruña"), ("restaurants", "a Coruña"))
        self.assertEqual(explorespots.food_search("best coffee shops Lisbon"), ("coffee shops", "Lisbon"))
        self.assertEqual(explorespots.food_search("where to eat in Porto"), ("restaurants", "Porto"))
        self.assertIsNone(explorespots.food_search("safari in Africa"))
        self.assertIsNone(explorespots.food_search("coffee"))

    def test_a_food_search_the_model_says_no_to_still_gets_google_maps(self):
        asked_osm = []
        osm = lambda name: asked_osm.append(name) or [{"lat": "43.3623", "lon": "-8.4115"}]
        with mock.patch.object(geo, "fetch_city", osm), mock.patch.object(finder, "restaurants", return_value=self.CORUNA) as maps:
            got = explorespots.answer(self.conn, "restaurants in a Coruña", call=lambda *a, **k: '{"places": false}')
        self.assertEqual(asked_osm, ["A Coruña"])
        self.assertEqual(maps.call_args.args[1:4], ("A Coruña", (43.3623, -8.4115), "restaurants"))
        self.assertEqual((got["places"], got["title"], got["spots"][0]["name"], got["from_maps"]), (True, "Restaurants in A Coruña", "Pablo Gallego", True))

    def test_a_failed_model_still_gets_google_maps_and_a_no_is_not_kept(self):
        broken = mock.Mock(side_effect=ai_content.AiError("cut off"))
        with mock.patch.object(geo, "fetch_city", lambda name: [{"lat": "43.36", "lon": "-8.41"}]), \
                mock.patch.object(finder, "restaurants", return_value=self.CORUNA):
            self.assertTrue(explorespots.answer(self.conn, "seafood a coruña", call=broken)["places"])
        # Maps found nothing either: the model's no is given but not kept, so the next search asks again
        with mock.patch.object(geo, "fetch_city", lambda name: [{"lat": "40.1", "lon": "-3.2"}]), \
                mock.patch.object(finder, "restaurants", return_value={"results": []}):
            got = explorespots.answer(self.conn, "tapas in Nowhere Town", call=lambda *a, **k: '{"places": false}')
        self.assertEqual(got, {"places": False})
        self.assertIsNone(explorespots.kept(self.conn, "tapas in Nowhere Town"))

    def test_a_known_city_is_not_asked_of_openstreetmap(self):
        self.conn.execute("INSERT INTO places (name, kind, country_code, lat, lon, norm) VALUES ('Sevilla', 'city', 'ES', 37.39, -5.99, 'sevilla')")
        with mock.patch.object(geo, "fetch_city", side_effect=AssertionError("asked")):
            self.assertEqual(geo.city(self.conn, "Sevilla")["lat"], 37.39)

    def test_a_town_no_one_can_place_is_given_to_google_maps_by_name(self):
        with mock.patch.object(geo, "fetch_city", lambda name: []), mock.patch.object(finder, "restaurants", return_value=self.CORUNA) as maps:
            got = explorespots.answer(self.conn, "tapas in betanzos", call=lambda *a, **k: '{"places": false}')
        self.assertEqual(maps.call_args.args[1:4], ("Betanzos", None, "tapas"))
        self.assertEqual(got["title"], "Tapas in Betanzos")

    def test_google_maps_finds_the_town_itself_with_no_centre(self):
        asked = []
        fetch = lambda params: asked.append(params) or {"local_results": []}
        with mock.patch.object(finder.live, "configured", return_value=True):
            finder.restaurants(self.conn, "Betanzos", None, "tapas", fetcher=fetch)
        self.assertEqual((asked[0]["q"], "ll" in asked[0]), ("tapas in Betanzos", False))

    def test_attractions_get_google_maps_sights_and_trips_stay_trips(self):
        self.assertEqual(explorespots.place_search("things to do in Dubai"), ("tourist attractions", "Dubai", False))
        self.assertEqual(explorespots.place_search("museums in Paris"), ("museums", "Paris", False))
        for trip in ("beach holiday in March", "cheap beach week", "weekend in Rome", "best beaches Algarve"):
            self.assertIsNone(explorespots.place_search(trip), trip)
        sights = {"results": [{"name": "Burj Khalifa", "category": "Tourist attraction", "address": "Downtown Dubai", "rating": 4.7, "reviews": 200000},
                              {"name": "Museum of the Future", "category": "Museum", "address": "Sheikh Zayed Rd", "rating": 4.5, "reviews": 60000},
                              {"name": "Dubai Mall", "category": "Shopping mall", "address": "Downtown Dubai"}]}
        with mock.patch.object(geo, "fetch_city", lambda name: [{"lat": "25.2", "lon": "55.27"}]), \
                mock.patch.object(finder, "restaurants", return_value=sights) as maps:
            got = explorespots.answer(self.conn, "things to do in Dubai", call=mock.Mock(side_effect=ai_content.AiError("x")))
        self.assertEqual((maps.call_args.args[3], maps.call_args.kwargs["food"]), ("tourist attractions", False))
        self.assertEqual((got["title"], got["food"]), ("Things to do in Dubai", False))
        self.assertEqual([s["kind"] for s in got["spots"]], ["activity", "museum", "shopping"])

    def test_a_sights_search_on_google_is_not_made_a_restaurant_search(self):
        asked = []
        with mock.patch.object(finder.live, "configured", return_value=True):
            finder.restaurants(self.conn, "Paris", (48.85, 2.35), "museums", fetcher=lambda p: asked.append(p) or {"local_results": []}, food=False)
        self.assertEqual(asked[0]["q"], "museums")


if __name__ == "__main__":
    unittest.main()
