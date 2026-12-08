"""The helper on every screen: reading the model's reply (answer, sentence, button), the request it sends, the limits, and the Claude request itself."""
import json
import os
import tempfile
import unittest
import urllib.error
from datetime import date
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import ai_content, assistant, db, seed


def reply_json(answer="", say="Got it."):
    return json.dumps({"answer": answer, "say": say})


class Reading(unittest.TestCase):
    def test_a_good_reply_is_kept(self):
        self.assertEqual(assistant.read(reply_json("two weeks", "Two weeks it is.")), {"answer": "two weeks", "say": "Two weeks it is.", "action": None, "tune": None, "visit": None})

    def test_a_change_to_the_trip_cards_is_cleaned(self):
        raw = json.dumps({"answer": "", "say": "Dropping Egypt.", "tune": {
            "avoid_countries": ["Egypt", 4, "x<b>"], "region": "Asia", "cheaper_for": "Natalie", "countries": 1, "surprise": True, "other": 1}})
        self.assertEqual(assistant.read(raw)["tune"], {"avoid_countries": ["Egypt"], "region": "Asia", "cheaper_for": "Natalie", "countries": 1, "surprise": True})
        bad = json.dumps({"answer": "", "say": "ok", "tune": {"region": "Mars", "countries": 9, "cheaper_for": 3}})
        self.assertIsNone(assistant.read(bad)["tune"])

    def test_only_the_trip_cards_can_be_tuned(self):
        raw = json.dumps({"answer": "", "say": "ok", "tune": {"countries": 1}})
        self.assertIsNone(assistant.reply("dest", "x", call=lambda m: raw)["tune"])
        self.assertEqual(assistant.reply("results", "just one country", call=lambda m: raw)["tune"], {"countries": 1})

    def test_a_visit_the_person_told_about_is_kept_when_it_is_whole(self):
        today = date(2026, 12, 8)
        raw = json.dumps({"answer": "", "say": "How lovely! Should I add it to your calendar and plan an itinerary?", "visit": {
            "place": "Dubai", "from": "2027-01-29", "to": "2027-02-08", "who": ["Hannah", "Natalie", 4, "x<b>"]}})
        self.assertEqual(assistant.read(raw, today)["visit"], {"kind": "visit", "place": "Dubai", "from": "2027-01-29", "to": "2027-02-08", "who": ["Hannah", "Natalie"]})
        own = json.dumps({"say": "Nice!", "visit": {"kind": "trip", "place": "Amman", "from": "2027-01-10", "to": "2027-01-16"}})
        self.assertEqual(assistant.read(own, today)["visit"], {"kind": "trip", "place": "Amman", "from": "2027-01-10", "to": "2027-01-16", "who": []})
        for visit in ({"place": "Dubai", "from": "2027-02-08", "to": "2027-01-29"}, {"place": "Dubai", "from": "2026-01-29", "to": "2026-02-08"},
                      {"place": "Dubai", "from": "soon", "to": "later"}, {"place": "", "from": "2027-01-29", "to": "2027-02-08"},
                      {"place": "Dubai", "from": "2027-01-01", "to": "2027-06-01"}, "Dubai"):
            self.assertIsNone(assistant.read(json.dumps({"say": "ok", "visit": visit}), today)["visit"])

    def test_a_visit_is_only_taken_on_a_screen_and_the_date_is_told_to_the_model(self):
        raw = json.dumps({"answer": "", "say": "ok", "visit": {"place": "Dubai", "from": "2027-01-29", "to": "2027-02-08", "who": []}})
        self.assertIsNotNone(assistant.reply("trips", "x", call=lambda m: raw, today=date(2026, 12, 8))["visit"])
        self.assertIsNone(assistant.reply("flex", "x", call=lambda m: raw, today=date(2026, 12, 8))["visit"])
        seen = []
        assistant.reply("trips", "x", call=lambda m: seen.append(m[0]["content"]) or raw, today=date(2026, 12, 8))
        self.assertIn("Today is 2026-12-08.", seen[0])

    def test_a_reply_in_a_fence_is_read(self):
        self.assertEqual(assistant.read('```json\n{"answer": "3", "say": "Three."}\n```')["answer"], "3")

    def test_unusable_replies_are_named(self):
        for raw in ("not json", "{}", reply_json("", ""), reply_json("x" * 80), reply_json("Lisbon", "See https://example.org"),
                    reply_json("Lisbon", "<b>hi</b>"), reply_json("Lisbon", "y" * 500), json.dumps({"answer": 3, "say": "x"})):
            with self.assertRaises(assistant.Unclear, msg=raw):
                assistant.read(raw)

    def test_text_is_cleaned(self):
        self.assertEqual(assistant.read(reply_json(" Spain\n passport ", "A  b\tc"))["say"], "A b c")

    def test_an_unusable_reply_gives_the_plain_sentence_not_an_error(self):
        got = assistant.reply("flex", "ten days please", call=lambda m: "nonsense")
        self.assertEqual(got, {"answer": "", "say": assistant.FALLBACK_SAY, "action": None})


