"""Public holidays for the helper and the planner: the list, the runs of days, the country in a sentence, the helper's extra facts."""
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest import mock

from server import assistant, db, publicdays, seed


@unittest.skipUnless(publicdays.available(), "the holidays package is not installed")
class PublicDays(unittest.TestCase):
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

    def test_the_uae_holidays_come_in_runs_with_estimates_marked(self):
        got = publicdays.upcoming("AE", date(2026, 11, 27), months=4)
        self.assertEqual(got[0], {"start": "2026-12-02", "end": "2026-12-03", "name": "National Day", "estimated": False})
        self.assertEqual([h["name"] for h in got], ["National Day", "New Year's Day", "Eid al-Fitr"])
        eid = got[-1]
        self.assertEqual((eid["start"], eid["end"], eid["estimated"]), ("2027-03-09", "2027-03-11", True))
        self.assertIn("estimated", publicdays.describe([eid])[0])

    def test_a_country_is_found_in_a_sentence(self):
        for text, code in (("when are the next UAE public holidays?", "AE"), ("holidays in Spain", "ES"), ("bank holidays in the UK", "GB"),
                           ("public holidays in United Arab Emirates", "AE"), ("what is a nice city", None)):
            self.assertEqual(publicdays.country_in(self.conn, text), code, text)

    def test_the_helper_is_given_the_list_only_when_asked_about_holidays_in_a_country(self):
        facts = publicdays.facts_for(self.conn, "when are the next UAE public holidays?", date(2026, 11, 27))
        self.assertIn("National Day: 2026-12-02 to 2026-12-03", facts)
        self.assertIn("estimated", facts)
        self.assertEqual(publicdays.facts_for(self.conn, "best time to visit Spain", date(2026, 11, 27)), "")
        self.assertEqual(publicdays.facts_for(self.conn, "public holidays", date(2026, 11, 27)), "")
        sent = assistant.request_text("flights", "when are the next UAE public holidays?", extra=facts)
        self.assertIn("Public holidays Detour holds for United Arab Emirates", sent)
        self.assertLess(sent.index("Public holidays Detour holds"), sent.index("The person typed"))

    def test_a_country_the_package_does_not_cover_gives_nothing(self):
        self.assertIsNone(publicdays.upcoming("ZZ", date(2026, 11, 27)))


if __name__ == "__main__":
    unittest.main()
