"""The AI planner chat: the tools, the cards, the checks on what the model writes, and the endpoint. The model is a stand-in."""
import json
from datetime import date
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import climate, live, ai_content, db, planner, seed, itinerary

ANA = {"name": "Ana", "origin": "Madrid", "passports": ["Spain"]}
SAM = {"name": "Sam", "origin": "Dubai", "passports": ["Algeria"]}
GOING = [{"name": "Ana"}, {"name": "Sam"}]
EVIDENCE = {"who": "Ana and Sam", "nights": "5 nights"}
SAID = "Ana and Sam are going, 5 nights, somewhere warm"


def block_text(text):
    return {"type": "text", "text": text}


def block_use(name, args, use_id="toolu_1"):
    return {"type": "tool_use", "id": use_id, "name": name, "input": args}


def answer(*blocks, stop="end_turn"):
    return {"content": list(blocks), "stop_reason": stop}


class Scripted:
    """A model that says what it is told to, one answer per request, and remembers what it was asked."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.requests = []

    def __call__(self, messages, tools, system, **options):
        self.requests.append({"messages": json.loads(json.dumps(messages)), "tools": tools, "system": system, "options": options})
        return self.answers.pop(0)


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

    def people(self, *travellers):
        found, _ = planner.resolve_people(self.conn, planner.clean_travellers(list(travellers)))
        return found


class Reading(unittest.TestCase):
    def test_the_conversation_ends_with_the_person_and_starts_with_them_too(self):
        got = planner.history([{"role": "assistant", "text": "Hi"}, {"role": "user", "text": " Somewhere <b>warm</b> "}, {"role": "user", "text": "for 5 nights"}])
        self.assertEqual(got, [{"role": "user", "text": "Somewhere b warm /b for 5 nights"}])
        for bad in ([], [{"role": "assistant", "text": "Hi"}], [{"role": "user", "text": "  "}], [{"role": "robot", "text": "x"}], "no"):
            with self.assertRaises(ValueError):
                planner.history(bad)

    def test_only_the_last_messages_go_to_the_model(self):
        many = [{"role": "user" if i % 2 == 0 else "assistant", "text": f"m{i}"} for i in range(60)] + [{"role": "user", "text": "last"}]
        self.assertLessEqual(len(planner.history(many)), planner.MAX_TURNS)
        self.assertEqual(planner.history(many)[-1]["text"], "last")

    def test_a_person_needs_a_name_or_a_city_and_a_passport(self):
        got = planner.clean_travellers([ANA, {"name": "No passport", "origin": "Dubai", "passports": []}, {"origin": "", "passports": ["Spain"]}, {"origin": "Dubai", "passports": ["Spain"]}])
        self.assertEqual([t["name"] for t in got], ["Ana", "No passport", ""])          # a named person is kept with whatever is not known yet
        with self.assertRaises(ValueError):
            planner.clean_travellers([ANA] * (planner.MAX_TRAVELLERS + 1))
        self.assertEqual(planner.clean_travellers(None), [])


class Money(unittest.TestCase):
    def test_amounts_are_read_in_the_ways_they_are_written(self):
        self.assertEqual(planner.amounts("It is €1,250 or 1.250 euros, about 300 euros, 45 EUR, $50 and £7.5."), [1250, 1250, 300, 45, 50, 7.5])
        self.assertEqual(planner.amounts("5 nights for 2 people in 2027"), [])

    def test_an_amount_has_to_come_from_a_tool_or_the_person(self):
        allowed = planner.numbers_in({"total": 707.4, "lines": [{"eur": 155}], "text": "from 1,250 euros"})
        self.assertEqual(planner.unsupported("About €707 in all, with €155 for the stay and 1250 euros of flights.", allowed), [])
        self.assertEqual(planner.unsupported("It costs €999.", allowed), [999])
        self.assertEqual(planner.unsupported("Roughly €710.", allowed), [])           # read off a result and rounded a little
        self.assertEqual(planner.without_unsupported("Cairo is a good pick. It costs €999. Go in spring.", allowed), "Cairo is a good pick. Go in spring.")

    def test_the_answer_is_plain_sentences(self):
        self.assertEqual(planner.tidy("## Pick\n**Cairo** is [great](https://evil.example/x). <script>x</script> `ok`"), "Pick\nCairo is great. scriptx/script ok")


class Tools(WithDb):
    def ask_tool(self, name, args, people):
        """A tool as the model asks for it: it names who is going (by first name for people saved in the account)."""
        if people and "travellers" not in args and isinstance(args, dict):
            args = {**args, "travellers": [{"name": p["label"]} for p in people]}
        return planner.run_tool(self.conn, name, args, people)

    def test_find_destinations_makes_a_card_from_the_ranking(self):
        summary, card = self.ask_tool("find_destinations", {"nights": 5, "limit": 3}, self.people(ANA, SAM))
        self.assertEqual((card["type"], card["nights"], card["travellers"], len(card["items"])), ("destinations", 5, 2, 3))
        first = card["items"][0]
        self.assertEqual(summary["places"][0]["name"], first["name"])
        self.assertEqual(summary["places"][0]["avg_per_person_eur"], first["avg_pp_eur"])
        self.assertIn(first["basis"], ("cached", "estimate"))
        self.assertTrue(first["country"] and first["visa_label"])
        self.assertEqual([i["avg_pp_eur"] for i in card["items"]], sorted(i["avg_pp_eur"] for i in card["items"]))

    def test_a_region_and_excluded_places_are_kept_to(self):
        people = self.people(ANA)
        _, card = self.ask_tool("find_destinations", {"nights": 4, "limit": 4, "region": "Europe"}, people)
        regions = {r["name"]: r["region"] for r in self.conn.execute("SELECT name, region FROM places")}
        self.assertTrue(card["items"])
        self.assertTrue(all(regions[i["name"]] == "Europe" for i in card["items"]))
        first = card["items"][0]
        _, again = self.ask_tool("find_destinations", {"nights": 4, "limit": 4, "region": "Europe", "exclude": [first["country"]]}, people)
        self.assertTrue(all(i["country"] != first["country"] for i in again["items"]))

    def test_a_budget_and_the_visa_limit_leave_places_out(self):
        people = self.people(ANA)
        _, wide = self.ask_tool("find_destinations", {"nights": 4, "limit": 4}, people)
        _, free = self.ask_tool("find_destinations", {"nights": 4, "limit": 4, "max_visa": "free"}, people)
        self.assertTrue(all(i["visa"] == "free" for i in free["items"]))
        cheapest = wide["items"][0]["avg_pp_eur"]
        summary, card = self.ask_tool("find_destinations", {"nights": 4, "budget_per_person_eur": 1}, people)
        self.assertIsNone(card)
        self.assertEqual(summary["places"], [])

    def test_a_tool_says_what_is_wrong_in_words(self):
        people = self.people(ANA)
        for name, args, needle in (("find_destinations", {}, "nights"), ("find_destinations", {"nights": 99}, "nights"),
                                   ("price_trip", {"stops": [{"name": "Atlantis", "nights": 2}]}, "Atlantis"),
                                   ("price_trip", {"stops": []}, "one to six"),
                                   ("price_trip", {"stops": [{"name": "Lisbon", "nights": 2}, {"name": "lisbon", "nights": 1}]}, "twice"),
                                   ("check_visa", {"destination": "Narnia"}, "Narnia"), ("find_layover", {"destination": "Atlantis"}, "Atlantis"),
                                   ("nothing", {}, "no tool"), ("find_destinations", [], "object")):
            with self.assertRaises(ValueError) as caught:
                self.ask_tool(name, args, people)
            self.assertIn(needle, str(caught.exception), name)
        with self.assertRaises(ValueError) as caught:
            self.ask_tool("find_destinations", {"nights": 3}, [])
        self.assertIn("Nobody is travelling", str(caught.exception))

    def test_the_model_can_name_the_travellers_when_the_page_has_none(self):
        _, card = self.ask_tool("find_destinations", {"nights": 3, "travellers": [ANA]}, [])
        self.assertEqual(card["travellers"], 1)
        with self.assertRaises(ValueError):
            self.ask_tool("find_destinations", {"nights": 3, "travellers": [{"origin": "Nowhere", "passports": ["Spain"]}]}, [])

    def test_a_trip_is_priced_line_by_line_with_each_travellers_entry_rules(self):
        summary, card = self.ask_tool("price_trip", {"stops": [{"name": "Lisbon", "nights": 3}, {"name": "porto", "nights": 2}]},
                                         self.people(ANA, SAM))
        self.assertEqual((card["type"], card["nights"], card["people"]), ("trip", 5, 2))
        self.assertEqual([(s["name"], s["nights"], s["country"]) for s in card["stops"]], [("Lisbon", 3, "Portugal"), ("Porto", 2, "Portugal")])
        self.assertEqual([k["key"] for k in card["cost"]["lines"]], ["flights", "stay", "food", "transport", "visa"])
        self.assertEqual(card["cost"]["total_eur"], summary["total_per_person_eur"])
        self.assertEqual([t["name"] for t in card["travellers"]], ["Ana", "Sam"])
        self.assertTrue(all(t["flight_eur"] for t in card["travellers"]))
        ana, sam = card["visa"]
        self.assertEqual((ana["items"][0]["label"], ana["items"][0]["eur"]), ("Visa free", 0))
        self.assertEqual(len(sam["items"]), 1)                              # Portugal once, though it is two stops
        self.assertEqual(sam["items"][0]["country"], "Portugal")
        self.assertIsInstance(sam["items"][0]["eur"], int)
        self.assertTrue(any(e["traveller"] == "Sam" and e["country"] == "Portugal" for e in summary["entry"]))
        self.assertNotIn("passport", json.dumps(summary).lower().replace("passports", ""))

    def test_nothing_is_priced_until_it_is_known_who_is_going(self):
        for tool, args in (("find_destinations", {"nights": 3}), ("price_trip", {"stops": [{"name": "Lisbon", "nights": 3}]}),
                           ("check_visa", {"destination": "Japan"}), ("find_layover", {"destination": "Baku"})):
            with self.assertRaises(ValueError) as caught:
                planner.run_tool(self.conn, tool, args, self.people(ANA))
            self.assertIn("Nobody is travelling", str(caught.exception), tool)

    def test_a_saved_person_is_found_by_first_name_and_anyone_else_needs_a_city_and_passport(self):
        saved = self.people(ANA)
        _, card = planner.run_tool(self.conn, "find_destinations", {"nights": 3, "travellers": [{"name": "ana"}]}, saved)
        self.assertEqual(card["travellers"], 1)
        _, both = planner.run_tool(self.conn, "find_destinations", {"nights": 3, "travellers": [{"name": "Ana"}, SAM]}, saved)
        self.assertEqual(both["travellers"], 2)
        for who in ([{"name": "Bob"}], [{"name": "Ana"}, {"name": "Bob"}], [{}]):
            with self.assertRaises(ValueError) as caught:
                planner.run_tool(self.conn, "find_destinations", {"nights": 3, "travellers": who}, saved)
            self.assertIn("Cannot plan yet", str(caught.exception))
            self.assertIn("give their city as origin", str(caught.exception))
            self.assertIn("never ask for a name", str(caught.exception))
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "find_destinations", {"nights": 3, "travellers": [{"name": "Ana"}] * 9}, saved)

    def test_a_visa_check_takes_a_city_or_a_country(self):
        people = self.people(ANA, SAM)
        summary, card = self.ask_tool("check_visa", {"destination": "Tokyo"}, people)
        self.assertEqual(card["type"], "visa")
        _, by_country = self.ask_tool("check_visa", {"destination": "Japan"}, people)
        self.assertEqual(by_country["country"], "Japan")
        ana, sam = by_country["rows"]
        self.assertEqual((ana["label"], ana["group"]), ("Visa free", "free"))
        self.assertEqual(sam["group"], "visa")
        self.assertEqual(sam["fee_eur"], 91)
        self.assertEqual(sam["passport"], "Algeria")
        self.assertIn("not legal advice", card["note"])

    def test_a_layover_card_lists_the_best_three_stops(self):
        summary, card = self.ask_tool("find_layover", {"destination": "Baku", "nights": 1}, self.people(ANA))
        self.assertEqual((card["type"], card["origin"], card["destination"]), ("layover", "Madrid", "Baku"))
        self.assertLessEqual(len(card["stops"]), 3)
        self.assertTrue(all(s["ticket"].startswith("Two separate tickets") for s in card["stops"]))
        self.assertEqual([s["stop"] for s in summary["stops"]], [s["name"] for s in card["stops"]])


class Conversation(WithDb):
    def run_chat(self, model, text=SAID, travellers=(ANA, SAM)):
        return planner.reply(self.conn, [{"role": "user", "text": text}], list(travellers), call=model)

    def test_the_model_asks_for_a_tool_gets_its_result_and_answers(self):
        thinking = {"type": "thinking", "thinking": "", "signature": "sig-1"}
        model = Scripted(answer(thinking, block_use("find_destinations", {"nights": 5, "limit": 2, "travellers": GOING, "evidence": EVIDENCE}), stop="tool_use"), answer(block_text("Placeholder")))
        # the second answer needs a real amount from the first result: build it once the result is known
        first = planner.run_tool(self.conn, "find_destinations", {"nights": 5, "limit": 2, "travellers": GOING, "evidence": EVIDENCE}, self.people(ANA, SAM), said=[SAID])[1]["items"][0]
        model.answers[1] = answer(block_text(f"{first['name']} looks best: about €{first['avg_pp_eur']} a person for 5 nights, from cached fares."))
        got = self.run_chat(model)
        self.assertEqual(got["say"], f"{first['name']} looks best: about €{first['avg_pp_eur']} a person for 5 nights, from cached fares.")
        self.assertEqual([c["type"] for c in got["cards"]], ["destinations"])
        self.assertEqual(len(model.requests), 2)
        second = model.requests[1]["messages"]
        self.assertEqual(second[1], {"role": "assistant", "content": [thinking, block_use("find_destinations", {"nights": 5, "limit": 2, "travellers": GOING, "evidence": EVIDENCE})]})
        result = second[2]["content"][0]
        self.assertEqual((second[2]["role"], result["type"], result["tool_use_id"]), ("user", "tool_result", "toolu_1"))
        self.assertIn(__import__("json").dumps(first["name"])[1:-1], result["content"])
        self.assertNotIn("is_error", result)

    def test_what_the_model_is_given(self):
        model = Scripted(answer(block_text("Tell me how many nights.")))
        self.run_chat(model, travellers=[ANA, SAM, {"name": "Lost", "origin": "Nowhere", "passports": ["Spain"]}])
        sent = model.requests[0]
        self.assertEqual([t["name"] for t in sent["tools"]], ["find_destinations", "price_trip", "compare_trips", "plan_itinerary", "check_visa", "public_holidays", "show_pictures", "offer_choices", "find_layover", "find_hotels", "find_restaurants", "live_flights", "flight_dates", "meet_halfway", "open_in_app", "trip_next", "climate", "climate_picks", "edit_itinerary", "research_notes", "compare_legs", "web_search"])
        self.assertEqual(sent["tools"][-1], planner.WEB_SEARCH_TOOL)
        for needle in ("Ana, starts from Madrid", "Sam, starts from Dubai", "Lost", "Today is ", "options to offer", "DO WHAT THEY ASK", "Always write something"):
            self.assertIn(needle, sent["system"])
        for secret in ("Spain", "Algeria", "passport: "):
            self.assertNotIn(secret, sent["system"].replace("which passport", ""))
        self.assertNotIn("Algeria", json.dumps(sent["messages"]))
        self.assertEqual(sent["options"]["model_name"], planner.planner_model())
        self.assertEqual(sent["options"]["effort"], "medium")
        self.assertLessEqual(sent["options"]["timeout"], planner.STEP_SECONDS)

    def test_the_model_offers_choices_and_the_page_gets_them_cleaned(self):
        model = Scripted(answer(block_use("offer_choices", {"choices": ["Just me", "Ana and Sam", "**Someone** else", "just me", "x" * 80, "Under €999"]}), stop="tool_use"),
                         answer(block_text("Who is coming?")))
        got = self.run_chat(model)
        self.assertEqual(got["say"], "Who is coming?")
        self.assertEqual(got["cards"], [])
        self.assertEqual(got["choices"], ["Just me", "Ana and Sam", "Someone else", "x" * 40])           # no duplicate, no unsupported amount, none too long
        shown = model.requests[1]["messages"][-1]["content"][0]
        self.assertNotIn("is_error", shown)

    def test_choices_need_two_answers_and_an_answer_without_them_has_none(self):
        one = Scripted(answer(block_use("offer_choices", {"choices": ["Only one"]}), stop="tool_use"), answer(block_text("Which?")))
        got = self.run_chat(one)
        self.assertEqual(got["choices"], [])
        self.assertTrue(one.requests[1]["messages"][-1]["content"][0]["is_error"])
        self.assertEqual(self.run_chat(Scripted(answer(block_text("Which?"))))["choices"], [])
        said = self.run_chat(Scripted(answer(block_use("offer_choices", {"choices": ["Up to 500", "Up to 800 euros", "No limit"]}), stop="tool_use"), answer(block_text("Budget?"))),
                             "We have 500 each")
        self.assertEqual(said["choices"], ["Up to 500", "No limit"])           # 800 is an amount nobody said

    def test_nobody_is_assumed_to_be_going(self):
        model = Scripted(answer(block_use("find_destinations", {"nights": 5}), stop="tool_use"), answer(block_text("Who is going?")))
        got = self.run_chat(model)
        refused = model.requests[1]["messages"][-1]["content"][0]
        self.assertTrue(refused["is_error"])
        self.assertIn("has not said who is going", refused["content"])
        self.assertEqual(got["cards"], [])
        stranger = Scripted(answer(block_use("find_destinations", {"nights": 5, "travellers": [{"name": "Bob"}]}), stop="tool_use"), answer(block_text("Where does Bob start from?")))
        self.assertEqual(self.run_chat(stranger)["cards"], [])
        self.assertIn("start from", stranger.requests[1]["messages"][-1]["content"][0]["content"])

    def test_a_tool_that_fails_is_reported_to_the_model_which_can_try_again(self):
        model = Scripted(answer(block_use("price_trip", {"stops": [{"name": "Atlantis", "nights": 2}], "travellers": GOING, "evidence": EVIDENCE}), stop="tool_use"),
                         answer(block_use("price_trip", {"stops": [{"name": "Lisbon", "nights": 5}], "travellers": GOING, "evidence": EVIDENCE}, "toolu_2"), stop="tool_use"),
                         answer(block_text("Lisbon is possible.")))
        got = self.run_chat(model)
        self.assertEqual(got["say"], "Lisbon is possible.")
        failed = model.requests[1]["messages"][-1]["content"][0]
        self.assertTrue(failed["is_error"])
        self.assertIn("Atlantis", failed["content"])
        self.assertEqual([c["type"] for c in got["cards"]], ["trip"])

    def test_several_tools_at_once_each_get_a_result_but_only_one_makes_a_card(self):
        model = Scripted(answer(block_use("check_visa", {"destination": "Japan", "travellers": GOING}, "a"), block_use("check_visa", {"destination": "Egypt", "travellers": GOING}, "b"), stop="tool_use"),
                         answer(block_text("Japan first. Want Egypt next?")))
        got = self.run_chat(model)
        results = model.requests[1]["messages"][-1]["content"]
        self.assertEqual([r["tool_use_id"] for r in results], ["a", "b"])
        self.assertNotIn("is_error", results[0])
        self.assertTrue(results[1]["is_error"])
        self.assertIn("One card per message", results[1]["content"])
        self.assertEqual([c["destination"] for c in got["cards"]], ["Japan"])

    def test_it_cannot_rush_to_places_before_the_person_has_said_who_and_how_long(self):
        asks = [("find_destinations", {"nights": 5, "travellers": GOING, "evidence": EVIDENCE}, "Somewhere warm in December", "who is going"),
                ("find_destinations", {"nights": 5, "travellers": GOING, "evidence": {"who": "Ana and Sam", "nights": "5 nights"}}, "Ana and Sam, somewhere warm", "not in the person's messages"),
                ("find_destinations", {"nights": 5, "travellers": GOING}, SAID, "who is going"),
                ("find_destinations", {"nights": 7, "travellers": GOING, "evidence": EVIDENCE}, SAID, "do not say 7 nights"),
                ("price_trip", {"stops": [{"name": "Lisbon", "nights": 9}], "travellers": GOING, "evidence": EVIDENCE}, SAID, "do not say 9 nights"),
                ("find_destinations", {"nights": 5, "travellers": GOING, "evidence": {"who": "me and Bob", "nights": "5 nights"}}, SAID, "who is going")]
        for tool, args, text, needle in asks:
            model = Scripted(answer(block_use(tool, args), stop="tool_use"), answer(block_text("Who is going?")))
            got = self.run_chat(model, text)
            refused = model.requests[1]["messages"][-1]["content"][0]
            self.assertTrue(refused["is_error"], (tool, text))
            self.assertIn(needle, refused["content"].replace("words do not say", "do not say"), (tool, text))
            self.assertEqual(got["cards"], [], (tool, text))

    def test_the_person_may_say_it_all_at_once_or_in_dates(self):
        for text, nights, n in (("Ana and Sam, a week, somewhere warm", "a week", 7), ("Ana and Sam, 10-17 December", "10-17 December", 7),
                                ("Ana and Sam, two weeks", "two weeks", 14), ("Ana and Sam, a long weekend", "weekend", 2)):
            model = Scripted(answer(block_use("find_destinations", {"nights": n, "travellers": GOING, "evidence": {"who": "Ana and Sam", "nights": nights}}), stop="tool_use"),
                             answer(block_text("Here are some. Which do you like?")))
            got = self.run_chat(model, text)
            self.assertEqual([c["type"] for c in got["cards"]], ["destinations"], text)

    def test_a_message_with_two_questions_or_too_long_is_sent_back_once_then_cut(self):
        model = Scripted(answer(block_text("Nice. Who is going? And for how long?")), answer(block_text("Nice. Who is going?")))
        self.assertEqual(self.run_chat(model, "somewhere warm")["say"], "Nice. Who is going?")
        self.assertIn("more than one question", model.requests[1]["messages"][-1]["content"])
        stubborn = Scripted(answer(block_text("Nice. Who is going? And for how long?")), answer(block_text("Nice. Who is going? And for how long?")))
        self.assertEqual(self.run_chat(stubborn, "somewhere warm")["say"], "Nice. Who is going?")
        long = "A sentence that is rather long and keeps going. " * 12 + "Which one?"
        model = Scripted(answer(block_text(long)), answer(block_text(long)))
        got = self.run_chat(model, "somewhere warm")["say"]
        self.assertLessEqual(len(got), planner.MAX_SAY)
        self.assertTrue(got.endswith("Which one?"))
        self.assertIn("too long", model.requests[1]["messages"][-1]["content"])

    def test_naming_places_compares_exactly_those_and_says_which_detour_does_not_have(self):
        people = self.people(ANA, SAM)
        args = {"nights": 3, "travellers": GOING, "evidence": EVIDENCE, "places": ["Vienna", "prague", "Hallstatt", "Krakow"]}
        summary, card = planner.run_tool(self.conn, "find_destinations", {**args, "evidence": {"who": "Ana and Sam", "nights": "3 nights"}}, people,
                                         said=["Ana and Sam are going for 3 nights"])
        self.assertEqual(sorted(i["name"] for i in card["items"]), ["Kraków", "Prague", "Vienna"])
        self.assertEqual(summary["not_known_to_detour"], ["Hallstatt"])
        self.assertEqual([p["name"] for p in summary["places"]], [i["name"] for i in card["items"]])
        with self.assertRaises(ValueError) as caught:
            planner.run_tool(self.conn, "find_destinations", {**args, "places": ["Hallstatt"], "evidence": {"who": "Ana and Sam", "nights": "3 nights"}}, people,
                             said=["Ana and Sam are going for 3 nights"])
        self.assertIn("list of places Detour can price", str(caught.exception))

    def test_the_account_owner_is_me_and_the_model_is_told_so(self):
        owner = {"name": "Gonzalo", "origin": "Dubai", "passports": ["Spain"], "you": True}
        other = {"name": "Alejandra", "origin": "Madrid", "passports": ["Spain"]}
        people = self.people(owner, other)
        self.assertEqual([p["you"] for p in people], [True, False])
        self.assertEqual([p["you"] for p in self.people({**owner, "you": True}, {**other, "you": True})], [True, False])        # only one is the person
        for word in ("me", "I", "Myself"):
            who = planner._who(self.conn, {"travellers": [{"name": word}, {"name": "Alejandra"}]}, people)
            self.assertEqual([p["label"] for p in who], ["Gonzalo", "Alejandra"], word)
        with self.assertRaises(ValueError):
            planner._who(self.conn, {"travellers": [{"name": "me"}]}, self.people(other))          # nobody is "me" when the account has no owner
        model = Scripted(answer(block_text("Hi. Who is coming?")))
        planner.reply(self.conn, [{"role": "user", "text": "Plan something with me and Alejandra"}], [owner, other], call=model)
        system = model.requests[0]["system"]
        self.assertIn("Gonzalo, starts from Dubai, passport saved (this is the person you are talking to)", system)
        self.assertIn("\"me\"", system)
        self.assertIn("Vienna", system)
        self.assertIn("Prague", system)

    def test_a_refusal_for_missing_words_shows_what_the_person_wrote(self):
        with self.assertRaises(ValueError) as caught:
            planner.run_tool(self.conn, "find_destinations", {"nights": 3, "travellers": GOING, "evidence": {"who": "x y", "nights": "3 nights"}}, self.people(ANA, SAM),
                             said=["me and Ana, 3 nights from Dubai"])
        self.assertIn("me and Ana, 3 nights from Dubai", str(caught.exception))

    def test_prices_need_only_a_city_and_visas_need_the_passport(self):
        owner = {"name": "Gonzalo", "you": True}                                   # the account has no city and no passport for him yet
        people = self.people(owner, {"name": "Ana", "origin": "Madrid", "passports": ["Spain"]})
        self.assertEqual([(p["label"], p["origin"], p["codes"]) for p in people][0], ("Gonzalo", None, []))
        with self.assertRaises(ValueError) as caught:
            planner.run_tool(self.conn, "find_destinations", {"nights": 3, "travellers": [{"name": "me"}]}, people)
        self.assertIn("which city they start from", str(caught.exception))
        self.assertNotIn("passport", str(caught.exception))
        told = [{"name": "Gonzalo", "origin": "Dubai"}]                           # city given in the chat, no passport anywhere
        summary, card = planner.run_tool(self.conn, "find_destinations", {"nights": 3, "travellers": told, "places": ["Vienna", "Prague"]}, people)
        self.assertEqual(sorted(i["name"] for i in card["items"]), ["Prague", "Vienna"])
        self.assertEqual({i["visa_label"] for i in card["items"]}, {"Visa not checked"})
        self.assertIn("not checked", summary["visas"])
        summary, card = planner.run_tool(self.conn, "price_trip", {"stops": [{"name": "Vienna", "nights": 3}], "travellers": told}, people)
        self.assertEqual(card["visa"], [])
        self.assertTrue(card["cost"]["total_eur"] > 0 and card["travellers"][0]["flight_eur"])
        with self.assertRaises(ValueError) as caught:
            planner.run_tool(self.conn, "check_visa", {"destination": "Vienna", "travellers": told}, people)
        self.assertIn("passport", str(caught.exception))
        _, visa = planner.run_tool(self.conn, "check_visa", {"destination": "Vienna", "travellers": [{"name": "Gonzalo", "passports": ["Spain"]}]},
                                   self.people({"name": "Gonzalo", "you": True}))
        self.assertEqual(visa["rows"][0]["name"], "Gonzalo")

    def test_nights_the_model_suggests_are_flagged_and_words_the_person_did_not_write_are_refused(self):
        people = self.people(ANA, SAM)
        said = ["me and Sam next week, just rough prices"]
        summary, card = planner.run_tool(self.conn, "find_destinations", {"nights": 3, "travellers": GOING, "evidence": {"who": "me and Sam"}}, people, said=said)
        self.assertTrue(summary["nights_are_your_suggestion"])
        self.assertIn("3 nights is a suggestion", card["note"])
        summary, card = planner.run_tool(self.conn, "find_destinations", {"nights": 4, "travellers": GOING, "evidence": {"who": "me and Sam", "nights": "4 nights"}}, people,
                                         said=["me and Sam, 4 nights"])
        self.assertNotIn("nights_are_your_suggestion", summary)
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "find_destinations", {"nights": 4, "travellers": GOING, "evidence": {"who": "me and Sam", "nights": "4 nights"}}, people, said=said)

    def test_pictures_are_a_card_the_page_fills_in(self):
        args = {"places": [{"name": "Charles Bridge", "town": "Prague"}, {"name": "charles bridge", "town": "prague"}, {"name": "Old Town Square <b>", "town": "Prague"}, {"name": ""}]}
        summary, card = planner.run_tool(self.conn, "show_pictures", args, [])
        self.assertEqual(card, {"type": "photos", "items": [{"name": "Charles Bridge", "town": "Prague"}, {"name": "Old Town Square b", "town": "Prague"}]})
        self.assertIn("Charles Bridge, Prague", summary["shown"])
        for bad in ({}, {"places": []}, {"places": ["x"]}, {"places": [{"name": " "}]}):
            with self.assertRaises(ValueError):
                planner.run_tool(self.conn, "show_pictures", bad, [])
        model = Scripted(answer(block_use("show_pictures", {"places": [{"name": "Charles Bridge", "town": "Prague"}]}), stop="tool_use"),
                         answer(block_text("It is the classic Prague view. Which place next?")))
        got = self.run_chat(model, "Can you give me some pictures?", travellers=[])
        self.assertEqual([c["type"] for c in got["cards"]], ["photos"])
        self.assertIn("never say you cannot", model.requests[0]["system"])

    def test_the_holiday_tool_answers_from_the_calendar(self):
        model = Scripted(answer(block_use("public_holidays", {"country": "UAE", "months": 12}), stop="tool_use"), answer(block_text("National Day is on 2 December. Do you want to go then?")))
        got = self.run_chat(model, "When are the next UAE holidays?")
        result = model.requests[1]["messages"][-1]["content"][0]
        self.assertNotIn("is_error", result)
        self.assertIn("National Day", result["content"])
        self.assertEqual(got["cards"], [])
        bad = Scripted(answer(block_use("public_holidays", {"country": "Narnia"}), stop="tool_use"), answer(block_text("Which country?")))
        self.run_chat(bad, "holidays in Narnia")
        self.assertTrue(bad.requests[1]["messages"][-1]["content"][0]["is_error"])

    def test_the_same_card_is_shown_once_and_there_are_not_too_many(self):
        same = Scripted(answer(block_use("check_visa", {"destination": "Japan", "travellers": GOING}, "a"), block_use("check_visa", {"destination": "Japan", "travellers": GOING}, "b"), stop="tool_use"),
                        answer(block_text("Done.")))
        self.assertEqual(len(self.run_chat(same)["cards"]), 1)
        many = [answer(block_use("check_visa", {"destination": place, "travellers": GOING}, f"id{i}"), stop="tool_use") for i, place in enumerate(["Japan", "Egypt", "Georgia", "Turkey", "Thailand"])]
        capped = Scripted(*many, answer(block_text("Done.")))
        got = self.run_chat(capped)
        self.assertLessEqual(len(got["cards"]), planner.MAX_CARDS)

    def test_an_amount_no_tool_returned_makes_the_model_write_again(self):
        model = Scripted(answer(block_text("A week in Cairo costs €999 a person.")), answer(block_text("A week in Cairo is possible; check the cards.")))
        got = self.run_chat(model)
        self.assertEqual(got["say"], "A week in Cairo is possible; check the cards.")
        ask = model.requests[1]["messages"][-1]
        self.assertEqual(ask["role"], "user")
        self.assertIn("999", ask["content"])

    def test_an_amount_that_stays_is_taken_out_with_its_sentence(self):
        model = Scripted(answer(block_text("Cairo is a good pick. It costs €999. Go in spring.")), answer(block_text("Cairo is a good pick. It costs €999. Go in spring.")))
        self.assertEqual(self.run_chat(model)["say"], "Cairo is a good pick. Go in spring.")
        only = Scripted(answer(block_text("It costs €999.")), answer(block_text("It costs €999.")))
        self.assertEqual(self.run_chat(only)["say"], "The cards hold the numbers.")

    def test_an_amount_the_person_said_may_be_used(self):
        model = Scripted(answer(block_text("With €500 each we have room to look.")))
        self.assertEqual(self.run_chat(model, "We have 500 euros each")["say"], "With €500 each we have room to look.")

    def test_a_model_that_never_stops_asking_gives_up(self):
        loop = [answer(block_use("check_visa", {"destination": "Japan", "travellers": GOING}, f"id{i}"), stop="tool_use") for i in range(planner.MAX_ROUNDS + 2)]
        got = self.run_chat(Scripted(*loop))          # out of rounds: the card it made is still shown, not an error
        self.assertTrue(got["cards"])
        self.assertTrue(got["say"])

    def test_an_empty_answer_is_asked_again_once_then_an_error_and_markup_is_cleaned(self):
        empty = answer({"type": "thinking", "thinking": "", "signature": "s"})
        with self.assertRaises(ai_content.AiError):
            self.run_chat(Scripted(empty, empty))
        model = Scripted(empty, answer(block_text("Vienna and Prague are the classics for Christmas markets. Which kind of place do you like?")))
        self.assertTrue(self.run_chat(model, "somewhere christmassy next week")["say"].startswith("Vienna"))
        asked = model.requests[1]["messages"]
        self.assertEqual(asked[-2]["role"], "assistant")                  # what the model sent comes back unchanged, then the reminder
        self.assertIn("write your message", asked[-1]["content"])
        self.assertEqual(self.run_chat(Scripted(answer(block_text("**Cairo** [here](http://x.example) is fun."))))["say"], "Cairo here is fun.")

    def test_words_written_beside_a_tool_call_are_not_lost_when_the_next_answer_is_empty(self):
        words = "Lisbon is lovely in winter. Which kind of place do you like?"
        model = Scripted(answer(block_text(words), block_use("offer_choices", {"choices": ["A city", "A beach"]}), stop="tool_use"), answer())
        got = self.run_chat(model, "somewhere for Christmas")
        self.assertEqual((got["say"], got["choices"]), (words, ["A city", "A beach"]))

    def test_an_empty_answer_after_a_card_still_shows_the_card(self):
        use = answer(block_use("find_destinations", {"nights": 5, "limit": 2, "travellers": GOING, "evidence": EVIDENCE}), stop="tool_use")
        got = self.run_chat(Scripted(use, answer(), answer()))
        self.assertEqual([c["type"] for c in got["cards"]], ["destinations"])
        self.assertTrue(got["say"])

    def test_a_question_about_places_is_answered_without_asking_who_is_going(self):
        words = "Vienna, Prague and Strasbourg have the best Christmas markets, and next week they are all open. Do you want a big city or somewhere small?"
        model = Scripted(answer(block_text(words)))
        got = self.run_chat(model, "Hey, I'm looking to go somewhere christmassy next week, where should I go?", travellers=[])
        self.assertEqual(got["say"], words)
        self.assertEqual(len(model.requests), 1)

    def test_a_message_without_the_person_is_refused(self):
        with self.assertRaises(ValueError):
            planner.reply(self.conn, [{"role": "assistant", "text": "Hi"}], [], call=Scripted())


class TheRequest(unittest.TestCase):
    def test_a_request_with_tools_and_no_forced_tool(self):
        sent = {}

        class Reply:
            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def read(self):
                return json.dumps({"content": [{"type": "text", "text": "ok"}], "stop_reason": "end_turn"}).encode()

        def fake(request, timeout=None, context=None):
            sent.update(json.loads(request.data.decode()), timeout=timeout)
            return Reply()

        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-test"}), mock.patch("urllib.request.urlopen", fake):
            got = ai_content.anthropic_turn([{"role": "user", "content": "hi"}], planner.TOOLS, "system words", timeout=12, model_name="m", effort="medium")
        self.assertEqual(got["stop_reason"], "end_turn")
        self.assertEqual((sent["model"], sent["system"], sent["tools"], sent["output_config"], sent["timeout"]), ("m", "system words", planner.TOOLS, {"effort": "medium"}, 12))
        self.assertNotIn("tool_choice", sent)
        for tool in planner.TOOLS:
            self.assertEqual(tool["input_schema"]["type"], "object")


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
        self.app_module._planner_hits.clear()
        conn = db.connect()
        conn.execute("DELETE FROM ai_usage")
        conn.commit()
        conn.close()
        env = mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-test"})
        env.start()
        self.addCleanup(env.stop)

    def post(self, model=None, **body):
        body.setdefault("messages", [{"role": "user", "text": "Where could we go?"}])
        body.setdefault("travellers", [ANA])
        with mock.patch.object(ai_content, "anthropic_turn", model or Scripted(answer(block_text("Tell me the nights.")))):
            return self.client.post("/api/planner/chat", json=body)

    def test_an_answer_with_its_cards(self):
        model = Scripted(answer(block_use("check_visa", {"destination": "Japan", "travellers": [{"name": "Ana"}]}), stop="tool_use"), answer(block_text("Japan is visa free for you.")))
        got = self.post(model)
        self.assertEqual(got.status_code, 200)
        self.assertEqual((got.json()["say"], [c["type"] for c in got.json()["cards"]]), ("Japan is visa free for you.", ["visa"]))
        self.assertEqual(got.json()["choices"], [])

    def test_without_the_service_set_up(self):
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": ""}), mock.patch.object(ai_content, "configured", return_value=False):
            got = self.post()
        self.assertEqual((got.status_code, got.json()["detail"]["code"]), (503, "not_configured"))

    def test_a_request_that_is_not_right_is_refused_and_not_counted(self):
        for body in ({"messages": [{"role": "assistant", "text": "Hi"}]}, {"messages": [{"role": "user", "text": " "}]}):
            got = self.post(**body)
            self.assertEqual((got.status_code, got.json()["detail"]["code"]), (400, "bad_request"))
        self.assertEqual(self.post(messages=[]).status_code, 422)
        self.assertEqual(self.post(messages=[{"role": "user", "text": "x" * 2000}]).status_code, 422)
        conn = db.connect()
        self.assertEqual(ai_content._used_today(conn, "planner"), 0)
        conn.close()

    def test_a_failing_model_is_a_bad_gateway_and_still_counts(self):
        class Broken:
            def __call__(self, *a, **k):
                raise ai_content.AiError("Could not reach the AI service.")

        got = self.post(Broken())
        self.assertEqual((got.status_code, got.json()["detail"]["code"]), (502, "upstream"))
        conn = db.connect()
        self.assertEqual(ai_content._used_today(conn, "planner"), 1)
        conn.close()

    def test_limits_per_visitor_and_per_day(self):
        with mock.patch.object(self.app_module, "PLANNER_PER_HOUR", 2):
            codes = [self.post().status_code for _ in range(3)]
        self.assertEqual(codes, [200, 200, 429])
        self.app_module._planner_hits.clear()
        with mock.patch.object(self.app_module, "PLANNER_DAILY_LIMIT", 1):
            self.post()
            got = self.post()
        self.assertEqual((got.status_code, got.json()["detail"]["code"]), (429, "budget"))


ME = {"name": "Gon", "origin": "Dubai", "passports": [], "you": True}


class SixthRound(WithDb):
    """Doing what the person asks: an itinerary, a full comparison, the person using the app priced alone, and what was already shown."""

    def test_compare_trips_prices_every_line_for_each_place(self):
        said = ["Compare Prague, Vienna and Hallstatt for me, 3 nights"]
        summary, card = planner.run_tool(self.conn, "compare_trips", {"places": ["Prague", "Vienna", "Hallstatt"], "nights": 3}, self.people(ME), said=said)
        self.assertEqual(card["type"], "compare")
        self.assertEqual([c["stops"][0]["name"] for c in card["items"]], ["Prague", "Vienna"])
        self.assertEqual(card["not_known"], ["Hallstatt"])
        totals = {c["stops"][0]["name"]: c["cost"]["total_eur"] for c in card["items"]}
        self.assertEqual(card["cheapest"], min(totals, key=totals.get))
        self.assertTrue(all(c["cost"]["lines"] for c in card["items"]))
        self.assertIn("flights_eur", summary["places"][0])
        self.assertIn("Priced for you alone", card["assumed"])            # nobody said who: the person using the app
        self.assertIn("travellers_assumed", summary)
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "compare_trips", {"places": ["Prague", "Atlantis"], "nights": 3}, self.people(ME), said=said)

    def test_the_person_using_the_app_is_priced_alone_only_when_their_city_is_known(self):
        said = ["How much is Lisbon for 5 nights?"]
        summary, card = planner.run_tool(self.conn, "price_trip", {"stops": [{"name": "Lisbon", "nights": 5}]}, self.people(ME, ANA), said=said)
        self.assertEqual((card["people"], card["travellers"][0]["name"]), (1, "Gon"))
        self.assertIn("Gon alone", summary["travellers_assumed"])
        with self.assertRaises(ValueError) as err:
            planner.run_tool(self.conn, "price_trip", {"stops": [{"name": "Lisbon", "nights": 5}]}, self.people({**ME, "origin": ""}), said=said)
        self.assertIn("which city they start from", str(err.exception))
        # someone else is never assumed, even if the model names them
        summary, card = planner.run_tool(self.conn, "price_trip", {"stops": [{"name": "Lisbon", "nights": 5}], "travellers": [{"name": "Ana"}]}, self.people(ME, ANA), said=said)
        self.assertEqual([t["name"] for t in card["travellers"]], ["Gon"])

    def test_an_itinerary_from_detours_guide(self):
        said = ["Give me an itinerary for 4 nights in Prague"]
        summary, card = planner.run_tool(self.conn, "plan_itinerary", {"stops": [{"name": "Prague", "nights": 4}]}, self.people(ME), said=said)
        self.assertEqual((card["type"], card["source"], card["nights"]), ("itinerary", "guide", 4))
        self.assertEqual(len(card["doc"]["days"]), len(summary["days"]))
        self.assertGreaterEqual(len(card["doc"]["days"]), 4)
        self.assertTrue(all(d["items"] for d in card["doc"]["days"][1:]))
        self.assertEqual(card["doc"]["id"], planner.ITIN_DRAFT_ID)
        self.assertEqual(card["trip"]["type"], "trip")                    # so the person can save it
        self.assertEqual(card["stops"][0]["country"], "Czechia")

    def test_an_itinerary_the_model_writes_is_cleaned(self):
        days = [{"title": "Christmas markets", "places": [
                    {"name": "Old Town Square Christmas market", "when": "Evening", "kind": "market", "note": "Mulled wine for 5 euros"},
                    {"name": "Charles Bridge", "when": "Morning", "kind": "sight", "note": "Go at 7:30 before the crowds"},
                    {"name": "Lunch for €12", "when": "Afternoon", "kind": "food"}]},
                {"title": "Castle", "places": [{"name": "Prague Castle", "when": "Morning", "kind": "castle"}]}]
        summary, card = planner.run_tool(self.conn, "plan_itinerary", {"stops": [{"name": "Prague", "nights": 2}], "focus": "Christmas markets", "days": days}, self.people(ME), said=["x"])
        first = card["doc"]["days"][0]["items"]
        self.assertEqual([i["name"] for i in first], ["Charles Bridge", "Old Town Square Christmas market"])      # in order of the day; the priced lunch dropped
        self.assertEqual([i["note"] for i in first], ["", ""])                                                   # no clock time, no price
        self.assertTrue(all(i["ai"] for i in first))
        self.assertEqual(card["doc"]["days"][1]["items"][0]["kind"], "sight")
        self.assertEqual((card["source"], card["focus"]), ("ai", "Christmas markets"))
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "plan_itinerary", {"stops": [{"name": "Prague", "nights": 1}], "days": days + days}, self.people(ME), said=["x"])

    def test_a_place_detour_has_no_guide_for_needs_written_days_and_has_no_price(self):
        with self.assertRaises(ValueError) as err:
            planner.run_tool(self.conn, "plan_itinerary", {"stops": [{"name": "Hallstatt", "nights": 2}]}, self.people(ME), said=["x"])
        self.assertIn("write the days yourself", str(err.exception))
        _, card = planner.run_tool(self.conn, "plan_itinerary", {"stops": [{"name": "Hallstatt", "nights": 1}], "days": [{"title": "Old town", "places": [{"name": "Hohensalzburg Fortress", "when": "Morning", "kind": "sight"}]}]}, self.people(ME), said=["x"])
        self.assertIsNone(card["trip"])
        self.assertFalse(card["stops"][0]["known"])

    def test_the_model_is_told_what_was_shown_under_each_answer(self):
        turns = planner.history([{"role": "user", "text": "Prague?"}, {"role": "assistant", "text": "Here it is.", "shown": ["trip card: Prague, 4 nights"]},
                                 {"role": "user", "text": "I said itinerary"}])
        self.assertIn("[Shown under this message: trip card: Prague, 4 nights]", turns[1]["text"])
        self.assertNotIn("Shown", turns[0]["text"])

    def test_the_prompt_tells_the_model_to_do_what_was_asked(self):
        model = Scripted(answer(block_text("Sure.")))
        planner.reply(self.conn, [{"role": "user", "text": "hi"}], [ME], call=model)
        system = model.requests[0]["system"]
        for needle in ("DO WHAT THEY ASK", "plan_itinerary", "compare_trips", "I said itinerary", "Vary how you end"):
            self.assertIn(needle, system)

    def test_an_itinerary_is_a_card_in_the_conversation(self):
        model = Scripted(answer(block_text("Here is a plan."), block_use("plan_itinerary", {"stops": [{"name": "Prague", "nights": 3}]}), stop="tool_use"),
                         answer(block_text("Here is a plan: easy first day, the castle on the second.")))
        got = planner.reply(self.conn, [{"role": "user", "text": "An itinerary for Prague please"}], [ME], call=model)
        self.assertEqual([c["type"] for c in got["cards"]], ["itinerary"])


class EighthRound(WithDb):
    """Everything the app does, from the chat: hotels, restaurants, live flights, meeting half way, buttons to any screen; no name needed."""

    HOTELS = {"properties": [{"name": "Hotel Amira", "rate_per_night": {"extracted_lowest": 82}, "total_rate": {"extracted_lowest": 246}, "overall_rating": 4.8,
                              "reviews": 1500, "extracted_hotel_class": 3, "gps_coordinates": {"latitude": 41.005, "longitude": 28.975},
                              "images": [{"thumbnail": "https://lh5.googleusercontent.com/a.jpg"}, {"thumbnail": "https://evil.example/b.jpg"}]},
                             {"name": "Far Away Inn", "rate_per_night": {"extracted_lowest": 20}, "gps_coordinates": {"latitude": 45.0, "longitude": 35.0}}]}
    FOOD = {"local_results": [{"title": "Karaköy Lokantası", "rating": 4.6, "reviews": 5000, "price": "€€", "type": "Turkish restaurant",
                               "gps_coordinates": {"latitude": 41.02, "longitude": 28.98}, "thumbnail": "https://lh5.googleusercontent.com/r.jpg"}]}
    FLIGHTS = {"best_flights": [{"price": 170, "total_duration": 300, "flights": [{"departure_airport": {"id": "DXB", "name": "Dubai", "time": "2026-12-18 08:05"},
               "arrival_airport": {"id": "IST", "name": "Istanbul", "time": "2026-12-18 12:05"}, "airline": "Turkish Airlines", "flight_number": "TK 761", "duration": 300}]}]}

    def setUp(self):
        self.asked = []
        def fetch(params):
            self.asked.append(params)
            return {"google_hotels": self.HOTELS, "google_maps": self.FOOD, "google_flights": self.FLIGHTS}[params["engine"]]
        self.patches = [mock.patch.object(live, "fetch", fetch), mock.patch.object(live, "configured", lambda: True)]
        for p in self.patches:
            p.start()
        self.conn.execute("DELETE FROM place_cache")
        live._cache.clear()

    def tearDown(self):
        for p in self.patches:
            p.stop()

    def test_a_friend_needs_only_a_city_never_a_name(self):
        me = {"name": "Gon", "origin": "Dubai", "passports": [], "you": True}
        said = ["Me and my friend from Berlin, Istanbul for 3 nights"]
        _, card = planner.run_tool(self.conn, "price_trip", {"stops": [{"name": "Istanbul", "nights": 3}], "travellers": [{"name": "me"}, {"origin": "Berlin"}],
                                                             "evidence": {"who": "Me and my friend from Berlin"}}, self.people(me), said=said)
        self.assertEqual([(t["name"], t["origin"]) for t in card["travellers"]], [("Gon", "Dubai"), ("Friend", "Berlin")])
        self.assertTrue(all(t["flight_eur"] for t in card["travellers"]))

    def test_hotels_are_googles_with_their_pictures(self):
        summary, card = planner.run_tool(self.conn, "find_hotels", {"city": "Istanbul", "check_in": "2026-12-18", "check_out": "2026-12-21", "near": "Sultanahmet"},
                                         self.people(ANA), said=["x"], today=date(2026, 11, 27))
        self.assertEqual(card["type"], "hotels")
        self.assertEqual([h["name"] for h in card["items"]], ["Hotel Amira"])                 # the one far from the city is left out
        self.assertEqual(card["items"][0]["images"], ["https://lh5.googleusercontent.com/a.jpg"])   # only Google's image servers
        self.assertEqual((card["nights"], card["adults"]), (3, 2))
        self.assertEqual(summary["hotels"][0]["per_night"], 82)
        self.assertEqual(self.asked[0]["check_in_date"], "2026-12-18")
        self.assertIn("near Sultanahmet", self.asked[0]["q"])
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "find_hotels", {"city": "Istanbul", "check_in": "2026-11-01", "check_out": "2026-11-03"}, [], today=date(2026, 11, 27))

    def test_restaurants_come_with_googles_picture(self):
        _, card = planner.run_tool(self.conn, "find_restaurants", {"city": "Istanbul", "what": "dinner", "near": "Galata"}, [], said=["x"])
        self.assertEqual((card["type"], card["items"][0]["name"], card["items"][0]["photo"]), ("restaurants", "Karaköy Lokantası", "https://lh5.googleusercontent.com/r.jpg"))
        self.assertIn("dinner near Galata", self.asked[0]["q"])

    def test_live_flights_from_the_persons_own_city(self):
        me = {"name": "Gon", "origin": "Dubai", "passports": [], "you": True}
        summary, card = planner.run_tool(self.conn, "live_flights", {"destination": "Istanbul", "depart": "2026-12-18"}, self.people(me), said=["x"], today=date(2026, 11, 27))
        self.assertEqual((card["type"], card["origin"], card["options"][0]["price"], card["options"][0]["carrier"]), ("flights", "Dubai", 170, "Turkish Airlines"))
        self.assertTrue(card["options"][0]["google_url"].startswith("https://www.google.com/"))
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "live_flights", {"destination": "Istanbul", "depart": "2026-12-18"}, [], said=["x"], today=date(2026, 11, 27))

    def test_a_search_that_is_not_set_up_says_so_in_words(self):
        with mock.patch.object(live, "configured", lambda: False):
            with self.assertRaises(ValueError) as err:
                planner.run_tool(self.conn, "find_restaurants", {"city": "Istanbul"}, [], said=["x"])
        self.assertIn("not available right now", str(err.exception))

    def test_meet_halfway_puts_the_fairest_place_first(self):
        me = {"name": "Gon", "origin": "Dubai", "passports": [], "you": True}
        said = ["me and my friend from Madrid, where do we meet"]
        summary, card = planner.run_tool(self.conn, "meet_halfway", {"nights": 3, "travellers": [{"name": "me"}, {"origin": "Madrid"}],
                                                                     "evidence": {"who": "me and my friend from Madrid"}}, self.people(me), said=said)
        worst = [i["worst_pp_eur"] for i in card["items"]]
        self.assertEqual(worst, sorted(worst))
        self.assertEqual({p["name"] for p in card["items"][0]["people"]}, {"Gon", "Friend"})
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "meet_halfway", {"nights": 3, "travellers": [{"name": "me"}], "evidence": {"who": "me and my friend from Madrid"}}, self.people(me), said=said)

    def test_buttons_to_any_screen(self):
        _, card = planner.run_tool(self.conn, "open_in_app", {"screens": ["visa_map", "flight_tracker", "nonsense"]}, [])
        self.assertEqual([(i["hash"], i["label"]) for i in card["items"]], [("plan/visa", "Open Explore the map"), ("review/tracker", "Open the flight tracker")])

    def test_the_prompt_says_it_can_do_everything(self):
        model = Scripted(answer(block_text("Sure.")))
        planner.reply(self.conn, [{"role": "user", "text": "hotels?"}], [], call=model)
        for needle in ("find_hotels", "Never say you cannot find hotels or restaurants", "NEVER ask for a name", "everything the app can do"):
            self.assertIn(needle, model.requests[0]["system"])


if __name__ == "__main__":
    unittest.main()


def fake_weather(lat, lon):
    """A made-up climate that gets colder away from the equator, so the tests can tell places apart."""
    base = 36 - abs(lat) * 0.4
    return [{"high": round(base + (m - 2)), "low": round(base - 9), "rain_mm": 30 + m * 3} for m in range(12)]


def saved_itinerary(**changes):
    place = lambda name, kind="sight": {"name": name, "kind": kind, "area": "Centre", "hours": 2, "note": "A place"}
    raw = {"id": "trip-1", "title": "Lisbon", "depart": "2027-03-30", "people": 2, "stops": [{"name": "Lisbon", "nights": 3}],
           "days": [{"stop": "Lisbon", "title": "Arrive", "items": [place("Old Gate") | {"id": "i_gate0001", "when": "Afternoon", "source": "guide", "ai": True}]},
                    {"stop": "Lisbon", "title": "Museums", "items": [place("City Museum", "museum") | {"id": "i_museum01", "when": "Morning", "source": "guide", "ai": True},
                                                                      place("Tile Museum", "museum") | {"id": "i_tiles001", "when": "Afternoon", "source": "guide", "ai": True}]},
                    {"stop": "Lisbon", "title": "Leave", "items": []}],
           "pool": {"Lisbon": [place("Hill Park", "walk")]}, "guide": {"ai": ["Lisbon"], "curated": [], "none": []}, "rev": 4}
    raw.update(changes)
    return raw


class NinthRound(WithDb):
    """Typical weather by month, and changing a saved itinerary from the chat."""

    def setUp(self):
        self.asked = []
        def fetch(lat, lon, opener=None):
            self.asked.append((lat, lon))
            return fake_weather(lat, lon)
        self.patch = mock.patch.object(climate, "fetch", fetch)
        self.patch.start()
        self.conn.execute("DELETE FROM climate_cache")
        self.conn.commit()

    def tearDown(self):
        self.patch.stop()

    def test_the_weather_of_a_place_is_twelve_months_from_the_source(self):
        summary, card = planner.run_tool(self.conn, "climate", {"place": "Istanbul", "month": "March"}, [])
        self.assertEqual((card["type"], card["place"], card["month"], len(card["months"])), ("climate", "Istanbul", 3, 12))
        self.assertEqual(len(summary["months"]), 12)
        self.assertTrue(summary["typical_weather_not_a_forecast"])
        self.assertIn("NASA", card["source"])
        planner.run_tool(self.conn, "climate", {"place": "Istanbul"}, [])
        self.assertEqual(len(self.asked), 1)                           # the second look is from the database

    def test_an_unknown_place_or_month_is_refused_and_a_down_source_is_said(self):
        for args in ({"place": "Atlantis"}, {"place": "Istanbul", "month": 13}, {"place": "Istanbul", "month": "Smarch"}):
            with self.assertRaises(ValueError):
                planner.run_tool(self.conn, "climate", args, [])
        with mock.patch.object(climate, "fetch", side_effect=climate.ClimateError("offline")):
            with self.assertRaises(ValueError) as err:
                planner.run_tool(self.conn, "climate", {"place": "Lisbon"}, [])
        self.assertIn("not available right now", str(err.exception))

    def test_somewhere_warm_in_a_month_ranks_places_by_their_usual_weather(self):
        summary, card = planner.run_tool(self.conn, "climate_picks", {"month": 3, "min_high_c": 22, "max_high_c": 30}, [])
        self.assertEqual(card["type"], "climate_picks")
        self.assertEqual(card["month_name"], "March")
        self.assertTrue(card["items"] and all(22 <= i["avg"] <= 30 for i in card["items"]))
        self.assertLessEqual(len(card["items"]), 5)
        middle = [abs(i["avg"] - 26) for i in card["items"]]
        self.assertEqual(middle, sorted(middle))                        # the closest to the middle of the range first
        self.assertTrue(all(set(i) >= {"name", "country", "wiki", "high", "low", "rain_mm"} for i in card["items"]))
        self.assertEqual(len(summary["places"]), len(card["items"]))

    def test_dry_ranks_the_driest_first_and_nothing_fitting_makes_no_card(self):
        _, card = planner.run_tool(self.conn, "climate_picks", {"month": 8, "dry": True, "limit": 3}, [])
        rain = [i["rain_mm"] for i in card["items"]]
        self.assertEqual(rain, sorted(rain))
        summary, none = planner.run_tool(self.conn, "climate_picks", {"month": 1, "min_high_c": 49}, [])
        self.assertIsNone(none)
        self.assertEqual(summary["places"], [])
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "climate_picks", {}, [])

    def test_when_the_source_is_down_for_every_place_it_says_so(self):
        with mock.patch.object(climate, "fetch", side_effect=climate.ClimateError("offline")):
            with self.assertRaises(ValueError):
                planner.run_tool(self.conn, "climate_picks", {"month": 3}, [])

    def test_with_no_saved_itinerary_the_tool_says_to_make_one_first(self):
        with self.assertRaises(ValueError) as err:
            planner.run_tool(self.conn, "edit_itinerary", {"request": "make day 2 lighter"}, [], itins=[])
        self.assertIn("plan_itinerary", str(err.exception))

    def test_a_change_to_a_saved_itinerary_is_a_checked_proposal(self):
        itins = planner.clean_itineraries([saved_itinerary()])
        said = json.dumps({"say": "I would take the tile museum out.", "suggestions": [], "proposal": {"summary": "A lighter day 2", "ops": [{"op": "remove", "id": "i_tiles001"}]}})
        with mock.patch.object(planner, "ITIN_CALL", lambda messages, system: said):
            summary, card = planner.run_tool(self.conn, "edit_itinerary", {"request": "make day 2 lighter", "day": 2}, [], itins=itins)
        self.assertEqual((card["type"], card["id"], card["rev"], card["summary"]), ("itin_edit", "trip-1", 4, "A lighter day 2"))
        self.assertEqual([(o["op"], o["name"], o["day"]) for o in card["ops"]], [("remove", "Tile Museum", 2)])
        self.assertFalse(card["auto"])
        self.assertEqual(summary["changes"], 1)
        self.assertIn("nothing is changed until the person presses Accept", summary["note"])

    def test_an_unchecked_proposal_never_reaches_the_page(self):
        itins = planner.clean_itineraries([saved_itinerary()])
        bad = json.dumps({"say": "ok", "suggestions": [], "proposal": {"summary": "x", "ops": [{"op": "remove", "id": "nope"}]}})
        with mock.patch.object(planner, "ITIN_CALL", lambda messages, system: bad):
            summary, card = planner.run_tool(self.conn, "edit_itinerary", {"request": "drop something"}, [], itins=itins)
        self.assertIsNone(card)
        self.assertTrue(summary["nothing_changed"])

    def test_a_question_from_the_editor_goes_back_to_the_person(self):
        itins = planner.clean_itineraries([saved_itinerary()])
        asking = json.dumps({"say": "Which day do you want to make lighter?", "suggestions": ["Day 1", "Day 2"], "proposal": None})
        with mock.patch.object(planner, "ITIN_CALL", lambda messages, system: asking):
            summary, card = planner.run_tool(self.conn, "edit_itinerary", {"request": "lighter"}, [], itins=itins)
        self.assertIsNone(card)
        self.assertEqual(summary["editor_says"], "Which day do you want to make lighter?")

    def test_the_itinerary_is_chosen_by_id_and_a_wrong_id_is_refused(self):
        itins = planner.clean_itineraries([saved_itinerary(), saved_itinerary(id="trip-2", title="Porto")])
        self.assertEqual([d["id"] for d in itins], ["trip-1", "trip-2"])
        with self.assertRaises(ValueError) as err:
            planner.run_tool(self.conn, "edit_itinerary", {"request": "x", "itinerary_id": "trip-9"}, [], itins=itins)
        self.assertIn("trip-2 (Porto)", str(err.exception))

    def test_only_whole_itineraries_are_kept_and_at_most_three(self):
        raw = [saved_itinerary(id=f"t{i}") for i in range(5)] + [{"id": "broken"}, "no", None]
        self.assertEqual(len(planner.clean_itineraries(raw)), 3)
        self.assertEqual(planner.clean_itineraries([{"id": "broken"}, "no"]), [])

    def test_the_model_is_told_which_itineraries_are_saved_and_the_cards_are_one_per_message(self):
        model = Scripted(answer(block_text("Which day?")))
        planner.reply(self.conn, [{"role": "user", "text": "make day 2 lighter"}], [ANA], call=model, itineraries=[saved_itinerary()])
        system = model.requests[0]["system"]
        self.assertIn('id trip-1 is "Lisbon" (3 days in Lisbon)', system)
        self.assertIn("climate_picks", system)
        model = Scripted(answer(block_text("Hello.")))
        planner.reply(self.conn, [{"role": "user", "text": "hi"}], [ANA], call=model)
        self.assertIn("no saved itinerary yet", model.requests[0]["system"])
        for tool in ("climate", "climate_picks", "edit_itinerary"):
            self.assertIn(tool, planner.CARD_TOOLS)

    def test_the_endpoint_passes_the_saved_itineraries_to_the_planner(self):
        from server import app as web
        seen = {}
        def fake(conn, messages, travellers, call=None, today=None, itineraries=None):
            seen["it"] = itineraries
            return {"say": "ok", "cards": [], "choices": []}
        with mock.patch.object(planner, "reply", fake), mock.patch.object(ai_content, "configured", lambda: True):
            client = TestClient(web.app)
            got = client.post("/api/planner/chat", json={"messages": [{"role": "user", "text": "hi"}], "itineraries": [saved_itinerary()]})
        self.assertEqual(got.status_code, 200)
        self.assertEqual(seen["it"][0]["id"], "trip-1")


class Variety(unittest.TestCase):
    def test_a_shortlist_spreads_over_countries_and_changes_with_the_conversation(self):
        results = [{"destination": {"name": f"City {i}", "country_code": "AA" if i < 10 else f"B{i}", "wiki": "x"}, "group": {"avg_total_pp_eur": 100 + i}} for i in range(30)]
        one = planner._spread(results, 4, "first chat")
        self.assertEqual(len(one), 4)
        self.assertEqual(len({r["destination"]["country_code"] for r in one}), 4)
        self.assertEqual([r["group"]["avg_total_pp_eur"] for r in one], sorted(r["group"]["avg_total_pp_eur"] for r in one))
        others = {tuple(r["destination"]["name"] for r in planner._spread(results, 4, f"chat {n}")) for n in range(8)}
        self.assertGreater(len(others), 1)


class FlightDates(unittest.TestCase):
    """flight_dates: the best real flights over a stretch of time, for each destination and each traveller's city."""

    @classmethod
    def setUpClass(cls):
        from server.tests.test_airports import seeded
        cls.conn = seeded()

    def test_the_cheapest_pair_wins_and_the_searches_stay_within_the_limit(self):
        from datetime import date as _date
        calls = []

        def search(conn, a, b, leave, back, **kw):
            calls.append((a, b, leave, back))
            price = 300 - (leave.toordinal() % 7) * 10
            return {"options": [{"price": price, "carrier": "Air", "stops": 0, "minutes": 400, "depart": 600, "arrive": 1000,
                                 "hubs": [], "segments": [{"from": "DXB", "to": "HAN", "number": "AA 1", "airline": "Air"}]}],
                    "google_url": "https://www.google.com/travel/flights"}
        people = [{"label": "Gonzalo", "you": True, "origin": {"name": "Dubai"}, "codes": []}]
        summary, card = planner._flight_dates(self.conn, {"destinations": ["Hanoi", "Madrid"], "origins": ["Dubai", "Beijing"],
                                                          "nights": 3, "weekend": True},
                                              people, today=_date(2027, 1, 4), search=search)
        self.assertLessEqual(len(calls), planner.FLIGHT_DATES_SEARCHES)
        self.assertEqual(card["type"], "flight_dates")
        self.assertEqual({i["destination"] for i in card["items"]}, {"Hanoi", "Madrid"})
        for item in card["items"]:
            self.assertEqual({r["origin"] for r in item["per_person"]}, {"Dubai", "Beijing"})
            for r in item["per_person"]:
                leave, back = _date.fromisoformat(r["depart"]), _date.fromisoformat(r["return"])
                self.assertEqual((back - leave).days, 3)
                self.assertTrue({5, 6} <= {_date.fromordinal(leave.toordinal() + k).weekday() for k in range(4)})      # a whole weekend
        # Beijing searches every one of its airports
        self.assertTrue(any("PEK" in a and "PKX" in a for a, *_ in calls))

    def test_the_planner_is_told_to_use_it_for_flights_over_the_coming_months(self):
        self.assertIn("flight_dates", planner.TOOL_NAMES)
        self.assertIn("never answer that with compare_trips", planner.SYSTEM)

    def test_hanoi_is_a_place_detour_can_price(self):
        named, missing = planner._named_places(self.conn, ["Hanoi", "Hanoi (HAN)", "HAN"])
        self.assertEqual((named, missing), (["Hanoi"], []))


