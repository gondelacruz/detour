"""The PowerPoint export: photo downloads (Wikimedia only), cropping, the map, the slides, and the API."""
import io
import math
import tempfile
import unittest
import urllib.error
from datetime import date
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient
from PIL import Image
from pptx import Presentation
from pptx.util import Inches

from server import db, deck, deck_pptx, seed


def image_bytes(size=(900, 600), fmt="JPEG"):
    out = io.BytesIO()
    Image.new("RGB", size, (200, 80, 80)).save(out, fmt)
    return out.getvalue()


class FakeResponse:
    def __init__(self, data):
        self.data = data

    def read(self, n=-1):
        return self.data if n < 0 else self.data[:n]

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class PhotoTests(unittest.TestCase):
    def test_only_wikimedia_over_https_is_allowed(self):
        ok = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/X.jpg/900px-X.jpg"
        self.assertTrue(deck_pptx.photo_allowed(ok))
        for bad in ("http://upload.wikimedia.org/x.jpg", "https://example.com/x.jpg", "https://upload.wikimedia.org.evil.com/x.jpg",
                    "https://upload.wikimedia.org@evil.com/x.jpg", "https://user:pw@upload.wikimedia.org/x.jpg",
                    "https://upload.wikimedia.org:8443/x.jpg", "file:///etc/passwd", "ftp://upload.wikimedia.org/x.jpg", "", None):
            self.assertFalse(deck_pptx.photo_allowed(bad), bad)

    def fetch(self, data=None, error=None, url="https://upload.wikimedia.org/a.jpg"):
        item = {"query": "Q", "url": url, "credit": "Photo: someone"}
        with mock.patch.object(deck_pptx.urllib.request, "urlopen") as opener:
            if error:
                opener.side_effect = error
            else:
                opener.return_value = FakeResponse(data)
            result = deck_pptx._fetch_one(item)
        return result, opener

    def test_a_jpeg_and_a_png_are_kept_with_their_size(self):
        for fmt in ("JPEG", "PNG"):
            result, _ = self.fetch(image_bytes((300, 200), fmt))
            self.assertEqual(result["size"], (300, 200))
            self.assertTrue(result["data"])
            self.assertEqual(result["credit"], "Photo: someone")

    def test_anything_else_is_left_out(self):
        self.assertIsNone(self.fetch(image_bytes((50, 50), "GIF"))[0]["data"])          # not a type we embed
        self.assertIsNone(self.fetch(b"<html>not an image</html>")[0]["data"])
        self.assertIsNone(self.fetch(b"x" * (deck_pptx.PHOTO_LIMIT_BYTES + 10))[0]["data"])   # too big
        self.assertIsNone(self.fetch(error=urllib.error.URLError("down"))[0]["data"])
        self.assertIsNone(self.fetch(error=TimeoutError())[0]["data"])

    def test_another_host_is_never_contacted(self):
        result, opener = self.fetch(image_bytes(), url="https://example.com/a.jpg")
        self.assertIsNone(result["data"])
        opener.assert_not_called()

    def test_a_request_names_us_politely_and_times_out(self):
        _, opener = self.fetch(image_bytes())
        request = opener.call_args[0][0]
        self.assertIn("Detour", request.get_header("User-agent"))
        self.assertEqual(opener.call_args[1]["timeout"], deck_pptx.PHOTO_TIMEOUT)

    def test_fetch_photos_keys_by_query(self):
        items = [{"query": "A", "url": "https://upload.wikimedia.org/a.jpg", "credit": "ca"},
                 {"query": "B", "url": "https://example.com/b.jpg", "credit": "cb"}]
        with mock.patch.object(deck_pptx.urllib.request, "urlopen", return_value=FakeResponse(image_bytes())):
            got = deck_pptx.fetch_photos(items)
        self.assertTrue(got["A"]["data"] and got["B"]["data"] is None)
        self.assertEqual(got["B"]["credit"], "cb")


