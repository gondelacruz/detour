import unittest

from server import db, roam, seed
from server.visa import held_visa, traveller_check


class HeldVisas(unittest.TestCase):
    def test_a_schengen_visa_covers_the_schengen_area_until_it_runs_out(self):
        visas = [{"zone": "SCHENGEN", "until": "2028-12"}]
        self.assertTrue(held_visa(visas, "ES", "2027-06-01"))
        self.assertTrue(held_visa(visas, "MC", "2028-12-31"))            # its last month counts, and Monaco through France
        self.assertIsNone(held_visa(visas, "ES", "2029-01-02"))
        self.assertIsNone(held_visa(visas, "GB", "2027-06-01"))          # not the UK
        self.assertTrue(held_visa([{"zone": "US", "until": None}], "US"))

    def test_the_visa_beats_what_the_passport_needs(self):
        rules = {"EC": {"ES": ("R", None)}}
        self.assertEqual(traveller_check(rules, ["EC"], "ES")["status"], "R")
        self.assertEqual(traveller_check(rules, ["EC"], "ES", visas=[{"zone": "SCHENGEN", "until": "2028-12"}], on="2027-03-01")["status"], "H")


class RoamWithVisas(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = db.memory()
        db.create_schema(cls.conn)
        seed.seed(cls.conn)

    def test_the_map_counts_a_held_visa(self):
        plain = roam.world(self.conn, [{"passports": ["Ecuador"]}], "2027-05-01")
        held = roam.world(self.conn, [{"passports": ["Ecuador"], "visas": [{"zone": "Schengen", "until": "2028-12"}]}], "2027-05-01")
        self.assertEqual(held["countries"]["IT"]["visa"], {"group": "free", "label": "Visa held"})
        self.assertEqual(held["countries"]["GB"]["visa"], plain["countries"]["GB"]["visa"])
        # a visa that has run out by then counts for nothing
        old = roam.world(self.conn, [{"passports": ["Ecuador"], "visas": [{"zone": "Schengen", "until": "2027-01"}]}], "2027-05-01")
        self.assertEqual(old["countries"]["IT"]["visa"], plain["countries"]["IT"]["visa"])


if __name__ == "__main__":
    unittest.main()