class WeatherAndNames(unittest.TestCase):
    """Weather compared across cities, the warmest places of one region, other names of cities and no airport codes."""

    @classmethod
    def setUpClass(cls):
        from server.tests.test_airports import seeded
        cls.conn = seeded()

    @staticmethod
    def fake_many(conn, points, fetcher=None, now=None, fetch_missing=True):
        # warmer the further south: the latitude decides the daytime high
        return [{"months": [{"high": round(40 - abs(lat) / 2 + m), "low": 5, "rain_mm": 20} for m in range(12)], "fetched_at": "2026-12-01"}
                for lat, lon in points]

    def test_several_cities_compared_in_one_card(self):
        with mock.patch.object(climate, "many", side_effect=self.fake_many):
            summary, card = planner.run_tool(self.conn, "climate", {"places": ["Sevilla", "Athens", "Valencia", "Faro"], "months": [1, 2]}, [])
        self.assertEqual(card["type"], "climate_compare")
        self.assertEqual([i["name"] for i in card["items"]], ["Seville", "Athens", "Valencia, Spain", "Faro"])
        self.assertEqual(card["month_names"], ["January", "February"])
        self.assertNotIn("not_found", summary)

    def test_warmest_in_europe_stays_in_europe(self):
        with mock.patch.object(climate, "many", side_effect=self.fake_many):
            summary, card = planner.run_tool(self.conn, "climate_picks", {"month": 1, "region": "Europe"}, [])
        regions = {r["region"] for r in self.conn.execute("SELECT region FROM places WHERE name IN (%s)" % ",".join("?" * len(card["items"])),
                                                          [i["name"] for i in card["items"]])}
        self.assertEqual(regions, {"Europe"})
        self.assertIn("in Europe", card["what"])

    def test_answers_never_show_airport_codes(self):
        self.assertEqual(planner.tidy("Brazzaville (BZV) and Beijing (PEK, PKX) are cheap."), "Brazzaville and Beijing are cheap.")