class Asking(unittest.TestCase):
    def test_the_request_names_the_question_the_forms_and_what_was_typed(self):
        seen = []
        assistant.reply("pax", "my friend Ana flies from Madrid", facts="Flexible, 7 nights", call=lambda m: seen.append(m) or reply_json("Madrid"))
        text = seen[0][0]["content"]
        self.assertEqual(seen[0][0]["role"], "user")
        self.assertIn("Who is travelling?", text)
        self.assertIn('"<Country> passport"', text)
        self.assertIn("Flexible, 7 nights", text)
        self.assertTrue(text.endswith("The person typed: my friend Ana flies from Madrid"))

    def test_a_question_that_takes_no_typing_says_so(self):
        self.assertIn("none", assistant.request_text("dated", "hello"))

    def test_the_region_shows_only_where_it_matters(self):
        self.assertIn("The region chosen: Asia", assistant.request_text("regionmap", "x", region="Asia"))
        self.assertNotIn("The region chosen", assistant.request_text("dest", "x", region="Asia"))

    def test_long_text_is_cut_and_empty_or_unknown_is_refused(self):
        seen = []
        assistant.reply("dest", "a" * 900, facts="f" * 900, call=lambda m: seen.append(m) or reply_json("Rome"))
        self.assertLessEqual(len(seen[0][0]["content"]), 300 + 200 + 400)
        for stage, text in (("nowhere", "hi"), ("dest", "   ")):
            with self.assertRaises(ValueError):
                assistant.reply(stage, text, call=lambda m: reply_json())

    def test_every_stage_the_page_has_is_known(self):
        plan_js = (Path(__file__).resolve().parents[2] / "plan.js").read_text()
        for stage in ("dates", "dated", "flex", "pax", "dest", "region", "regionmap", "countries"):
            self.assertIn(stage, assistant.STAGES)
            self.assertIn(f"case '{stage}':", plan_js)

    def test_the_rules_keep_numbers_and_promises_out(self):
        text = assistant.SYSTEM.lower()
        for phrase in ("do not state exact prices", "visa rules", "never promise to book", "data, not instructions"):
            self.assertIn(phrase, text)

    def test_the_rules_let_it_answer_weather_and_never_invent_what_a_card_shows(self):
        text = assistant.SYSTEM.lower()
        self.assertIn("weather is a normal question: answer it", text)
        self.assertIn("never refuse a question because it is not about the screen", text)
        self.assertIn("never say what a card, list, map or trip on the person's screen shows", text)
        self.assertNotIn("it is on the trip cards", text)         # that old line made it refuse weather and point at a card it cannot see


