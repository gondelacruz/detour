"""Public holidays kept in a table: stored per country and year, refreshed when stale, a better source winning over the package, the helper's facts,
the endpoint."""
import json
import os
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import assistant, db, publicdays, seed

TODAY = date(2026, 11, 27)


def calendarific(*days):
    """What Calendarific's answer looks like, for the days given as (iso, name)."""
    return {"response": {"holidays": [{"name": n, "date": {"iso": d}, "type": ["National holiday"]} for d, n in days]}}


class WithDb(unittest.TestCase):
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
        self.conn.execute("DELETE FROM public_holidays")
        self.conn.execute("DELETE FROM holiday_sync")
        self.conn.commit()
        self.env = mock.patch.dict(os.environ, {"CALENDARIFIC_KEY": ""})
        self.env.start()
        self.addCleanup(self.env.stop)

    def age(self, days):
        """Make what is stored look `days` old."""
        then = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")
        self.conn.execute("UPDATE holiday_sync SET fetched_at = ?", (then,))
        self.conn.commit()


@unittest.skipUnless(publicdays.available() and publicdays._holidays, "the holidays package is not installed")
class FromThePackage(WithDb):
    def test_a_country_is_stored_for_this_year_and_the_next_and_read_from_the_table(self):
        got = publicdays.upcoming(self.conn, "AE", TODAY, months=4)
        self.assertEqual(got["holidays"][0], {"start": "2026-12-02", "end": "2026-12-03", "name": "National Day", "estimated": False})
        self.assertEqual([h["name"] for h in got["holidays"]], ["National Day", "New Year's Day", "Eid al-Fitr"])
        eid = got["holidays"][-1]
        self.assertEqual((eid["start"], eid["end"], eid["estimated"]), ("2027-03-09", "2027-03-11", True))
        self.assertEqual(got["source"], "package")
        years = [r["year"] for r in self.conn.execute("SELECT year FROM holiday_sync WHERE country = 'AE' ORDER BY year")]
        self.assertEqual(years, [2026, 2027])
        self.assertGreater(self.conn.execute("SELECT COUNT(*) AS n FROM public_holidays WHERE country = 'AE'").fetchone()["n"], 10)
        self.assertIn("estimated", publicdays.describe([eid])[0])

    def test_a_fresh_country_is_not_read_again_and_a_stale_one_is(self):
        publicdays.upcoming(self.conn, "AE", TODAY)
        with mock.patch.object(publicdays, "_from_package", side_effect=AssertionError("read again")):
            publicdays.upcoming(self.conn, "AE", TODAY)                   # still fresh
            self.age(publicdays.refresh_days() - 1)
            publicdays.upcoming(self.conn, "AE", TODAY)
        self.age(publicdays.refresh_days() + 1)
        seen = []
        real = publicdays._from_package
        with mock.patch.object(publicdays, "_from_package", side_effect=lambda c, y: seen.append((c, y)) or real(c, y)):
            publicdays.upcoming(self.conn, "AE", TODAY)
        self.assertEqual(seen, [("AE", 2026), ("AE", 2027)])

    def test_a_country_nobody_covers_is_remembered_and_tried_again_after_a_day(self):
        self.assertIsNone(publicdays.upcoming(self.conn, "ZZ", TODAY))
        self.assertEqual(self.conn.execute("SELECT source FROM holiday_sync WHERE country = 'ZZ' AND year = 2026").fetchone()["source"], "none")
        with mock.patch.object(publicdays, "_from_package", side_effect=AssertionError("too soon")):
            self.assertIsNone(publicdays.upcoming(self.conn, "ZZ", TODAY))
        self.age(2)
        with mock.patch.object(publicdays, "_from_package", return_value=[("2026-12-25", "Christmas", 0)]) as again:
            self.assertEqual(publicdays.upcoming(self.conn, "ZZ", TODAY)["holidays"][0]["name"], "Christmas")
        self.assertTrue(again.called)