class EditAndBookATrip(unittest.TestCase):
    """A liked trip from Plan my trip taken to the AI: its dates go on the card, and "save" or "book" is done by the app."""

    @classmethod
    def setUpClass(cls):
        from server.tests.test_airports import seeded
        cls.conn = seeded()

    def test_the_dates_said_go_on_the_trip_card(self):
        _, card = planner.run_tool(self.conn, "price_trip", {"stops": [{"name": "Lisbon", "nights": 3}, {"name": "Madrid", "nights": 2}], "depart": "2027-06-03", "travellers": [ANA]},
                                   [], today=date(2026, 12, 8))
        self.assertEqual((card["depart"], card["return"]), ("2027-06-03", "2027-06-08"))

    def test_a_past_or_unreadable_date_is_left_off(self):
        for depart in ("2025-01-01", "soon"):
            _, card = planner.run_tool(self.conn, "price_trip", {"stops": [{"name": "Lisbon", "nights": 3}], "depart": depart, "travellers": [ANA]}, [], today=date(2026, 12, 8))
            self.assertNotIn("depart", card)

    def test_save_is_a_card_the_app_acts_on(self):
        _, card = planner.run_tool(self.conn, "trip_next", {"action": "save"}, [])
        self.assertEqual(card, {"type": "trip_next", "action": "save"})
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "trip_next", {"action": "delete"}, [])
        with self.assertRaises(ValueError):
            planner.run_tool(self.conn, "trip_next", {"action": "book"}, [])        # booking needs the trip's places

    def test_book_finds_the_flights_in_the_chat(self):
        def search(conn, a, b, leave, back, **kw):
            return {"options": [{"price": 240, "carrier": "Air", "stops": 0, "minutes": 400, "depart": 600, "arrive": 1000, "hubs": [],
                                 "segments": [{"from": "DXB", "to": "LIS", "number": "AA 1", "airline": "Air"}]}],
                    "google_url": "https://www.google.com/travel/flights"}
        summary, card = planner._trip_next(self.conn, {"action": "book", "places": ["Lisbon", "Madrid"], "origins": ["Dubai"],
                                                       "depart": "2027-06-03", "return": "2027-06-08", "nights": 5},
                                           [], today=date(2026, 12, 8), search=search)
        self.assertEqual(card["type"], "flight_dates")
        self.assertEqual(card["book"]["places"], ["Lisbon", "Madrid"])
        self.assertEqual((card["book"]["depart"], card["book"]["return"]), ("2027-06-03", "2027-06-08"))
        row = card["items"][0]["per_person"][0]
        self.assertEqual((row["origin"], row["depart"], row["return"]), ("Dubai", "2027-06-03", "2027-06-08"))


