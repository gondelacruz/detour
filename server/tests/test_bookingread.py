import json
import unittest

from server import bookingread


EMIRATES = {"bookings": [{
    "kind": "flight", "title": "Emirates Madrid to Bangkok", "from": "Madrid", "to": "Bangkok", "code": "x7k2pq", "price": "1,240.50",
    "currency": "eur", "who": ["Ana Ruiz", "Omar Haddad", ""],
    "legs": [
        {"dir": "out", "date": "2027-03-04", "flightNo": "ek 142", "from": "mad", "to": "DXB", "dep": "14:35", "arr": "00:40"},
        {"dir": "out", "date": "2027-03-05", "flightNo": "EK372", "from": "DXB", "to": "BKK", "dep": "3:10", "arr": "12:25"},
        {"dir": "back", "date": "2027-03-18", "flightNo": "EK 373", "from": "BKK", "to": "DXB", "dep": "25:00"},
    ]}, {
    "kind": "stay", "title": "Hotel Indigo Bangkok", "to": "Bangkok", "date": "2027-03-05", "until": "2027-03-09", "time": "15h00",
    "code": "88231", "address": "81 Wireless Road"}, {
    "kind": "spaceship", "title": "", "code": ""}]}


class Clean(unittest.TestCase):
    def test_fields_are_checked(self):
        got = bookingread.clean(EMIRATES)
        self.assertEqual(len(got), 2)                      # the empty third one is dropped
        fl, st = got
        self.assertEqual(fl["date"], "2027-03-04")         # from its first flight
        self.assertEqual(fl["price"], 1240.5)
        self.assertEqual(fl["currency"], "EUR")
        self.assertEqual(fl["who"], ["Ana Ruiz", "Omar Haddad"])
        self.assertEqual([x.get("flightNo") for x in fl["legs"]], ["EK 142", "EK372", "EK 373"])
        self.assertEqual(fl["legs"][0]["from"], "MAD")
        self.assertEqual(fl["legs"][1]["dep"], "03:10")
        self.assertNotIn("dep", fl["legs"][2])             # 25:00 is no time
        self.assertEqual(st["kind"], "stay")
        self.assertEqual(st["time"], "15:00")
        self.assertEqual(st["until"], "2027-03-09")

    def test_bad_dates_and_kinds(self):
        got = bookingread.clean({"bookings": [{"kind": "zeppelin", "title": "Thing", "date": "next friday", "price": -3}]})
        self.assertEqual(got, [{"kind": "other", "title": "Thing"}])

    def test_not_an_answer(self):
        self.assertEqual(bookingread.clean({"nope": 1}), [])
        self.assertEqual(bookingread.clean(["x"]), [])


class Read(unittest.TestCase):
    def test_sends_files_before_the_words(self):
        seen = {}

        def call(messages, **kw):
            seen["content"] = messages[0]["content"]
            seen["system"] = kw["system"]
            return "Here you go: " + json.dumps(EMIRATES)
        got = bookingread.read("", [{"type": "application/pdf", "data": "JVBERi0xLjQK"}, {"type": "text/html", "data": "x"}],
                               {"destination": "Thailand", "start": "2027-03-04", "end": "2027-03-18"}, call=call)
        self.assertEqual(len(got), 2)
        self.assertEqual(seen["content"][0]["type"], "document")
        self.assertEqual(len(seen["content"]), 2)          # the html is not a file it takes
        self.assertIn("Thailand", seen["content"][-1]["text"])

    def test_nothing_given(self):
        with self.assertRaises(ValueError):
            bookingread.read("  ", [], call=lambda m, **k: "{}")

    def test_unreadable(self):
        with self.assertRaises(bookingread.NoRead):
            bookingread.read("Your booking", call=lambda m, **k: "sorry")


class Endpoint(unittest.TestCase):
    def test_needs_something_to_read(self):
        from fastapi.testclient import TestClient
        from server.app import app
        r = TestClient(app).post("/api/bookings/read", json={"text": "", "files": []})
        self.assertEqual(r.status_code, 400)


if __name__ == "__main__":
    unittest.main()
