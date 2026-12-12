"""Finding a destination in the v2 app: the model's questions and ideas, checked, and the scripted version without it."""
import json
import unittest
from datetime import date

from server import ai_content, tripideas
from server.tests.test_airports import seeded

TODAY = date(2026, 12, 12)


def said(*pairs):
    return [{"role": r, "text": t} for r, t in pairs]


class TripIdeas(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    def test_the_script_asks_three_questions_then_gives_ideas(self):
        first = tripideas.reply(self.conn, {"origins": ["Madrid"], "months": [4]}, today=TODAY, use_ai=False)
        self.assertEqual(first["ask"]["question"], tripideas.SCRIPT[0][0])
        self.assertGreaterEqual(len(first["ask"]["choices"]), 6)
        talk = said(("assistant", "q1"), ("user", "Sun and beaches"), ("assistant", "q2"), ("user", "A short flight"),
                    ("assistant", "q3"), ("user", "As cheap as possible"))
        got = tripideas.reply(self.conn, {"origins": ["Madrid"], "start": "2027-04-02", "end": "2027-04-08", "messages": talk},
                              today=TODAY, use_ai=False)
        places = [i["place"] for i in got["ideas"]]
        self.assertTrue(places)
        self.assertNotIn("Spain", places)                    # somewhere else than home
        self.assertNotIn("Thailand", places)                 # a short flight from Madrid
        self.assertTrue(all("Short flight" in i["tags"] for i in got["ideas"]))

    def test_ideas_now_skips_the_rest_of_the_questions(self):
        got = tripideas.reply(self.conn, {"messages": said(("assistant", "q1"), ("user", "Snow and mountains")), "months": [1],
                                          "origins": ["London"], "ideas_now": True}, today=TODAY, use_ai=False)
        self.assertIn("Austria", [i["place"] for i in got["ideas"]])

    def test_the_models_ideas_are_checked(self):
        answer = {"say": "Try these.", "title": "Sunny spring escape", "ideas": [
            {"place": "Lisbon", "country": "Portugal", "kind": "city", "why": "Warm in April.", "tags": ["Warm", "Cheap eats"]},
            {"place": "Atlantis", "country": "Atlantis", "kind": "country", "why": "x"},
            {"place": "Russia", "country": "Russia", "kind": "country", "why": "x"},
            {"place": "Nowhereville", "country": "Greece", "kind": "city", "why": "Islands."},
            {"place": "Greece", "country": "Greece", "kind": "country", "why": "dupe"},
        ]}
        got = tripideas.reply(self.conn, {"messages": said(("user", "beach")), "ideas_now": True}, today=TODAY,
                              call=lambda *a, **k: json.dumps(answer))
        self.assertTrue(got["by_ai"])
        self.assertEqual(got["title"], "Sunny spring escape")
        self.assertEqual([(i["place"], i["kind"]) for i in got["ideas"]], [("Lisbon", "city"), ("Greece", "country")])

    def test_the_model_may_not_keep_asking(self):
        ask = json.dumps({"ask": {"question": "And what else?", "choices": ["a", "b"]}})
        talk = said(("assistant", "1"), ("user", "a"), ("assistant", "2"), ("user", "b"), ("assistant", "3"), ("user", "beach"))
        got = tripideas.reply(self.conn, {"messages": talk, "origins": ["London"], "months": [7]}, today=TODAY,
                              call=lambda *a, **k: ask)
        self.assertIn("ideas", got)                         # the script answers instead
        self.assertFalse(got["by_ai"])

    def test_a_failing_model_falls_back_to_the_script(self):
        def broken(*a, **k):
            raise ai_content.AiError("down")
        got = tripideas.reply(self.conn, {}, today=TODAY, call=broken)
        self.assertEqual(got["ask"]["question"], tripideas.SCRIPT[0][0])

    def test_bad_requests(self):
        with self.assertRaises(ValueError):
            tripideas.clean_request({"messages": [{"role": "system", "text": "x"}]})
        with self.assertRaises(ValueError):
            tripideas.clean_request({"start": "tomorrow"})


if __name__ == "__main__":
    unittest.main()