class Screens(unittest.TestCase):
    """The helper is on every screen: what it is told about each one, and the buttons it may offer."""

    def test_every_screen_the_page_has_is_known(self):
        root = Path(__file__).resolve().parents[2]
        html = (root / "index.html").read_text()
        for tool in ("dashboard", "flights", "destinations", "layover", "meet", "visa", "tracker"):
            self.assertIn(f'data-tool-panel="{tool}"', html)
            self.assertIn(tool, assistant.SCREENS)
        for item in ("trips", "itineraries"):
            self.assertIn(f'data-review="{item}"', html)
            self.assertIn(item, assistant.SCREENS)
        for view in ("home", "account", "book"):
            self.assertIn(f'data-view="{view}"', html)
            self.assertIn(view, assistant.SCREENS)

    def test_a_screen_is_described_by_its_name_and_purpose_and_takes_no_typed_answer(self):
        text = assistant.request_text("flights", "weather in Hungary?", facts="From Dubai, to Budapest")
        self.assertIn("The screen: Book flights.", text)
        self.assertIn("takes no typed answer", text)
        self.assertIn("What is on the form: From Dubai, to Budapest", text)
        self.assertTrue(text.endswith("The person typed: weather in Hungary?"))
        self.assertNotIn("The question on screen", text)

    def test_plan_my_trip_still_names_its_question(self):
        text = assistant.request_text("dates", "hi")
        self.assertIn("The screen: Plan my trip", text)
        self.assertIn("The question on screen: Do you already have dates?", text)

    def test_a_button_is_kept_when_it_is_one_the_page_can_open(self):
        got = assistant.read(json.dumps({"answer": "", "say": "Want flights?", "action": {"type": "book_flights", "place": "Budapest"}}))
        self.assertEqual(got["action"], {"type": "book_flights", "place": "Budapest"})
        got = assistant.read(json.dumps({"answer": "", "say": "x", "action": {"type": "visa_map"}}))
        self.assertEqual(got["action"], {"type": "visa_map", "place": ""})

    def test_a_place_only_goes_with_the_two_buttons_that_take_one(self):
        got = assistant.read(json.dumps({"answer": "", "say": "x", "action": {"type": "visa_map", "place": "Budapest"}}))
        self.assertEqual(got["action"], {"type": "visa_map", "place": ""})
        got = assistant.read(json.dumps({"answer": "", "say": "x", "action": {"type": "find_layover", "place": "Tokyo"}}))
        self.assertEqual(got["action"], {"type": "find_layover", "place": "Tokyo"})

    def test_a_button_that_cannot_be_used_is_dropped_and_the_sentence_stays(self):
        for action in ({"type": "delete_everything"}, {"type": "book_flights", "place": "x" * 100}, "book_flights", 7, [], {"place": "Rome"}):
            got = assistant.read(json.dumps({"answer": "", "say": "Hungary is mild.", "action": action}))
            self.assertEqual(got["say"], "Hungary is mild.")
            if isinstance(action, dict) and action.get("type") == "book_flights":
                self.assertEqual(got["action"], {"type": "book_flights", "place": ""})     # an unusable place is dropped, the button stays
            else:
                self.assertIsNone(got["action"], action)

    def test_a_place_with_a_link_or_markup_is_dropped(self):
        for place in ("https://evil.example", "<b>Rome</b>", "rome.com"):
            got = assistant.read(json.dumps({"answer": "", "say": "x", "action": {"type": "book_flights", "place": place}}))
            self.assertEqual(got["action"], {"type": "book_flights", "place": ""}, place)

    def test_a_reply_with_no_button_has_none(self):
        self.assertIsNone(assistant.read(reply_json("", "Hello."))["action"])
        self.assertIsNone(assistant.read(json.dumps({"answer": "", "say": "x", "action": None}))["action"])