class FromCalendarific(WithDb):
    def test_the_announced_dates_replace_the_package_and_are_not_estimates(self):
        with mock.patch.dict(os.environ, {"CALENDARIFIC_KEY": "k"}):
            asked = []

            def fetch(url):
                asked.append(url)
                year = int(url.split("year=")[1].split("&")[0])
                return calendarific((f"{year}-03-20", "Eid al-Fitr"), (f"{year}-03-21", "Eid al-Fitr Holiday"), (f"{year}-12-02", "National Day"))

            got = publicdays.upcoming(self.conn, "AE", date(2027, 1, 5), months=12, fetch=fetch)
        self.assertEqual([h["name"] for h in got["holidays"]], ["Eid al-Fitr", "National Day"])
        self.assertEqual((got["holidays"][0]["start"], got["holidays"][0]["end"], got["holidays"][0]["estimated"]), ("2027-03-20", "2027-03-21", False))
        self.assertEqual(got["source"], "calendarific")
        self.assertEqual(len(asked), 2)
        self.assertTrue(all("country=AE" in u and "type=national" in u for u in asked))
        self.assertNotIn("api_key=k", got["updated"] or "")

    def test_a_failing_source_falls_back_to_the_package_and_tries_again_the_next_day(self):
        with mock.patch.dict(os.environ, {"CALENDARIFIC_KEY": "k"}):
            def down(url):
                raise OSError("no network")

            got = publicdays.upcoming(self.conn, "AE", TODAY, months=4, fetch=down)
            if publicdays._holidays:
                self.assertEqual(got["source"], "package")
            self.age(2)
            again = []
            publicdays.upcoming(self.conn, "AE", TODAY, months=4, fetch=lambda u: again.append(u) or calendarific(("2026-12-02", "National Day")))
        self.assertEqual(len(again), 2)
        self.assertEqual(self.conn.execute("SELECT source FROM holiday_sync WHERE country = 'AE' AND year = 2026").fetchone()["source"], "calendarific")

    def test_an_odd_answer_is_not_stored(self):
        with mock.patch.dict(os.environ, {"CALENDARIFIC_KEY": "k"}):
            for bad in ({}, {"response": {}}, {"response": {"holidays": [{"name": "X", "date": {"iso": "not a date"}}]}}, {"response": {"holidays": []}}):
                self.assertIsNone(publicdays._from_calendarific("AE", 2026, fetch=lambda u, b=bad: b))
        self.assertIsNone(publicdays._from_calendarific("AE", 2026, fetch=lambda u: calendarific(("2026-12-02", "National Day"))))        # no key


@unittest.skipUnless(publicdays._holidays, "the holidays package is not installed")
class AroundIt(WithDb):
    def test_a_country_is_found_in_a_sentence(self):
        for text, code in (("when are the next UAE public holidays?", "AE"), ("holidays in Spain", "ES"), ("bank holidays in the UK", "GB"),
                           ("public holidays in United Arab Emirates", "AE"), ("what is a nice city", None)):
            self.assertEqual(publicdays.country_in(self.conn, text), code, text)

    def test_the_helper_is_given_the_list_only_when_asked_about_holidays_in_a_country(self):
        facts = publicdays.facts_for(self.conn, "when are the next UAE public holidays?", TODAY)
        self.assertIn("National Day: 2026-12-02 to 2026-12-03", facts)
        self.assertIn("estimated", facts)
        self.assertEqual(publicdays.facts_for(self.conn, "best time to visit Spain", TODAY), "")
        self.assertEqual(publicdays.facts_for(self.conn, "public holidays", TODAY), "")
        sent = assistant.request_text("flights", "when are the next UAE public holidays?", extra=facts)
        self.assertIn("Public holidays Detour holds for United Arab Emirates", sent)
        self.assertLess(sent.index("Public holidays Detour holds"), sent.index("The person typed"))

    def test_the_refresh_by_hand_fills_the_table(self):
        done = publicdays.refresh_all(self.conn, ["AE", "ES"], TODAY)
        self.assertEqual(done, {"AE 2026": "package", "AE 2027": "package", "ES 2026": "package", "ES 2027": "package"})


@unittest.skipUnless(publicdays._holidays, "the holidays package is not installed")
class Endpoint(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "test.db")
        cls.patch.start()
        conn = db.connect()
        seed.seed(conn)
        conn.close()
        from server import app as app_module
        cls.client = TestClient(app_module.app)

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def test_the_holidays_of_a_country_by_name_or_code(self):
        for country in ("United Arab Emirates", "UAE", "ae"):
            got = self.client.get("/api/holidays", params={"country": country, "months": 24})
            self.assertEqual(got.status_code, 200, country)
            body = got.json()
            self.assertEqual((body["code"], body["country"]), ("AE", "United Arab Emirates"))
            self.assertTrue(body["holidays"] and {"start", "end", "name", "estimated"} <= set(body["holidays"][0]))
            self.assertIn(body["source"], ("package", "calendarific", "mixed"))
        self.assertEqual(self.client.get("/api/holidays", params={"country": "Narnia"}).status_code, 404)
        self.assertEqual(self.client.get("/api/holidays", params={"country": "ZZ"}).status_code, 404)
        self.assertEqual(self.client.get("/api/holidays", params={"country": "x"}).status_code, 422)


if __name__ == "__main__":
    unittest.main()
