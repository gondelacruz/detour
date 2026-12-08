"""Typical weather by month: reading the source's answer, keeping it by grid cell for a year, and what happens when it is down."""
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from server import climate, db, seed


def power_answer(highs=20, lows=10, rain=2.0):
    month = lambda v: {m: v for m in climate.MONTHS} | {"ANN": v}
    return {"properties": {"parameter": {"T2M_MAX": month(highs), "T2M_MIN": month(lows), "PRECTOTCORR": month(rain)}}}


class Reading(unittest.TestCase):
    def test_a_power_answer_becomes_twelve_months(self):
        months = climate.parse(power_answer(21.4, 9.6, 2.0))
        self.assertEqual(len(months), 12)
        self.assertEqual(months[0], {"high": 21, "low": 10, "avg": 16, "rain_mm": 62})          # 2 mm a day over 31 days
        self.assertEqual(months[1]["rain_mm"], 56)                                    # February counts 28.25 days

    def test_missing_or_odd_answers_are_refused(self):
        for bad in ({}, {"properties": {}}, power_answer(-999), {"properties": {"parameter": {"T2M_MAX": {}, "T2M_MIN": {}, "PRECTOTCORR": {}}}}, None):
            with self.assertRaises(climate.ClimateError):
                climate.parse(bad)

    def test_cells_are_half_degrees(self):
        self.assertEqual(climate.cell(41.01, 28.97), climate.cell(41.2, 29.1))
        self.assertNotEqual(climate.cell(41.01, 28.97), climate.cell(42.0, 28.97))


class Keeping(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "test.db")
        cls.patch.start()
        cls.conn = db.connect()
        seed.seed(cls.conn)

    @classmethod
    def tearDownClass(cls):
        cls.conn.close()
        cls.patch.stop()
        cls.tmp.cleanup()

    def setUp(self):
        self.conn.execute("DELETE FROM climate_cache")
        self.conn.commit()
        self.calls = []

    def fetcher(self, lat, lon):
        self.calls.append((lat, lon))
        return climate.parse(power_answer())

    def test_a_cell_is_asked_for_once_and_then_kept(self):
        first = climate.monthly(self.conn, 41.0, 29.0, self.fetcher)
        second = climate.monthly(self.conn, 41.1, 29.1, self.fetcher)                 # the same half-degree cell
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(first["months"], second["months"])

    def test_several_points_are_asked_together_and_a_failure_is_only_that_point(self):
        def fetcher(lat, lon):
            if lat > 50:
                raise climate.ClimateError("no")
            return climate.parse(power_answer())
        got = climate.many(self.conn, [(41.0, 29.0), (60.0, 10.0), (41.0, 29.0)], fetcher)
        self.assertEqual([bool(g) for g in got], [True, False, True])
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM climate_cache").fetchone()[0], 1)      # a miss is not kept

    def test_an_old_answer_is_asked_for_again(self):
        climate.monthly(self.conn, 41.0, 29.0, self.fetcher)
        later = datetime.now(timezone.utc) + timedelta(days=400)
        climate.monthly(self.conn, 41.0, 29.0, self.fetcher, now=later)
        self.assertEqual(len(self.calls), 2)

    def test_when_the_source_is_down_there_is_an_error(self):
        with self.assertRaises(climate.ClimateError):
            climate.monthly(self.conn, 41.0, 29.0, mock.Mock(side_effect=climate.ClimateError("offline")))

    def test_the_request_asks_for_the_three_values(self):
        seen = {}
        class Reply:
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self): import json; return json.dumps(power_answer()).encode()
        def opener(request, timeout):
            seen["url"] = request.full_url
            return Reply()
        climate.fetch(41.0, 29.0, opener)
        for needle in ("power.larc.nasa.gov", "T2M_MAX", "T2M_MIN", "PRECTOTCORR", "latitude=41.0", "longitude=29.0"):
            self.assertIn(needle, seen["url"])


if __name__ == "__main__":
    unittest.main()