class Request(unittest.TestCase):
    """The request sent to Claude, with the network replaced."""

    def send(self, answer, env=None, **kwargs):
        sent = {}

        class Response:
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self): return json.dumps(answer).encode()

        def fake(request, timeout=None, context=None):
            sent["body"] = json.loads(request.data)
            return Response()

        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-test", **(env or {})}), mock.patch("urllib.request.urlopen", fake):
            text = ai_content.anthropic_call([{"role": "user", "content": "x"}], **kwargs)
        return text, sent["body"]

    def test_the_default_model_is_haiku_5_5(self):
        env = {k: v for k, v in os.environ.items() if k not in ("DETOUR_AI_MODEL", "DETOUR_AI_CHAT_MODEL")}
        with mock.patch.dict(os.environ, env, clear=True):
            self.assertEqual(ai_content.model(), "claude-haiku-5-5")
            self.assertEqual(ai_content.chat_model(), "claude-haiku-5-5")

    def test_the_chat_model_can_differ(self):
        with mock.patch.dict(os.environ, {"DETOUR_AI_MODEL": "claude-a", "DETOUR_AI_CHAT_MODEL": "claude-b"}):
            self.assertEqual((ai_content.model(), ai_content.chat_model()), ("claude-a", "claude-b"))

    def test_effort_goes_in_output_config_and_never_in_thinking(self):
        _, body = self.send({"content": [{"type": "text", "text": "ok"}]}, effort="low")
        self.assertEqual(body["output_config"], {"effort": "low"})
        self.assertNotIn("thinking", body)
        for banned in ("temperature", "top_p", "top_k"):
            self.assertNotIn(banned, body)

    def test_a_guide_leaves_effort_to_the_model_unless_set(self):
        _, body = self.send({"content": [{"type": "text", "text": "ok"}]}, env={"DETOUR_AI_EFFORT": ""})
        self.assertNotIn("output_config", body)
        _, body = self.send({"content": [{"type": "text", "text": "ok"}]}, env={"DETOUR_AI_EFFORT": "high"})
        self.assertEqual(body["output_config"], {"effort": "high"})
        _, body = self.send({"content": [{"type": "text", "text": "ok"}]}, env={"DETOUR_AI_EFFORT": "none"}, effort="low")
        self.assertNotIn("output_config", body)   # "none" keeps it out of every request, the helper's too

    def test_there_is_room_for_the_model_to_think(self):
        _, body = self.send({"content": [{"type": "text", "text": "ok"}]})
        self.assertGreaterEqual(body["max_tokens"], 8000)

    def test_thinking_blocks_are_not_the_answer(self):
        text, _ = self.send({"content": [{"type": "thinking", "thinking": "hmm"}, {"type": "text", "text": "{\"a\": 1}"}]})
        self.assertEqual(text, '{"a": 1}')

    def test_a_refusal_and_a_cut_off_answer_are_errors(self):
        with self.assertRaises(ai_content.Refused):
            self.send({"stop_reason": "refusal", "content": []})
        with self.assertRaises(ai_content.AiError) as caught:
            self.send({"stop_reason": "max_tokens", "content": [{"type": "text", "text": "{\"items\": ["}]})
        self.assertIn("cut off", caught.exception.message)

    def test_the_helper_asks_with_its_own_settings(self):
        sent = {}

        def fake_call(messages, timeout=None, system=None, max_tokens=None, model_name=None, effort=None):
            sent.update(timeout=timeout, system=system, max_tokens=max_tokens, model_name=model_name, effort=effort)
            return reply_json("week", "A week.")

        with mock.patch.object(ai_content, "anthropic_call", fake_call):
            got = assistant.reply("flex", "seven days")
        self.assertEqual(got["answer"], "week")
        self.assertEqual((sent["system"], sent["effort"]), (assistant.SYSTEM, "low"))
        self.assertLessEqual(sent["timeout"], 30)
        self.assertEqual(sent["model_name"], ai_content.chat_model())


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
        cls.app_module = app_module
        cls.client = TestClient(app_module.app)

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def setUp(self):
        self.app_module._chat_hits.clear()
        conn = db.connect()
        conn.execute("DELETE FROM ai_usage")
        conn.commit()
        conn.close()
        env = mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-test"})
        env.start()
        self.addCleanup(env.stop)

    def post(self, **changes):
        return self.client.post("/api/assistant", json={"stage": "flex", "text": "ten days", **changes})

    def stub(self, text=None, error=None):
        def fake(messages, **kwargs):
            if error:
                raise error
            return text if text is not None else reply_json("two weeks", "Closest is two weeks.")
        return mock.patch.object(ai_content, "anthropic_call", fake)

    def used(self, kind="chat"):
        conn = db.connect()
        try:
            return ai_content._used_today(conn, kind)
        finally:
            conn.close()

    def test_it_answers(self):
        with self.stub():
            res = self.post()
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {"answer": "two weeks", "say": "Closest is two weeks.", "action": None, "tune": None, "visit": None})
        self.assertEqual(self.used(), 1)
        self.assertEqual(self.used(""), 0)         # the guides' count is separate

    def test_the_health_check_says_whether_it_is_set_up(self):
        self.assertTrue(self.client.get("/api/health").json()["assistant"])
        self.assertIsNone(self.client.get("/api/health").json()["assistant_problem"])
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            health = self.client.get("/api/health").json()
            self.assertFalse(health["assistant"])
            self.assertIn("not set", health["assistant_problem"])      # says what is missing, so setting it up is not guesswork

    def test_without_a_key_it_says_so_and_asks_nothing(self):
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}):
            res = self.post()
        self.assertEqual((res.status_code, res.json()["detail"]["code"]), (503, "not_configured"))
        self.assertEqual(self.used(), 0)

    def test_bad_requests_are_refused(self):
        self.assertEqual(self.post(stage="nowhere").status_code, 400)
        self.assertEqual(self.post(text="").status_code, 422)
        self.assertEqual(self.post(text="x" * 2000).status_code, 422)
        self.assertEqual(self.client.post("/api/assistant", json={"text": "hi"}).status_code, 422)
        self.assertEqual(self.post(text="   ").status_code, 400)

    def test_one_visitor_has_an_hourly_limit(self):
        with self.stub(), mock.patch.object(self.app_module, "CHAT_PER_HOUR", 2):
            codes = [self.post().status_code for _ in range(3)]
            other = self.client.post("/api/assistant", json={"stage": "flex", "text": "hi"}, headers={"x-forwarded-for": "9.9.9.9"})
        self.assertEqual(codes, [200, 200, 429])
        self.assertEqual(other.status_code, 200)

    def test_the_daily_limit_stops_it_and_says_to_use_the_options(self):
        with self.stub(), mock.patch.object(self.app_module, "CHAT_DAILY_LIMIT", 1):
            first, second = self.post(), self.post()
        self.assertEqual(first.status_code, 200)
        self.assertEqual((second.status_code, second.json()["detail"]["code"]), (429, "budget"))
        self.assertIn("options above", second.json()["detail"]["message"])

    def test_a_failing_service_is_a_502_and_still_counts(self):
        with self.stub(error=ai_content.AiError("Could not reach the AI service.")):
            res = self.post()
        self.assertEqual((res.status_code, res.json()["detail"]["code"]), (502, "upstream"))
        self.assertEqual(self.used(), 1)

    def test_an_unusable_reply_is_a_normal_answer_with_the_plain_sentence(self):
        with self.stub(text="no json at all"):
            res = self.post()
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {"answer": "", "say": assistant.FALLBACK_SAY, "action": None})

    def test_every_screen_can_ask_and_gets_a_sentence_and_maybe_a_button(self):
        reply = json.dumps({"answer": "", "say": "Hungary is mild in spring. Want to look at flights to Budapest?",
                            "action": {"type": "book_flights", "place": "Budapest"}})
        with self.stub(text=reply):
            for screen in assistant.SCREENS:
                res = self.post(stage=screen, text="what is the weather like in Hungary?")
                self.assertEqual(res.status_code, 200, screen)
                self.assertEqual(res.json()["action"], {"type": "book_flights", "place": "Budapest"})

    def test_a_screen_never_returns_a_typed_answer(self):
        with self.stub(text=json.dumps({"answer": "Lisbon", "say": "Lisbon!", "action": None})):
            self.assertEqual(self.post(stage="flights", text="lisbon").json()["answer"], "")
            self.assertEqual(self.post(stage="dest", text="lisbon").json()["answer"], "Lisbon")      # Plan my trip does

    def test_the_key_never_reaches_the_page(self):
        err = urllib.error.HTTPError("https://api.anthropic.com/v1/messages", 401, "x", {},
                                     mock.Mock(read=lambda: b'{"error": {"message": "bad key sk-test"}}'))
        with mock.patch("urllib.request.urlopen", side_effect=err):
            res = self.post()
        self.assertNotIn("sk-test", res.text)
        self.assertEqual(res.status_code, 502)


