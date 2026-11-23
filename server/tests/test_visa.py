import unittest

from server.visa import group_group, passport_check, traveller_check

RULES = {
    "EC": {"TR": ("R", None), "JP": ("E", None), "FR": ("R", None)},
    "ES": {"TR": ("F", 90), "JP": ("F", 90)},
}


class VisaTests(unittest.TestCase):
    def test_own_country(self):
        self.assertEqual(passport_check(RULES, "ES", "ES"), {"status": "S"})

    def test_residence_beats_matrix(self):
        self.assertEqual(passport_check(RULES, "EC", "TR", residence="TR")["via"], "resident")

    def test_schengen_resident_enters_schengen_free(self):
        check = passport_check(RULES, "EC", "FR", residence="ES")
        self.assertEqual((check["status"], check["via"]), ("F", "schengen"))

    def test_schengen_rule_does_not_reach_outside_schengen(self):
        self.assertEqual(passport_check(RULES, "EC", "TR", residence="ES")["status"], "R")

    def test_missing_data_is_none(self):
        self.assertIsNone(passport_check(RULES, "EC", "ZZ"))

    def test_best_passport_wins(self):
        check = traveller_check(RULES, ["EC", "ES"], "TR")
        self.assertEqual((check["passport"], check["status"]), ("ES", "F"))

    def test_group_takes_strictest(self):
        checks = [{"status": "F"}, {"status": "E"}, {"status": "R"}]
        self.assertEqual(group_group(checks), "visa")
        self.assertEqual(group_group([{"status": "F"}, {"status": "X"}]), "banned")

    def test_group_with_no_data(self):
        self.assertIsNone(group_group([None, None]))


if __name__ == "__main__":
    unittest.main()
