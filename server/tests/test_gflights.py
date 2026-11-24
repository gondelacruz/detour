import base64
import unittest
from datetime import date
from urllib.parse import parse_qs, urlparse

from server import gflights as g
from server.tests.test_live import DIRECT, ONE_STOP

# A one-way address from a real Google Flights page (SFO to JFK, 15 July 2026)
KNOWN_ONE_WAY = "EAAaHhIKMjAyNi0wNy0xNWoHCAESA1NGT3IHCAESA0pGS0ABSAGYAQI"
# Part of a real address that filters by airline (BA) and stops (0) on 10 March 2026, with cities as the ends
KNOWN_FILTERED = "CBwQAhoxEgoyMDI2LTAzLTEwKAAyAkJBagsIAhIHL20vMGszcHIMCAISCC9tLzA0anBs"


def fields(data):
    """Top-level protobuf fields as (number, value) pairs; values are ints or bytes."""
    out, i = [], 0
    while i < len(data):
        key, shift = 0, 0
        while True:
            b = data[i]; i += 1
            key |= (b & 0x7F) << shift; shift += 7
            if not b & 0x80:
                break
        number, wire = key >> 3, key & 7
        if wire == 0:
            value, shift = 0, 0
            while True:
                b = data[i]; i += 1
                value |= (b & 0x7F) << shift; shift += 7
                if not b & 0x80:
                    break
        else:
            length, shift = 0, 0
            while True:
                b = data[i]; i += 1
                length |= (b & 0x7F) << shift; shift += 7
                if not b & 0x80:
                    break
            value = data[i:i + length]; i += length
        out.append((number, value))
    return out


def decode(tfs):
    return fields(base64.urlsafe_b64decode(tfs + "=" * (-len(tfs) % 4)))


class Encoder(unittest.TestCase):
    def test_matches_a_real_one_way_address(self):
        self.assertEqual(g.tfs([g.leg(date(2026, 7, 15), "SFO", "JFK")], 1, True), KNOWN_ONE_WAY)

    def test_airline_and_stops_fields_match_a_real_filtered_address(self):
        real = base64.urlsafe_b64decode(KNOWN_FILTERED + "=" * (-len(KNOWN_FILTERED) % 4))
        real_leg = fields(real)[2][1]                                     # the first leg entry
        mine = fields(g.leg(date(2026, 3, 10), "AAA", "BBB", ["BA"], 0))[0][1]
        n = len(b"\x12\x0a2026-03-10\x28\x00\x32\x02BA")
        self.assertEqual(real_leg[:n], mine[:n])                          # date, stops 0, airline BA, same order

    def test_return_trip_and_passengers(self):
        tfs = g.tfs([g.leg(date(2026, 12, 23), "DXB", "GYD"), g.leg(date(2026, 12, 30), "GYD", "DXB")], adults=3, one_way=False)
        parts = decode(tfs)
        self.assertEqual(sum(1 for n, _ in parts if n == 3), 2)           # two legs
        self.assertEqual(sum(1 for n, _ in parts if n == 8), 3)           # three adults
        self.assertIn((19, 1), parts)                                     # return trip

    def test_airline_code(self):
        self.assertEqual([g.airline_code(x) for x in ("FZ 153", "J2 118", "EK1", "")], ["FZ", "J2", "EK", None])


class OptionLinks(unittest.TestCase):
    def option(self, raw):
        from server import live
        return live._option(raw, True)

    def test_a_direct_flight_is_narrowed_to_its_airline_and_stops(self):
        url = g.option_url(self.option(DIRECT), date(2026, 12, 23), date(2026, 12, 30), adults=2)
        parsed = urlparse(url)
        self.assertEqual((parsed.scheme, parsed.netloc, parsed.path), ("https", "www.google.com", "/travel/flights/search"))
        query = parse_qs(parsed.query)
        self.assertEqual((query["curr"], query["hl"]), (["EUR"], ["en"]))
        parts = decode(query["tfs"][0])
        legs = [fields(v) for n, v in parts if n == 3]
        out, back = legs
        self.assertIn((6, b"FZ"), out)
        self.assertIn((5, 0), out)
        self.assertIn((2, b"2026-12-23"), out)
        self.assertEqual(fields(dict(out)[13])[1], (2, b"DXB"))
        self.assertEqual(fields(dict(out)[14])[1], (2, b"GYD"))
        self.assertIn((2, b"2026-12-30"), back)
        self.assertEqual(fields(dict(back)[13])[1], (2, b"GYD"))           # the way home starts where the outbound ended
        self.assertEqual(sum(1 for n, _ in parts if n == 8), 2)

    def test_a_connection_lists_both_airlines_and_allows_its_stops(self):
        parts = decode(parse_qs(urlparse(g.option_url(self.option(ONE_STOP), date(2026, 12, 23))).query)["tfs"][0])
        out = fields([v for n, v in parts if n == 3][0])
        self.assertEqual([v for n, v in out if n == 6], [b"TK", b"J2"])
        self.assertIn((5, 1), out)
        self.assertIn((19, 2), parts)                                      # one way when there is no return date

    def test_no_link_without_plain_airports(self):
        self.assertIsNone(g.option_url({"segments": []}, date(2026, 12, 23)))
        self.assertIsNone(g.option_url({"segments": [{"from": "Dubai", "to": "GYD", "number": "FZ 1"}]}, date(2026, 12, 23)))


if __name__ == "__main__":
    unittest.main()