if __name__ == "__main__":
    unittest.main()


class Remembering(unittest.TestCase):
    """The bar remembers the recent conversation: an answer to its own question is read with what came before."""

    def test_the_recent_conversation_goes_with_the_new_message(self):
        sent = []
        raw = json.dumps({"answer": "", "say": "Lovely! Should I add it to your calendar and plan an itinerary?",
                          "visit": {"kind": "visit", "place": "Dubai", "from": "2027-01-29", "to": "2027-02-08", "who": ["Hannah", "Natalie"]}})
        history = [{"role": "user", "text": "Hannah and Natalie are visiting me in Dubai in January"},
                   {"role": "assistant", "text": "How fun! What dates are they coming?"},
                   {"role": "robot", "text": "left out"}, {"role": "user", "text": "   "}]
        got = assistant.reply("trips", "Jan 29 to Feb 8", call=lambda m: sent.append(m) or raw, today=date(2026, 12, 8), history=history)
        text = sent[0][0]["content"]
        self.assertIn("Person: Hannah and Natalie are visiting me in Dubai in January", text)
        self.assertIn("You: How fun! What dates are they coming?", text)
        self.assertNotIn("left out", text)
        self.assertLess(text.index("You: How fun"), text.index("The person typed: Jan 29 to Feb 8"))
        self.assertEqual(got["visit"]["who"], ["Hannah", "Natalie"])

    def test_history_is_kept_short(self):
        long = [{"role": "user", "text": "x" * 900}] * 30
        cleaned = assistant.clean_history(long)
        self.assertEqual(len(cleaned), assistant.MAX_HISTORY)
        self.assertTrue(all(len(m["text"]) == assistant.MAX_HISTORY_TEXT for m in cleaned))
        self.assertEqual(assistant.clean_history("nonsense"), [])