class Research(unittest.TestCase):
    """The research edge: web pages found by the model's searches, the research card made from them, and travel days compared live."""

    @classmethod
    def setUpClass(cls):
        from server.tests.test_airports import seeded
        cls.conn = seeded()

    SEARCHED = {"type": "web_search_tool_result", "tool_use_id": "srvtoolu_1", "content": [
        {"type": "web_search_result", "url": "https://wikivoyage.org/wiki/Bangkok", "title": "Bangkok – Wikivoyage", "encrypted_content": "x"},
        {"type": "web_search_result", "url": "https://www.reddit.com/r/ThailandTourism/x", "title": "How long in Bangkok?", "encrypted_content": "y"}]}

    def test_the_pages_a_search_returned_are_kept(self):
        found = planner.web_sources([self.SEARCHED, {"type": "text", "text": "x", "citations": [{"url": "https://example.org/a", "title": "A"}]},
                                     {"type": "text", "text": "y", "citations": [{"url": "javascript:alert(1)"}]}], {})
        self.assertEqual(set(found), {"https://wikivoyage.org/wiki/Bangkok", "https://www.reddit.com/r/ThailandTourism/x", "https://example.org/a"})

    def test_the_research_card_keeps_only_sources_that_were_searched_and_no_invented_prices(self):
        sources = planner.web_sources([self.SEARCHED], {})
        summary, card = planner.research_notes({
            "place": "Bangkok", "stay": {"days": "3 to 4 days", "why": "Enough for the temples, a market and a day trip."},
            "route": "Bangkok → Chiang Mai → Krabi",
            "findings": [{"title": "Most stay 3 days", "text": "Most travellers spend three days before heading north.", "source": "https://www.reddit.com/r/ThailandTourism/x"},
                         {"title": "Invented", "text": "A guide said so.", "source": "https://made-up.example/page"},
                         {"title": "Cheap", "text": "Street food costs €2 a plate."}],
            "nearby": [{"name": "Ayutthaya", "kind": "day trip", "how": "1.5 h by train"}, {"name": "", "kind": "road trip"}],
            "add_city": {"city": "Pattaya", "verdict": "skip", "why": "It adds a travel day for little."}}, sources)
        self.assertEqual(card["type"], "research")
        self.assertEqual(card["basis"], "web")
        self.assertEqual(card["findings"][0]["source"]["url"], "https://www.reddit.com/r/ThailandTourism/x")
        self.assertNotIn("source", card["findings"][1])                       # a page the search did not return is not linked
        self.assertEqual(len(card["findings"]), 2)                             # the finding with an invented price is dropped
        self.assertEqual([n["name"] for n in card["nearby"]], ["Ayutthaya"])
        self.assertEqual(card["add_city"]["verdict"], "skip")
        self.assertEqual([s["url"] for s in card["sources"]], ["https://www.reddit.com/r/ThailandTourism/x"])
        with self.assertRaises(ValueError):
            planner.research_notes({"place": "Bangkok"}, sources)

    def test_a_research_card_without_searches_says_it_is_general_knowledge(self):
        _, card = planner.research_notes({"place": "Lisbon", "stay": {"days": "3 days"}}, {})
        self.assertEqual((card["basis"], card["sources"]), ("knowledge", []))

    def test_a_travel_day_compares_each_option_live(self):
        def search(conn, a, b, leave, back, **kw):
            price = {"HKT": 45, "USM": 160}.get(str(b).split(",")[0], 30)
            return {"options": [{"price": price, "carrier": "Air", "stops": 0, "minutes": 80, "depart": 600, "arrive": 680, "hubs": [],
                                 "segments": [{"from": "BKK", "to": "HKT", "number": "AA 1", "airline": "Air"}]},
                                {"price": price + 40, "carrier": "Fast", "stops": 0, "minutes": 65, "depart": 700, "arrive": 765, "hubs": [],
                                 "segments": [{"from": "BKK", "to": "HKT", "number": "AA 2", "airline": "Fast"}]}],
                    "google_url": "https://www.google.com/travel/flights"}
        summary, card = planner._compare_legs(self.conn, {"from": "Bangkok", "day": "2027-01-12", "options": [
            {"to": "Phuket"}, {"to": "Koh Samui"}, {"to": "Surat Thani", "note": "then the ferry to Koh Samui"}, {"to": "Bangkok"}]},
            [], today=date(2026, 12, 8), search=search)
        self.assertEqual(card["type"], "legs")
        self.assertEqual([i["name"] for i in card["items"]], ["Phuket", "Koh Samui", "Surat Thani"])     # where the day starts is not an option
        phuket = card["items"][0]
        self.assertEqual((phuket["cheapest"]["price"], phuket["fastest"]["minutes"]), (45, 65))
        self.assertTrue(phuket["km"] > 400)
        self.assertEqual(card["items"][2]["note"], "then the ferry to Koh Samui")
        self.assertEqual(summary["best_value"], "Surat Thani")
        with self.assertRaises(ValueError):
            planner._compare_legs(self.conn, {"from": "Bangkok", "day": "2020-01-01", "options": [{"to": "Phuket"}]}, [], today=date(2026, 12, 8), search=search)

    def test_the_conversation_resumes_a_paused_search_and_shows_the_research_card(self):
        model = Scripted(
            answer(block_text("Let me look that up."), {"type": "server_tool_use", "id": "srvtoolu_1", "name": "web_search", "input": {"query": "days in Bangkok"}}, stop="pause_turn"),
            answer(self.SEARCHED, block_use("research_notes", {"place": "Bangkok", "stay": {"days": "3 days"},
                                                               "findings": [{"text": "Three days is the usual.", "source": "https://wikivoyage.org/wiki/Bangkok"}]}), stop="tool_use"),
            answer(block_text("Three days suits Bangkok, then head north or to the islands."), stop="end_turn"))
        model.answers[0]["container"] = {"id": "container_1"}
        got = planner.reply(self.conn, [{"role": "user", "text": "How long should I spend in Bangkok?"}], [], call=model)
        self.assertEqual(got["say"], "Three days suits Bangkok, then head north or to the islands.")
        self.assertEqual(got["cards"][0]["type"], "research")
        self.assertEqual(got["cards"][0]["findings"][0]["source"]["url"], "https://wikivoyage.org/wiki/Bangkok")
        self.assertEqual(model.requests[1]["messages"][-1]["role"], "assistant")          # the paused turn was sent back as it was
        self.assertEqual(model.requests[1]["options"]["container"], "container_1")

    def test_without_web_search_allowed_the_planner_still_answers(self):
        class NoWeb(Scripted):
            def __call__(self, messages, tools, system, **options):
                if any(t.get("type", "").startswith("web_search") for t in tools):
                    raise planner.ai_content.Refused("The AI service answered 400: web_search is not enabled for this organization")
                return super().__call__(messages, tools, system, **options)
        model = NoWeb(answer(block_text("Three days is plenty for Bangkok.")))
        got = planner.reply(self.conn, [{"role": "user", "text": "How long in Bangkok?"}], [], call=model)
        self.assertEqual(got["say"], "Three days is plenty for Bangkok.")

    def test_web_search_can_be_switched_off(self):
        model = Scripted(answer(block_text("Sure.")))
        with mock.patch.dict(os.environ, {"DETOUR_AI_WEB_SEARCH": "off"}):
            planner.reply(self.conn, [{"role": "user", "text": "Hi"}], [], call=model)
        self.assertNotIn("web_search", [t["name"] for t in model.requests[0]["tools"]])
