import json
import unittest

from server import itinerary_chat, screenai

ACTIONS = [{"name": "remove_item", "does": "Takes a thing out of the trip.", "args": "{id}"},
           {"name": "open", "does": "Opens a screen.", "args": "{to}"}]


class Ask(unittest.TestCase):
    def test_actions_offered_pass(self):
        seen = {}

        def call(messages, **kw):
            seen["content"] = messages[0]["content"]
            return json.dumps({"say": "I took the museum out.", "actions": [{"name": "remove_item", "args": {"id": "i_1"}}]})
        got = screenai.ask("schedule", "The days of a trip.", {"days": [{"items": [{"id": "i_1", "name": "Museum"}]}]}, ACTIONS,
                           [{"role": "user", "text": "hi"}, {"role": "assistant", "text": "Hello"}], "remove the museum", call=call)
        self.assertEqual(got["actions"], [{"name": "remove_item", "args": {"id": "i_1"}}])
        self.assertIn("remove_item", seen["content"])
        self.assertIn("i_1", seen["content"])
        self.assertIn("remove the museum", seen["content"])

    def test_an_unknown_action_is_sent_back_once(self):
        replies = iter([json.dumps({"say": "Done", "actions": [{"name": "delete_everything", "args": {}}]}),
                        json.dumps({"say": "Only answering.", "actions": []})])
        calls = []

        def call(messages, **kw):
            calls.append(messages)
            return next(replies)
        got = screenai.ask("board", "", {}, ACTIONS, [], "do it", call=call)
        self.assertEqual(got, {"say": "Only answering.", "actions": []})
        self.assertIn("delete_everything", calls[1][-1]["content"])

    def test_no_json_twice(self):
        with self.assertRaises(screenai.NoAnswer):
            screenai.ask("board", "", {}, ACTIONS, [], "hello", call=lambda m, **k: "no json")


class Brief(unittest.TestCase):
    def test_cleaned_and_kept(self):
        n = {"calls": 0}

        def call(messages, **kw):
            n["calls"] += 1
            return json.dumps({"about": "A cistern.", "highlights": ["Medusa heads", ""], "tips": ["Go early"], "how_long": "1 hour",
                               "best_time": "Opening", "cost": "about €20", "good_for": ["rainy day"], "nearby": [{"name": "Hagia Sophia", "why": "Next door"}, "x"]})
        a = screenai.brief("Basilica Cistern", "Istanbul", "Turkey", call=call)
        b = screenai.brief("basilica cistern", "Istanbul", "Turkey", call=call)
        self.assertEqual(n["calls"], 1)
        self.assertEqual(a, b)
        self.assertEqual(a["highlights"], ["Medusa heads"])
        self.assertEqual(a["nearby"], [{"name": "Hagia Sophia", "why": "Next door"}])


# A trip from the new app, as lib/tripAi.ts toDocument() sends it (a flight on the schedule, ids of both kinds)
V2_DOC = {"id": "tl", "title": "Istanbul", "depart": "2026-12-23", "people": 1, "stops": [{"name": "Istanbul", "nights": 3}],
          "days": [{"id": "d_a8413281", "stop": "Istanbul", "title": "Arrive in Istanbul", "items": [
              {"id": "i_999142a3", "when": "Afternoon", "kind": "sight", "name": "Basilica Cistern", "area": "Sultanahmet", "hours": 1, "note": ""},
              {"id": "flyue55yv5zklsa", "when": "Afternoon", "kind": "flight", "name": "Land in Istanbul", "area": "TP 1023", "hours": 0, "note": "", "time": "14:15"},
              {"id": "k3j9x0aa1b2c", "when": "Evening", "kind": "food", "name": "Kadıköy dinner", "area": "", "hours": 0, "note": "", "meal": "dinner"}]},
              {"id": "d_2", "stop": "Istanbul", "title": "Old city", "items": [{"id": "it0002", "when": "Morning", "kind": "museum", "name": "Topkapı Palace", "area": "", "hours": 2.5, "note": ""}]},
              {"id": "d_3", "stop": "Istanbul", "title": "Bazaars", "items": []},
              {"id": "d_4", "stop": "Istanbul", "title": "Home", "items": []}],
          "pool": {}}


class NewAppTrip(unittest.TestCase):
    def test_a_new_app_trip_gets_its_changes(self):
        reply = json.dumps({"say": "Galicia from day 3.", "suggestions": [], "proposal": {"summary": "Slow days, then Galicia", "auto": False, "ops": [
            {"op": "remove", "id": "i_999142a3"}, {"op": "remove", "id": "it0002"}, {"op": "place", "from": 3, "to": 4, "name": "Galicia"},
            {"op": "add", "day": 3, "name": "Santiago old town", "kind": "walk", "when": "Morning"}]}})
        got = itinerary_chat.reply(V2_DOC, [{"role": "user", "text": "remove the touristy things"}, {"role": "assistant", "text": "ok"},
                                            {"role": "user", "text": "I applied the changes."}, {"role": "user", "text": "then 26-27 in Galicia"}],
                                   call=lambda m, s: reply)
        ops = got["proposal"]["ops"]
        self.assertEqual([o["op"] for o in ops][:4], ["remove", "remove", "place", "add"])
        self.assertEqual(ops[0]["day"], 1)
