import unittest

from server import routecheck
from server.tests.test_airports import seeded


class RouteCheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_far_apart_stops_are_rejected_and_neighbours_pass(self):
        got = routecheck.review(self.conn, "Dubai", [["Tokyo", "Almaty"], ["Paris", "Bangkok", "Marrakech"],
                                                      ["Prague", "Vienna", "Budapest"]], use_ai=False)
        self.assertFalse(got["checked_by_ai"])
        self.assertEqual([v["ok"] for v in got["verdicts"]], [False, False, True])
        self.assertIn("Tokyo", got["verdicts"][0]["reason"])

    def test_the_ai_has_the_last_word_on_routes_that_pass_the_distance_rules(self):
        sent = []

        def call(messages, **kw):
            sent.append(messages[0]["content"])
            return '{"verdicts": [{"ok": false, "reason": "Doubles back"}]}'
        got = routecheck.review(self.conn, "Dubai", [["Tokyo", "Almaty"], ["Prague", "Vienna"]], call=call, use_ai=True)
        self.assertTrue(got["checked_by_ai"])
        self.assertFalse(got["verdicts"][0]["ok"])                                    # the distance rule already said no
        self.assertEqual(got["verdicts"][1], {"ok": False, "reason": "Doubles back"})
        self.assertNotIn("Tokyo", sent[0])          # only the routes that passed are asked about

    def test_a_bad_ai_answer_keeps_the_distance_verdicts(self):
        got = routecheck.review(self.conn, None, [["Prague", "Vienna"]], call=lambda m, **k: "no idea", use_ai=True)
        self.assertEqual((got["checked_by_ai"], got["verdicts"][0]["ok"]), (False, True))


if __name__ == "__main__":
    unittest.main()