class DrawingTests(unittest.TestCase):
    def test_a_picture_is_cropped_to_the_box_not_squashed(self):
        prs = Presentation()
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        for size in ((1200, 600), (600, 1200), (800, 600)):
            pic = deck_pptx._picture(slide, image_bytes(size), size, 0, 0, 4, 3)
            shown_w = size[0] * (1 - pic.crop_left - pic.crop_right)
            shown_h = size[1] * (1 - pic.crop_top - pic.crop_bottom)
            self.assertAlmostEqual(shown_w / shown_h, 4 / 3, places=3, msg=str(size))
            self.assertTrue(all(0 <= c < 1 for c in (pic.crop_left, pic.crop_right, pic.crop_top, pic.crop_bottom)))
            self.assertEqual((pic.width, pic.height), (Inches(4), Inches(3)))

    def test_clip_keeps_land_inside_the_map(self):
        box = (0, 0, 10, 10)
        inside = [(2, 2), (8, 2), (8, 8), (2, 8)]
        self.assertEqual(deck_pptx._clip(inside, box), inside)
        self.assertEqual(deck_pptx._clip([(20, 20), (30, 20), (30, 30)], box), [])
        spill = deck_pptx._clip([(-5, -5), (15, -5), (15, 15), (-5, 15)], box)
        self.assertTrue(spill and all(0 <= x <= 10 and 0 <= y <= 10 for x, y in spill))
        half = deck_pptx._clip([(5, 5), (15, 5), (15, 8), (5, 8)], box)
        self.assertTrue(all(x <= 10 for x, _ in half) and max(x for x, _ in half) == 10)

    def test_projection_keeps_every_point_in_the_box_and_north_up(self):
        points = [{"lat": 52.5, "lon": 13.4}, {"lat": 50.1, "lon": 14.4}, {"lat": 25.2, "lon": 55.3}]
        to = deck_pptx._projector(points, (1, 1, 8, 5))
        for p in points:
            x, y = to(p["lat"], p["lon"])
            self.assertTrue(1 <= x <= 9 and 1 <= y <= 6, (x, y))
        self.assertLess(to(52.5, 13.4)[1], to(25.2, 55.3)[1])    # Berlin is above Dubai
        self.assertLess(to(52.5, 13.4)[0], to(25.2, 55.3)[0])    # and to its left
        one = deck_pptx._projector([{"lat": 10, "lon": 10}], (0, 0, 8, 5))(10, 10)   # a single place does not divide by zero
        self.assertTrue(0 <= one[0] <= 8 and 0 <= one[1] <= 5)

    def test_height_grows_with_text(self):
        short = deck_pptx._height([("Hi", 12, False, None)], 3)
        long = deck_pptx._height([("word " * 80, 12, False, None)], 3)
        self.assertGreater(long, short * 2)


class DeckFileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "test.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        from server.app import app
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    TRIP = {"stops": [{"name": "Berlin", "nights": 3}, {"name": "Prague", "nights": 2}],
            "travellers": [{"name": "Gon", "passports": ["ES"], "origin": "Dubai"},
                           {"name": "Omar", "passports": ["EG"], "origin": "Cairo"}],
            "depart": date(2027, 3, 30), "flight": {"eur": 300, "basis": "cached"}, "discounts": ["10% off, Emirates"]}

    def deck(self, **changes):
        conn = db.connect()
        try:
            return deck.build_deck(conn, {**self.TRIP, **changes})
        finally:
            conn.close()

    @staticmethod
    def texts(slide):
        out = []
        for shape in slide.shapes:
            if shape.has_text_frame:
                out.append(shape.text_frame.text)
            if getattr(shape, "has_table", False) and shape.has_table:
                out += [c.text for row in shape.table.rows for c in row.cells]
        return "\n".join(out)

    def photos_for(self, built, how_many=6):
        items = next(s for s in built["slides"] if s["kind"] == "photos")["items"][:how_many]
        return {i["query"]: {"query": i["query"], "credit": f"Photo: Jane Doe, CC BY-SA 4.0 · {i['name']}",
                             "data": image_bytes(), "size": (900, 600)} for i in items}

    def expected_slides(self, built):
        by = {s["kind"]: s for s in built["slides"]}
        return (2 + max(1, len(by["visa"]["travellers"])) + 1 + math.ceil(len(by["days"]["days"]) / 3)
                + max(1, math.ceil(len(by["stay"]["places"]) / 3)) + max(1, math.ceil(len(by["photos"]["items"]) / 6)) + 2)

    def test_the_file_opens_and_has_the_slides_of_the_deck(self):
        built = self.deck()
        prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built, self.photos_for(built))))
        self.assertEqual(len(prs.slides), self.expected_slides(built))
        self.assertEqual((prs.slide_width, prs.slide_height), (Inches(13.333), Inches(7.5)))
        self.assertEqual(prs.core_properties.title, "Trip deck: Berlin → Prague")

    def test_the_numbers_come_from_the_deck(self):
        built = self.deck()
        prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built)))
        everything = "\n".join(self.texts(s) for s in prs.slides)
        cost = next(s for s in built["slides"] if s["kind"] == "cost")
        self.assertIn(f"€{cost['total_eur']:,}", everything)
        for line in cost["lines"]:
            self.assertIn(line["label"], everything)
        self.assertIn("Visa needed", everything)
        self.assertIn("Omar", everything)
        self.assertIn("10% off, Emirates", everything)
        self.assertIn("not legal advice", everything.lower())
        self.assertIn("not a booked plan", everything)
        self.assertIn("no hotel data", everything)
        for day in next(s for s in built["slides"] if s["kind"] == "days")["days"]:
            self.assertIn(day["title"], everything)

    def test_every_photo_carries_its_credit_and_missing_ones_say_so(self):
        built = self.deck()
        photos = self.photos_for(built, 4)
        prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built, photos)))
        pictures = [sh for s in prs.slides for sh in s.shapes if sh.shape_type == 13]
        self.assertEqual(len(pictures), 5)   # four photos in the grid and one on the cover
        everything = "\n".join(self.texts(s) for s in prs.slides)
        self.assertEqual(everything.count("Photo: Jane Doe, CC BY-SA 4.0"), 5)
        self.assertEqual(everything.count("No photo"), 2)
        self.assertEqual(sum(1 for s in prs.slides for sh in s.shapes if sh.shape_type == 13 and s is prs.slides[0]), 1)

    def test_a_photo_for_something_not_in_the_deck_is_ignored(self):
        built = self.deck()
        stray = {"Nothing in the deck": {"query": "Nothing in the deck", "credit": "Photo: X", "data": image_bytes(), "size": (900, 600)}}
        prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built, stray)))
        self.assertFalse([sh for s in prs.slides for sh in s.shapes if sh.shape_type == 13])
        self.assertNotIn("Photo: X", "\n".join(self.texts(s) for s in prs.slides))

    def test_nothing_sticks_out_of_a_slide(self):
        for built in (self.deck(), self.deck(stops=[{"name": "Tokyo", "nights": 9}, {"name": "Bangkok", "nights": 6}, {"name": "Dubai", "nights": 4}])):
            prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built, self.photos_for(built))))
            for n, slide in enumerate(prs.slides, 1):
                for shape in slide.shapes:
                    self.assertGreaterEqual(shape.left, -10, (n, shape.name))
                    self.assertGreaterEqual(shape.top, -10, (n, shape.name))
                    self.assertLessEqual(shape.left + shape.width, prs.slide_width + 10, (n, shape.name))
                    self.assertLessEqual(shape.top + shape.height, prs.slide_height + 10, (n, shape.name))

    def test_footers_number_every_slide_but_the_cover(self):
        built = self.deck()
        prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built)))
        slides = list(prs.slides)
        self.assertNotIn("amounts are per person", self.texts(slides[0]))
        for n, slide in enumerate(slides[1:], 2):
            text = self.texts(slide)
            self.assertIn("amounts are per person, in euros", text)
            self.assertIn(str(n), text.split("\n"))

    def test_long_trips_spread_over_more_slides(self):
        built = self.deck(stops=[{"name": "Tokyo", "nights": 9}, {"name": "Bangkok", "nights": 6}, {"name": "Dubai", "nights": 4}])
        prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built)))
        self.assertEqual(len(next(s for s in built["slides"] if s["kind"] == "days")["days"]), 20)
        self.assertEqual(len(prs.slides), self.expected_slides(built))
        self.assertGreater(len(prs.slides), 12)

    def test_no_travellers_and_no_dates_still_make_a_deck(self):
        built = self.deck(travellers=[], people=2, depart=None, flight=None, discounts=[])
        prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built)))
        everything = "\n".join(self.texts(s) for s in prs.slides)
        self.assertIn("Add a passport for each traveller", everything)
        self.assertIn("Total so far", everything)
        self.assertIn("None saved", everything)
        self.assertEqual(len(prs.slides), self.expected_slides(built))

    def test_the_map_draws_land_and_every_place(self):
        built = self.deck()
        prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built)))
        route = list(prs.slides)[1]
        freeforms = [sh for sh in route.shapes if sh.shape_type == 5]
        self.assertGreater(len(freeforms), 10)
        text = self.texts(route)
        for name in ("Dubai", "Cairo", "Berlin", "Prague"):
            self.assertIn(name, text)
        sea = next(sh for sh in route.shapes if sh.shape_type == 1 and sh.width > Inches(8))
        for sh in freeforms:      # land is clipped to the sea
            self.assertGreaterEqual(sh.left, sea.left - 50)
            self.assertLessEqual(sh.left + sh.width, sea.left + sea.width + 50)
            self.assertGreaterEqual(sh.top, sea.top - 50)
            self.assertLessEqual(sh.top + sh.height, sea.top + sea.height + 50)

    def test_no_shadows_are_left_on_shapes(self):
        built = self.deck()
        prs = Presentation(io.BytesIO(deck_pptx.build_pptx(built)))
        for slide in prs.slides:
            for sh in slide.shapes:
                if sh.shape_type in (1, 5):
                    self.assertIsNone(sh._element.find("{http://schemas.openxmlformats.org/presentationml/2006/main}style"))

    # ---- the API

    def body(self, **extra):
        return {"stops": self.TRIP["stops"], "travellers": self.TRIP["travellers"], "depart": "2027-03-30",
                "flight": self.TRIP["flight"], "discounts": [], **extra}

    def test_api_returns_a_powerpoint_file(self):
        res = self.client.post("/api/trip-deck/pptx", json=self.body())
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.headers["content-type"], deck_pptx.MIME)
        self.assertRegex(res.headers["content-disposition"], r'attachment; filename="detour-Berlin-to-Prague\.pptx"')
        self.assertGreater(len(Presentation(io.BytesIO(res.content)).slides), 8)

    def test_api_embeds_wikimedia_photos_and_ignores_the_rest(self):
        built = self.deck()
        queries = [i["query"] for i in next(s for s in built["slides"] if s["kind"] == "photos")["items"]]
        photos = [{"query": queries[0], "url": "https://upload.wikimedia.org/a.jpg", "credit": "Photo: Jane Doe, CC BY 4.0"},
                  {"query": queries[1], "url": "https://evil.example/b.jpg", "credit": "Photo: Eve"}]
        with mock.patch.object(deck_pptx.urllib.request, "urlopen", return_value=FakeResponse(image_bytes())) as opener:
            res = self.client.post("/api/trip-deck/pptx", json=self.body(photos=photos))
        self.assertEqual(res.status_code, 200)
        self.assertEqual(opener.call_count, 1)   # the second address was never contacted
        prs = Presentation(io.BytesIO(res.content))
        self.assertEqual(sum(1 for s in prs.slides for sh in s.shapes if sh.shape_type == 13), 2)   # cover and grid
        everything = "\n".join(self.texts(s) for s in prs.slides)
        self.assertIn("Photo: Jane Doe, CC BY 4.0", everything)
        self.assertNotIn("Photo: Eve", everything)

    def test_api_still_works_when_photos_cannot_be_fetched(self):
        built = self.deck()
        query = next(s for s in built["slides"] if s["kind"] == "photos")["items"][0]["query"]
        photos = [{"query": query, "url": "https://upload.wikimedia.org/a.jpg", "credit": "Photo: Jane Doe"}]
        with mock.patch.object(deck_pptx.urllib.request, "urlopen", side_effect=urllib.error.URLError("down")):
            res = self.client.post("/api/trip-deck/pptx", json=self.body(photos=photos))
        self.assertEqual(res.status_code, 200)

    def test_api_rejects_bad_requests(self):
        self.assertEqual(self.client.post("/api/trip-deck/pptx", json=self.body(stops=[{"name": "Atlantis", "nights": 1}])).status_code, 400)
        many = [{"query": f"q{i}", "url": "https://upload.wikimedia.org/a.jpg", "credit": "c"} for i in range(13)]
        self.assertEqual(self.client.post("/api/trip-deck/pptx", json=self.body(photos=many)).status_code, 422)
        long_credit = [{"query": "q", "url": "https://upload.wikimedia.org/a.jpg", "credit": "c" * 401}]
        self.assertEqual(self.client.post("/api/trip-deck/pptx", json=self.body(photos=long_credit)).status_code, 422)
        self.assertEqual(self.client.post("/api/trip-deck/pptx", json=self.body(depart="soon")).status_code, 422)


if __name__ == "__main__":
    unittest.main()
