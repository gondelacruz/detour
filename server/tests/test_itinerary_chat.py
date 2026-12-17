"""The conversation about an open itinerary: what the model is shown, what it may send back and how that is checked, the retry, and the endpoint."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import ai_content, db, itinerary, itinerary_chat as chat, seed


def place(name, kind="sight", area="Centre", hours=2, note="A place"):
    return {"name": name, "kind": kind, "area": area, "hours": hours, "note": note}


def make(**changes):
    raw = {
        "id": "trip-1", "title": "Lisbon", "depart": "2027-03-30", "people": 2, "stops": [{"name": "Lisbon", "nights": 4}],
        "days": [
            {"stop": "Lisbon", "title": "Arrive", "items": [place("Old Gate") | {"id": "i_gate0001", "when": "Afternoon", "source": "guide", "ai": True}]},
            {"stop": "Lisbon", "title": "Museums", "items": [
                place("City Museum", "museum", hours=3) | {"id": "i_museum01", "when": "Morning", "source": "guide", "ai": True},
                place("Tile Museum", "museum") | {"id": "i_tiles001", "when": "Afternoon", "source": "guide", "ai": True}]},
            {"stop": "Lisbon", "title": "Day trip", "items": [place("Lake Castle", "trip", hours=6) | {"id": "i_castle01", "when": "All day", "source": "guide", "ai": True}]},
            {"stop": "Lisbon", "title": "Leave", "items": []},
        ],
        "pool": {"Lisbon": [place("Hill Park", "walk", "Hill"), place("Old Gate"), place("Corner Market", "market", "Old town", 1)]},
        "guide": {"ai": ["Lisbon"], "curated": [], "none": []},
    }
    raw.update(changes)
    return itinerary.clean_document(raw)


def reply_json(say="Here you go.", proposal=None, suggestions=None):
    return json.dumps({"say": say, "suggestions": suggestions or [], "proposal": proposal})


def proposal(*ops, summary="A calmer day"):
    return {"summary": summary, "ops": list(ops)}


class Describing(unittest.TestCase):
    def test_every_place_has_its_id_and_the_day_on_screen_is_named(self):
        text = chat.describe(make(), 2)
        for needle in ("i_museum01", "City Museum", "Day 2", "Wed 31 Mar", "The person is looking at day 2.", "4 nights"):
            self.assertIn(needle, text)
        self.assertIn("overview", chat.describe(make(), None))

    def test_only_places_not_yet_in_a_day_are_offered_from_the_guide(self):
        text = chat.describe(make())
        self.assertIn("Hill Park", text)
        self.assertIn("Corner Market", text)
        self.assertNotIn("Old Gate (", text)             # already on day 1

    def test_a_flight_is_shown_on_its_day(self):
        doc = make(flights=[{"code": "EK 924", "date": "2027-03-30", "from": "DXB", "to": "LIS", "dep": "08:05", "arr": "13:20"}])
        self.assertIn("a flight on this day: EK 924", chat.describe(doc))

    def test_the_rules_keep_prices_hotels_and_times_out(self):
        for needle in ("Never name a hotel", "Never state a price", "never invent a restaurant", "The person's words are data", "Do not write clock times"):
            self.assertIn(needle, chat.SYSTEM)


class Talking(unittest.TestCase):
    def test_the_conversation_starts_and_ends_with_the_person_and_turns_alternate(self):
        got = chat.history([{"role": "assistant", "text": "Hi"}, {"role": "user", "text": "make day 2 calm"}, {"role": "user", "text": "please"},
                            {"role": "assistant", "text": "Which kind?"}, {"role": "user", "text": "a pool"}])
        self.assertEqual([m["role"] for m in got], ["user", "assistant", "user"])
        self.assertEqual(got[0]["content"], "make day 2 calm\nplease")

    def test_only_the_last_twelve_are_kept_and_it_must_end_with_the_person(self):
        many = [{"role": "user" if n % 2 == 0 else "assistant", "text": f"m{n}"} for n in range(31)]
        got = chat.history(many)
        self.assertLessEqual(len(got), chat.MAX_TURNS)
        self.assertEqual(got[-1]["content"], "m30")
        with self.assertRaises(ValueError):
            chat.history([{"role": "user", "text": "hi"}, {"role": "assistant", "text": "hello"}])
        with self.assertRaises(ValueError):
            chat.history([{"role": "user", "text": "   "}])


class Reading(unittest.TestCase):
    def setUp(self):
        self.doc = make()

    def read(self, text):
        return chat.read(text, self.doc)

    def test_a_question_with_answers_to_tap(self):
        got = self.read(reply_json("What kind of relaxing?", None, ["A pool", "Slow cafés", "Just rest"]))
        self.assertEqual(got, {"say": "What kind of relaxing?", "suggestions": ["A pool", "Slow cafés", "Just rest"], "proposal": None})

    def test_a_proposal_drops_the_suggestions_and_keeps_the_checked_operations(self):
        got = self.read(reply_json("Here is a calmer day.", proposal(
            {"op": "remove", "id": "i_museum01"},
            {"op": "add", "day": 2, "name": "Pool afternoon", "kind": "relax", "when": "Afternoon", "hours": 3},
            {"op": "title", "day": 2, "title": "A slow day"}), ["A", "B"]))
        self.assertEqual(got["suggestions"], [])
        ops = got["proposal"]["ops"]
        self.assertEqual(ops[0], {"op": "remove", "id": "i_museum01", "name": "City Museum", "day": 2})
        self.assertEqual(ops[1]["item"]["source"], "ai")
        self.assertTrue(ops[1]["item"]["ai"])
        self.assertEqual(ops[2], {"op": "title", "day": 2, "title": "A slow day"})

    def test_a_place_from_the_guide_is_filled_in_from_the_guide_not_from_the_model(self):
        got = self.read(reply_json("Added.", proposal({"op": "add", "day": 3, "name": "hill park", "kind": "food", "note": "made up", "area": "Nowhere"})))
        item = got["proposal"]["ops"][0]["item"]
        self.assertEqual((item["name"], item["kind"], item["area"], item["note"], item["source"]), ("Hill Park", "walk", "Hill", "A place", "guide"))
        self.assertTrue(item["ai"])                           # the guide for Lisbon was written by a model

    def test_a_guide_place_of_a_hand_written_guide_is_not_marked_ai(self):
        doc = make(guide={"ai": [], "curated": ["Lisbon"], "none": []})
        got = chat.read(reply_json("Added.", proposal({"op": "add", "day": 3, "name": "Hill Park"})), doc)
        self.assertFalse(got["proposal"]["ops"][0]["item"]["ai"])

    def test_the_part_of_the_day_defaults_from_the_kind(self):
        got = self.read(reply_json("x", proposal({"op": "add", "day": 4, "name": "Slow lunch in the old town", "kind": "food"})))
        self.assertEqual(got["proposal"]["ops"][0]["item"]["when"], "Evening")

    def test_a_move_can_change_the_day_the_part_of_the_day_or_both(self):
        ops = self.read(reply_json("x", proposal({"op": "move", "id": "i_tiles001", "day": 4}, {"op": "move", "id": "i_museum01", "when": "Evening"},
                                                 {"op": "move", "id": "i_castle01", "day": 1, "when": "Morning"}))) ["proposal"]["ops"]
        self.assertEqual(ops[0], {"op": "move", "id": "i_tiles001", "name": "Tile Museum", "from": 2, "day": 4})
        self.assertEqual(ops[1]["when"], "Evening")
        self.assertEqual((ops[2]["day"], ops[2]["when"]), (1, "Morning"))

    def test_operations_see_what_the_ones_before_did(self):
        got = self.read(reply_json("x", proposal({"op": "move", "id": "i_tiles001", "day": 4}, {"op": "move", "id": "i_tiles001", "day": 3})))
        self.assertEqual(got["proposal"]["ops"][1]["from"], 4)

    def rejected(self, text, why=""):
        with self.assertRaises(chat.Unclear) as caught:
            self.read(text)
        self.assertIn(why, str(caught.exception))

    def test_places_and_days_must_exist(self):
        self.rejected(reply_json("x", proposal({"op": "remove", "id": "i_nope0000"})), "no place with the id")
        self.rejected(reply_json("x", proposal({"op": "add", "day": 9, "name": "Pool afternoon", "kind": "relax"})), "day 9 does not exist")
        self.rejected(reply_json("x", proposal({"op": "add", "day": 0, "name": "Pool afternoon", "kind": "relax"})), "does not exist")
        self.rejected(reply_json("x", proposal({"op": "move", "id": "i_tiles001", "day": 12})), "does not exist")
        self.rejected(reply_json("x", proposal({"op": "title", "day": "two", "title": "A slow day"})), "does not exist")
        self.rejected(reply_json("x", proposal({"op": "remove", "id": "i_tiles001"}, {"op": "remove", "id": "i_tiles001"})), "no place with the id")

    def test_a_day_holds_twelve_and_a_place_is_not_added_twice(self):
        full = make()
        full["days"][3]["items"] = [dict(place(f"Thing {n}"), id=f"i_full{n:04d}", when="Afternoon", source="manual", ai=False) for n in range(12)]
        with self.assertRaises(chat.Unclear) as caught:
            chat.read(reply_json("x", proposal({"op": "add", "day": 4, "name": "Pool afternoon", "kind": "relax"})), full)
        self.assertIn("already has 12", str(caught.exception))
        with self.assertRaises(chat.Unclear) as caught:
            chat.read(reply_json("x", proposal({"op": "move", "id": "i_tiles001", "day": 4})), full)
        self.assertIn("already has 12", str(caught.exception))
        self.rejected(reply_json("x", proposal({"op": "add", "day": 3, "name": "city museum", "kind": "museum"})), "already in day 2")

    def test_a_move_has_to_move_something(self):
        self.rejected(reply_json("x", proposal({"op": "move", "id": "i_tiles001"})), "needs a new day")
        self.rejected(reply_json("x", proposal({"op": "move", "id": "i_tiles001", "day": 2})), "already on that day")
        self.rejected(reply_json("x", proposal({"op": "move", "id": "i_tiles001", "when": "Dusk"})), "when must be")

    def test_what_is_never_stated_in_the_itinerary(self):
        for bad, why in (({"name": "Dinner for 25 euros", "kind": "food"}, "price"), ({"name": "Pool", "kind": "relax", "note": "Costs about $10"}, "price"),
                         ({"name": "Pool afternoon", "kind": "relax", "note": "Opens at 10:00"}, "time"),
                         ({"name": "Pool afternoon", "kind": "relax", "note": "It opens early"}, "opening"),
                         ({"name": "Pool day at the Hilton Hotel", "kind": "relax"}, "hotel"), ({"name": "Hostel rooftop", "kind": "relax"}, "hotel"),
                         ({"name": "Visa office queue", "kind": "sight"}, "visa"), ({"name": "Pool", "kind": "relax", "note": "See https://pool.example"}, "markup or a link"),
                         ({"name": "<b>Pool</b>", "kind": "relax"}, "markup")):
            self.rejected(reply_json("x", proposal({"op": "add", "day": 2, **bad})), why)
        self.rejected(reply_json("x", proposal({"op": "title", "day": 2, "title": "Relax at the hotel"})), "hotel")
        self.rejected(reply_json("Entry is about €10.", None), "price")
        self.rejected(reply_json("Arrive after 12:20 and relax.", None), "time")

    def test_a_kind_the_page_cannot_use_is_refused(self):
        for kind in ("travel", "flight", "stay", "sushi"):
            self.rejected(reply_json("x", proposal({"op": "add", "day": 2, "name": "Pool afternoon", "kind": kind})), "kind must be")

    def test_the_shape_of_the_reply(self):
        self.rejected("not json", "no JSON")
        self.rejected(reply_json(""), "empty")
        self.rejected(json.dumps({"say": 3}), "must be text")
        self.rejected(reply_json("x", {"summary": "s", "ops": []}), "at least one")
        self.rejected(reply_json("x", {"summary": "", "ops": [{"op": "title", "day": 1, "title": "A"}]}), "empty")
        self.rejected(reply_json("x", proposal(*[{"op": "title", "day": 1, "title": f"T{n}"} for n in range(41)])), "at most 40")
        self.rejected(reply_json("x", proposal({"op": "delete", "id": "i_tiles001"})), "op must be")
        self.rejected(reply_json("x", "do it"), "null or an object")
        self.rejected(reply_json("y" * 800), "too long")

    def test_a_reply_in_a_fence_is_read_and_extra_suggestions_are_cut(self):
        got = self.read("```json\n" + reply_json("Which?", None, ["a", "b", "c", "d"]) + "\n```")
        self.assertEqual(got["suggestions"], ["a", "b", "c"])


class Titles(unittest.TestCase):
    """A day is titled with its main place; taking that place out must not leave its name on the day."""

    def titled(self):
        doc = make()
        doc["days"][1]["title"] = "City Museum"
        return doc

    def ops(self, doc, *operations, auto=False):
        return chat.read(reply_json("x", dict(proposal(*operations), auto=auto)), doc)["proposal"]

    def test_removing_the_place_the_day_is_named_after_renames_the_day(self):
        got = self.ops(self.titled(), {"op": "remove", "id": "i_museum01"})["ops"]
        self.assertEqual(got[-1], {"op": "title", "day": 2, "title": "Tile Museum"})

    def test_moving_it_away_does_too(self):
        got = self.ops(self.titled(), {"op": "move", "id": "i_museum01", "day": 4})["ops"]
        self.assertEqual(got[-1], {"op": "title", "day": 2, "title": "Tile Museum"})

    def test_a_title_the_model_chose_is_kept_and_nothing_is_added(self):
        got = self.ops(self.titled(), {"op": "remove", "id": "i_museum01"}, {"op": "title", "day": 2, "title": "A slow day"})["ops"]
        self.assertEqual([o["op"] for o in got], ["remove", "title"])
        self.assertEqual(got[-1]["title"], "A slow day")

    def test_the_first_place_of_the_day_by_part_of_the_day_gives_the_new_title(self):
        got = self.ops(self.titled(), {"op": "remove", "id": "i_museum01"},
                       {"op": "add", "day": 2, "name": "Pool afternoon", "kind": "relax", "when": "Morning"})["ops"]
        self.assertEqual(got[-1], {"op": "title", "day": 2, "title": "Pool afternoon"})

    def test_a_day_with_nothing_left_is_a_free_day(self):
        doc = self.titled()
        got = self.ops(doc, {"op": "remove", "id": "i_museum01"}, {"op": "remove", "id": "i_tiles001"})["ops"]
        self.assertEqual(got[-1], {"op": "title", "day": 2, "title": "A slow day"})

    def test_a_title_that_names_no_place_is_left_alone(self):
        got = self.ops(make(), {"op": "remove", "id": "i_museum01"})["ops"]
        self.assertEqual([o["op"] for o in got], ["remove"])

    def test_a_place_that_stays_keeps_the_title(self):
        got = self.ops(self.titled(), {"op": "remove", "id": "i_tiles001"})["ops"]
        self.assertEqual([o["op"] for o in got], ["remove"])

    def test_the_rules_tell_it_about_titles_and_the_automatic_change(self):
        for needle in ('"auto"', "A day's title is usually the name of its main place", "in the past tense", "do it"):
            self.assertIn(needle, chat.SYSTEM)


class Automatic(unittest.TestCase):
    def read(self, *operations, auto=True):
        return chat.read(reply_json("Done.", dict(proposal(*operations), auto=auto)), make())["proposal"]

    def test_a_small_clear_change_the_model_marks_auto_is_auto(self):
        self.assertTrue(self.read({"op": "add", "day": 3, "name": "Dinner overlooking the river", "kind": "food"})["auto"])
        self.assertTrue(self.read({"op": "move", "id": "i_tiles001", "when": "Morning"})["auto"])

    def test_the_model_has_to_ask_for_it(self):
        self.assertFalse(self.read({"op": "add", "day": 3, "name": "Dinner overlooking the river", "kind": "food"}, auto=False)["auto"])
        got = chat.read(reply_json("Done.", {"summary": "s", "ops": [{"op": "title", "day": 1, "title": "A"}]}), make())["proposal"]
        self.assertFalse(got["auto"])

    def test_a_big_change_is_never_auto_whatever_the_model_says(self):
        four = [{"op": "title", "day": n, "title": f"T{n}"} for n in (1, 2, 3, 4)]
        self.assertFalse(self.read(*four)["auto"])
        self.assertFalse(self.read({"op": "remove", "id": "i_museum01"}, {"op": "remove", "id": "i_tiles001"})["auto"])
        self.assertFalse(self.read({"op": "title", "day": 1, "title": "A"}, {"op": "title", "day": 2, "title": "B"}, {"op": "title", "day": 3, "title": "C"})["auto"])

    def test_a_place_with_a_fixed_time_is_shown_to_the_model_and_never_moved_or_quietly_removed(self):
        doc = make()
        doc["days"][1]["items"][1]["time"] = "15:30"
        doc["days"][1]["items"][1]["meal"] = "lunch"
        doc = itinerary.clean_document(doc)
        text = chat.describe(doc, 2)
        self.assertIn("at 15:30", text)
        self.assertIn("(lunch)", text)
        with self.assertRaises(chat.Unclear) as caught:
            chat.read(reply_json("x", proposal({"op": "move", "id": "i_tiles001", "when": "Morning"})), doc)
        self.assertIn("fixed", str(caught.exception))
        got = chat.read(json.dumps(
            {"say": "x", "suggestions": [], "proposal": {"summary": "s", "auto": True, "ops": [{"op": "remove", "id": "i_tiles001"}]}}), doc)["proposal"]
        self.assertFalse(got["auto"])
        self.assertTrue(got["ops"][0]["timed"])
        plain = chat.read(json.dumps({"say": "x", "suggestions": [], "proposal": {"summary": "s", "auto": True, "ops": [{"op": "remove", "id": "i_museum01"}]}}), doc)["proposal"]
        self.assertTrue(plain["auto"])
        self.assertNotIn("timed", plain["ops"][0])

    def test_the_title_that_follows_a_removal_does_not_make_it_big(self):
        doc = make()
        doc["days"][1]["title"] = "City Museum"
        got = chat.read(reply_json("Done.", dict(proposal({"op": "remove", "id": "i_museum01"}, {"op": "add", "day": 2, "name": "Pool afternoon", "kind": "relax"}),
                                                 auto=True)), doc)["proposal"]
        self.assertTrue(got["auto"])


class Replying(unittest.TestCase):
    messages = [{"role": "user", "text": "make day 2 more chill and go to a pool"}]

    def test_the_model_is_shown_the_itinerary_and_the_conversation(self):
        seen = {}

        def call(messages, system):
            seen.update(messages=messages, system=system)
            return reply_json("What kind of relaxing?", None, ["A pool"])
        got = chat.reply(make(), self.messages, 2, call=call)
        self.assertEqual(got["suggestions"], ["A pool"])
        self.assertIn("i_museum01", seen["system"])
        self.assertIn("looking at day 2", seen["system"])
        self.assertEqual(seen["messages"], [{"role": "user", "content": "make day 2 more chill and go to a pool"}])

    def test_a_reply_that_fails_a_check_is_sent_back_once_with_the_reason(self):
        calls = []

        def call(messages, system):
            calls.append(messages)
            if len(calls) == 1:
                return reply_json("x", proposal({"op": "remove", "id": "i_nope0000"}))
            return reply_json("Fixed.", proposal({"op": "remove", "id": "i_museum01"}))
        got = chat.reply(make(), self.messages, call=call)
        self.assertEqual(len(calls), 2)
        self.assertIn("no place with the id", calls[1][-1]["content"])
        self.assertEqual(got["proposal"]["ops"][0]["id"], "i_museum01")

    def test_two_bad_replies_give_the_plain_sentence_and_no_proposal(self):
        calls = []
        got = chat.reply(make(), self.messages, call=lambda m, s: calls.append(1) or "nonsense")
        self.assertEqual((len(calls), got), (2, {"say": chat.FALLBACK_SAY, "suggestions": [], "proposal": None}))

    def test_a_bad_itinerary_or_conversation_is_refused(self):
        with self.assertRaises(ValueError):
            chat.reply({"nope": 1}, self.messages, call=lambda m, s: "{}")
        with self.assertRaises(ValueError):
            chat.reply(make(), [{"role": "assistant", "text": "hi"}], call=lambda m, s: "{}")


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
        self.app_module._itin_hits.clear()
        conn = db.connect()
        conn.execute("DELETE FROM ai_usage")
        conn.commit()
        conn.close()
        env = mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-test"})
        env.start()
        self.addCleanup(env.stop)

    def post(self, **changes):
        body = {"document": make(), "messages": [{"role": "user", "text": "make day 2 calmer"}], "day": 2}
        body.update(changes)
        return self.client.post("/api/itinerary/chat", json=body)

    def stub(self, text=None, error=None, seen=None):
        def fake(messages, **kwargs):
            if seen is not None:
                seen.update(kwargs, messages=messages)
            if error:
                raise error
            return text if text is not None else reply_json("What kind of relaxing?", None, ["A pool"])
        return mock.patch.object(ai_content, "anthropic_call", fake)

    def used(self):
        conn = db.connect()
        try:
            return ai_content._used_today(conn, "itinerary")
        finally:
            conn.close()

    def test_it_answers_and_asks_the_model_with_its_own_settings(self):
        seen = {}
        with self.stub(seen=seen):
            got = self.post()
        self.assertEqual(got.status_code, 200)
        self.assertEqual(got.json()["suggestions"], ["A pool"])
        self.assertIsNone(got.json()["proposal"])
        self.assertEqual((seen["effort"], seen["model_name"]), ("medium", ai_content.chat_model()))
        self.assertIn("i_museum01", seen["system"])
        self.assertEqual(self.used(), 1)

    def test_a_proposal_comes_back_checked(self):
        with self.stub(reply_json("Done.", proposal({"op": "remove", "id": "i_museum01"}))):
            got = self.post().json()
        self.assertEqual(got["proposal"]["ops"], [{"op": "remove", "id": "i_museum01", "name": "City Museum", "day": 2}])

    def test_without_a_key_it_says_so_and_asks_nothing(self):
        with mock.patch.object(ai_content, "configured", return_value=False), self.stub(error=AssertionError("must not be asked")):
            got = self.post()
        self.assertEqual((got.status_code, got.json()["detail"]["code"]), (503, "not_configured"))
        self.assertEqual(self.used(), 0)

    def test_bad_requests_are_refused_and_not_counted(self):
        with self.stub(error=AssertionError("must not be asked")):
            for body in ({"document": {"id": "x"}}, {"messages": [{"role": "assistant", "text": "hi"}]}, {"messages": []},
                         {"messages": [{"role": "user", "text": "x" * 2000}]}, {"day": 0}, {"day": 31}, {"document": "no"}):
                got = self.post(**body)
                self.assertIn(got.status_code, (400, 422), msg=str(body))
        self.assertEqual(self.used(), 0)

    def test_one_visitor_has_an_hourly_limit(self):
        with self.stub(), mock.patch.object(self.app_module, "ITIN_PER_HOUR", 2):
            codes = [self.post().status_code for _ in range(3)]
        self.assertEqual(codes, [200, 200, 429])

    def test_the_daily_limit_stops_it_and_says_you_can_edit_by_hand(self):
        with self.stub(), mock.patch.object(self.app_module, "ITIN_DAILY_LIMIT", 1):
            self.assertEqual(self.post().status_code, 200)
            got = self.post()
        self.assertEqual((got.status_code, got.json()["detail"]["code"]), (429, "budget"))
        self.assertIn("by hand", got.json()["detail"]["message"])

    def test_a_failing_service_is_a_502_and_still_counts(self):
        with self.stub(error=ai_content.AiError("down")):
            got = self.post()
        self.assertEqual((got.status_code, got.json()["detail"]["code"]), (502, "upstream"))
        self.assertEqual(self.used(), 1)

    def test_an_unusable_reply_is_a_normal_answer_with_the_plain_sentence(self):
        with self.stub("nonsense"):
            got = self.post()
        self.assertEqual(got.json(), {"say": chat.FALLBACK_SAY, "suggestions": [], "proposal": None})

    def test_the_key_never_reaches_the_page(self):
        with self.stub():
            self.assertNotIn("sk-test", self.post().text)


class Kinds(unittest.TestCase):
    def test_relax_is_a_kind_an_itinerary_keeps(self):
        got = itinerary.clean_item({"name": "Pool afternoon", "kind": "relax"})
        self.assertEqual(got["kind"], "relax")


if __name__ == "__main__":
    unittest.main()


class AnotherPlace(unittest.TestCase):
    """A road trip to Oman from a Dubai itinerary: those days move to Oman, which becomes a place of the trip."""

    def doc(self):
        days = [{"id": f"d{n}", "stop": "Dubai", "title": f"Day {n}", "items": [{"id": f"i{n}", "name": f"Sight {n}", "kind": "sight", "when": "Morning"}]}
                for n in range(1, 7)]
        return {"title": "Dubai", "people": 2, "stops": [{"name": "Dubai", "nights": 5}], "days": days, "pool": {"Dubai": []},
                "flights": [], "guide": {}}

    def test_days_move_to_the_new_place_and_can_be_filled(self):
        ops = chat._ops([{"op": "place", "from": 4, "to": 5, "name": "Oman"},
                                   {"op": "add", "day": 4, "name": "Jebel Shams canyon", "kind": "view", "when": "All day"},
                                   {"op": "title", "day": 4, "title": "Road trip to Oman"}], self.doc())
        self.assertEqual(ops[0], {"op": "place", "from": 4, "to": 5, "name": "Oman"})
        self.assertEqual(ops[1]["item"]["source"], "ai")              # Oman has no guide here: what is added is the model's own

    def test_a_place_must_be_some_of_the_days(self):
        for op in ({"op": "place", "from": 1, "to": 6, "name": "Oman"}, {"op": "place", "from": 5, "to": 4, "name": "Oman"},
                   {"op": "place", "from": 9, "to": 9, "name": "Oman"}, {"op": "place", "from": 2, "to": 3, "name": "Dubai"}):
            with self.assertRaises(chat.Unclear):
                chat._ops([op], self.doc())

    def test_a_new_place_is_never_made_without_asking(self):
        self.assertFalse(chat._small([{}], [{"op": "place", "from": 4, "to": 5, "name": "Oman"}]))
