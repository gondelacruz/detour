"""AI-written city guides: what is accepted, what is kept, what happens when the model is not there, and how a deck says so."""
import json
import os
import threading
import unittest
import urllib.error
from datetime import timedelta
from unittest import mock

from server import ai_content, airports, costs, db, deck, seed


def good(**changes):
    guide = {"items": [
        {"name": "Old Gate", "area": "Old town", "kind": "sight", "hours": 2, "note": "The best light is in the morning."},
        {"name": "City Museum", "area": "Old town", "kind": "museum", "hours": 3, "note": "Closed on Mondays in winter."},
        {"name": "Hill Park", "area": "Hill", "kind": "walk", "hours": 2, "note": "Walk up for the view of the roofs."},
        {"name": "Corner Market", "area": "Old town", "kind": "food", "hours": 1, "note": "Good for a cheap lunch."},
        {"name": "Lake Castle", "area": "Lakeside", "kind": "trip", "hours": 6, "note": "Take the early train."},
    ], "stay": [{"area": "Old town", "why": "Walkable and near the station."}], "tip": "Buy a weekly transit pass."}
    guide.update(changes)
    return guide


def seeded():
    conn = db.memory()
    seed.seed(conn)
    return conn


class Reading(unittest.TestCase):
    def test_json_is_found_inside_a_fence_or_a_sentence(self):
        self.assertEqual(ai_content.extract_json('Here you go:\n```json\n{"a": 1}\n```'), {"a": 1})
        self.assertEqual(ai_content.extract_json('{"a": {"b": 2}}'), {"a": {"b": 2}})

    def test_nonsense_is_rejected(self):
        for text in ("", "no json here", "{broken", "[1, 2]"):
            with self.assertRaises(ValueError):
                ai_content.extract_json(text)

    def test_a_good_guide_is_kept_whole(self):
        guide = ai_content.validate(good())
        self.assertEqual(len(guide["items"]), 5)
        self.assertEqual(guide["stay"][0]["area"], "Old town")
        self.assertEqual(guide["tip"], "Buy a weekly transit pass.")

    def test_a_short_trip_is_a_sight_not_a_day_out(self):
        data = good()
        data["items"][4]["hours"] = 2
        self.assertEqual(ai_content.validate(data)["items"][4]["kind"], "sight")

    def test_each_kind_of_bad_answer_is_named(self):
        def bad(change):
            data = good()
            change(data)
            with self.assertRaises(ValueError) as caught:
                ai_content.validate(data)
            return str(caught.exception)

        self.assertIn("kind", bad(lambda d: d["items"][0].update(kind="nightclub")))
        self.assertIn("hours", bad(lambda d: d["items"][0].update(hours=0)))
        self.assertIn("hours", bad(lambda d: d["items"][0].update(hours=True)))
        self.assertIn("hours", bad(lambda d: d["items"][0].update(hours="2")))
        self.assertIn("twice", bad(lambda d: d["items"][1].update(name="old gate")))
        self.assertIn("at least", bad(lambda d: d.update(items=d["items"][:3])))
        self.assertIn("sight, museum", bad(lambda d: [i.update(kind="food") for i in d["items"][:3]]))
        self.assertIn("at most 2", bad(lambda d: [d["items"][3].update(kind="trip", hours=5),
                                                  d["items"].append(dict(d["items"][4], name="Second Castle"))]))
        self.assertIn("link", bad(lambda d: d["items"][0].update(note="See https://example.org for tickets")))
        self.assertIn("link", bad(lambda d: d["items"][0].update(note="Book at www.tickets.test")))
        self.assertIn("link", bad(lambda d: d["items"][0].update(note="<b>bold</b>")))
        self.assertIn("longer", bad(lambda d: d["items"][0].update(note="x" * 300)))
        self.assertIn("empty", bad(lambda d: d["items"][0].update(name="  ")))
        self.assertIn("items", bad(lambda d: d.update(items="none")))

    def test_whitespace_and_control_characters_are_cleaned(self):
        data = good()
        data["items"][0]["note"] = "  Early\n\tmorning   light \x07 "
        self.assertEqual(ai_content.validate(data)["items"][0]["note"], "Early morning light")

    def test_a_missing_tip_or_stay_is_allowed(self):
        data = good(stay=None, tip=None)
        guide = ai_content.validate(data)
        self.assertEqual((guide["stay"], guide["tip"]), ([], ""))

    def test_at_most_twelve_items_are_kept(self):
        many = [{"name": f"Place {i}", "area": "A", "kind": "sight", "hours": 1, "note": "n"} for i in range(20)]
        self.assertEqual(len(ai_content.validate(good(items=many))["items"]), ai_content.MAX_ITEMS)

    def test_the_instructions_keep_prices_and_rules_out_of_the_model_s_hands(self):
        text = ai_content.SYSTEM.lower()
        for phrase in ("no prices", "visas", "never a hotel"):
            self.assertIn(phrase, text)
        for key in ("price", "visa"):
            self.assertNotIn(key, json.dumps(good()).lower())


class Asking(unittest.TestCase):
    PLACE = {"name": "Katowice (KTW)", "town": "Katowice", "country": "Poland", "airport": "Katowice Airport"}

    def test_the_request_names_the_town_not_the_code(self):
        text = ai_content.request_text(self.PLACE)
        self.assertIn("Town or city: Katowice", text)
        self.assertIn("Its airport: Katowice Airport", text)

    def test_one_more_try_names_the_problem(self):
        seen = []
        answers = iter(["not json", json.dumps(good())])

        def call(messages):
            seen.append(messages)
            return next(answers)

        guide, made = ai_content.write_guide(self.PLACE, call)
        self.assertEqual(made, 2)
        self.assertEqual(len(guide["items"]), 5)
        self.assertIn("rejected", seen[1][-1]["content"])
        self.assertEqual(seen[1][-1]["role"], "user")

    def test_two_bad_answers_are_given_up_on(self):
        with self.assertRaises(ValueError):
            ai_content.write_guide(self.PLACE, lambda m: "{}")

    def test_the_key_is_never_in_an_error(self):
        err = urllib.error.HTTPError("https://api.anthropic.com/v1/messages", 401, "x", {},
                                     mock.Mock(read=lambda: b'{"error": {"message": "bad key sk-secret-1"}}'))
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-secret-1"}), \
                mock.patch("urllib.request.urlopen", side_effect=err):
            with self.assertRaises(ai_content.Refused) as caught:
                ai_content.anthropic_call([{"role": "user", "content": "x"}])
        self.assertNotIn("sk-secret-1", caught.exception.message)

    def test_no_key_means_not_configured(self):
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("ANTHROPIC_API_KEY", None)
            self.assertFalse(ai_content.configured())
            with self.assertRaises(ai_content.NotConfigured):
                ai_content.anthropic_call([])

    def test_the_request_has_the_key_the_model_and_the_instructions(self):
        sent = {}

        class Response:
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self): return json.dumps({"content": [{"type": "text", "text": "hello"}]}).encode()

        def fake(request, timeout=None, context=None):
            sent["headers"] = {k.lower(): v for k, v in request.header_items()}
            sent["body"] = json.loads(request.data)
            return Response()

        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-test", "DETOUR_AI_MODEL": "claude-test-1"}), \
                mock.patch("urllib.request.urlopen", fake):
            self.assertEqual(ai_content.anthropic_call([{"role": "user", "content": "x"}]), "hello")
        self.assertEqual(sent["headers"]["x-api-key"], "sk-test")
        self.assertEqual(sent["body"]["model"], "claude-test-1")
        self.assertEqual(sent["body"]["system"], ai_content.SYSTEM)


class SigningIn(unittest.TestCase):
    """Signing in without a key: the host's identity token is swapped for a short-lived access token."""
    IDS = {"ANTHROPIC_FEDERATION_RULE_ID": "fdrl_1", "ANTHROPIC_ORGANIZATION_ID": "org-uuid",
           "ANTHROPIC_SERVICE_ACCOUNT_ID": "svac_1", "ANTHROPIC_WORKSPACE_ID": "wrkspc_1"}

    def setUp(self):
        import tempfile
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.token_file = os.path.join(self.dir.name, "token")
        self.write_identity("jwt-one")
        ai_content._forget_access_token()
        self.addCleanup(ai_content._forget_access_token)
        self.sent = []
        self.fail_exchange = None
        self.exchange_answer = {"access_token": "sk-ant-oat01-aaa", "token_type": "Bearer", "expires_in": 3600}

    def write_identity(self, text):
        with open(self.token_file, "w") as handle:
            handle.write(text + "\n")

    def env(self, **more):
        values = dict(self.IDS, ANTHROPIC_IDENTITY_TOKEN_FILE=self.token_file)
        values.update(more)
        return mock.patch.dict(os.environ, values)

    def urlopen(self, request, timeout=None, context=None):
        body = json.loads(request.data)
        self.sent.append({"url": request.full_url, "body": body,
                          "headers": {k.lower(): v for k, v in request.header_items()}})
        if request.full_url == ai_content.TOKEN_URL:
            if self.fail_exchange:
                raise urllib.error.HTTPError(request.full_url, self.fail_exchange, "x", {},
                                             mock.Mock(read=lambda: b'{"error": {"message": "jwt-one is bad"}}'))
            answer = self.exchange_answer
        else:
            answer = {"content": [{"type": "text", "text": "hello"}]}

        class Response:
            def __enter__(self): return self
            def __exit__(self, *a): return False
            def read(self): return json.dumps(answer).encode()
        return Response()

    def call(self):
        with mock.patch("urllib.request.urlopen", self.urlopen):
            return ai_content.anthropic_call([{"role": "user", "content": "x"}])

    def exchanges(self):
        return [r for r in self.sent if r["url"] == ai_content.TOKEN_URL]

    def test_it_is_set_up_only_when_the_ids_and_an_identity_token_are_there(self):
        with self.env():
            self.assertTrue(ai_content.configured())
        with self.env(ANTHROPIC_FEDERATION_RULE_ID=""):
            self.assertFalse(ai_content.configured())
        with self.env(ANTHROPIC_SERVICE_ACCOUNT_ID=""):
            self.assertFalse(ai_content.configured())
        with self.env(ANTHROPIC_IDENTITY_TOKEN_FILE=os.path.join(self.dir.name, "missing")):
            self.assertFalse(ai_content.configured())      # the host has not provided a token (for example, a plan without it)
        with self.env(ANTHROPIC_IDENTITY_TOKEN_FILE="", ANTHROPIC_IDENTITY_TOKEN="jwt-literal"):
            self.assertTrue(ai_content.configured())
        with mock.patch.dict(os.environ, dict(self.IDS)):
            self.assertFalse(ai_content.configured())      # ids alone are not enough

    def test_it_says_what_is_missing_without_showing_a_value(self):
        with mock.patch.dict(os.environ, {}):
            self.assertIn("not set", ai_content.setup_problem())
        with mock.patch.dict(os.environ, {"ANTHROPIC_FEDERATION_RULE_ID": "fdrl_secret"}):
            problem = ai_content.setup_problem()
            self.assertIn("ANTHROPIC_ORGANIZATION_ID", problem)
            self.assertIn("ANTHROPIC_SERVICE_ACCOUNT_ID", problem)
            self.assertNotIn("fdrl_secret", problem)
        with mock.patch.dict(os.environ, dict(self.IDS)):
            self.assertIn("ANTHROPIC_IDENTITY_TOKEN_FILE is not set", ai_content.setup_problem())
        with self.env(ANTHROPIC_IDENTITY_TOKEN_FILE=os.path.join(self.dir.name, "missing")):
            self.assertIn("file is not there", ai_content.setup_problem())
        with self.env():
            self.assertEqual(ai_content.setup_problem(), "")
        with mock.patch.dict(os.environ, {"ANTHROPIC_API_KEY": "sk-x"}):
            self.assertEqual(ai_content.setup_problem(), "")

    def test_the_identity_token_is_swapped_and_the_access_token_signs_the_request(self):
        with self.env():
            self.assertEqual(self.call(), "hello")
        exchange, message = self.sent
        self.assertEqual(exchange["body"], {
            "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": "jwt-one",
            "federation_rule_id": "fdrl_1", "organization_id": "org-uuid", "service_account_id": "svac_1",
            "workspace_id": "wrkspc_1"})
        self.assertEqual(message["headers"]["authorization"], "Bearer sk-ant-oat01-aaa")
        self.assertNotIn("x-api-key", message["headers"])
        self.assertEqual(message["url"], ai_content.ENDPOINT)

    def test_the_workspace_is_left_out_when_it_is_not_set(self):
        with self.env(ANTHROPIC_WORKSPACE_ID=""):
            self.call()
        self.assertNotIn("workspace_id", self.exchanges()[0]["body"])

    def test_the_access_token_is_reused_until_it_is_about_to_run_out(self):
        with self.env():
            self.call()
            self.call()
            self.assertEqual(len(self.exchanges()), 1)
            self.write_identity("jwt-two")                  # the host has replaced the file
            later = ai_content.time.time() + 3600 - ai_content.REFRESH_MARGIN + 5
            with mock.patch("server.ai_content.time.time", return_value=later):
                self.call()
        self.assertEqual(len(self.exchanges()), 2)
        self.assertEqual(self.exchanges()[1]["body"]["assertion"], "jwt-two")    # read again, not remembered

    def test_a_key_wins_and_no_swap_happens(self):
        with self.env(ANTHROPIC_API_KEY="sk-key"):
            self.call()
        self.assertEqual(self.exchanges(), [])
        self.assertEqual(self.sent[0]["headers"]["x-api-key"], "sk-key")
        self.assertNotIn("authorization", self.sent[0]["headers"])

    def test_a_rejected_identity_is_an_error_without_the_token_in_it(self):
        self.fail_exchange = 401
        with self.env():
            with self.assertRaises(ai_content.Refused) as caught:
                self.call()
        self.assertNotIn("jwt-one", caught.exception.message)
        self.assertIn("401", caught.exception.message)
        self.assertEqual(len(self.sent), 1)                  # no message request was made
        self.fail_exchange = None                            # and nothing was kept: the next request tries again
        with self.env():
            self.assertEqual(self.call(), "hello")

    def test_an_answer_with_no_access_token_is_an_error(self):
        self.exchange_answer = {"token_type": "Bearer"}
        with self.env():
            with self.assertRaises(ai_content.AiError):
                self.call()

    def test_an_unreadable_or_empty_identity_token_is_an_error(self):
        self.write_identity("")
        with self.env():
            with self.assertRaises(ai_content.AiError):
                self.call()
        self.assertEqual(self.sent, [])

    def test_a_401_on_the_request_makes_the_next_one_sign_in_again_and_hides_the_token(self):
        def refused(request, timeout=None, context=None):
            if request.full_url == ai_content.TOKEN_URL:
                return self.urlopen(request)
            raise urllib.error.HTTPError(request.full_url, 401, "x", {},
                                         mock.Mock(read=lambda: b'{"error": {"message": "expired sk-ant-oat01-aaa"}}'))
        with self.env(), mock.patch("urllib.request.urlopen", refused):
            with self.assertRaises(ai_content.Refused) as caught:
                ai_content.anthropic_call([{"role": "user", "content": "x"}])
        self.assertNotIn("sk-ant-oat01-aaa", caught.exception.message)
        with self.env():
            self.call()
        self.assertEqual(len(self.exchanges()), 2)

    def test_the_literal_identity_token_works_too(self):
        with self.env(ANTHROPIC_IDENTITY_TOKEN_FILE="", ANTHROPIC_IDENTITY_TOKEN="jwt-literal"):
            self.call()
        self.assertEqual(self.exchanges()[0]["body"]["assertion"], "jwt-literal")


class Keeping(unittest.TestCase):
    def setUp(self):
        self.conn = seeded()
        self.calls = []

    def call(self, messages):
        self.calls.append(messages[0]["content"])
        return json.dumps(good())

    def stops(self, *names):
        return [{"name": n} for n in names]

    def test_a_new_guide_is_written_kept_and_counted(self):
        got = ai_content.guides_for(self.conn, self.stops("Lisbon"), call=self.call)
        self.assertEqual(got["Lisbon"]["source"], "ai")
        self.assertEqual(len(self.calls), 1)
        self.assertIn("Country: Portugal", self.calls[0])
        stored = self.conn.execute("SELECT * FROM city_content WHERE name = 'Lisbon'").fetchone()
        self.assertEqual(json.loads(stored["content"])["tip"], "Buy a weekly transit pass.")
        self.assertEqual(ai_content._used_today(self.conn), 1)

    def test_a_kept_guide_is_reused_without_asking(self):
        ai_content.guides_for(self.conn, self.stops("Lisbon"), call=self.call)
        again = ai_content.guides_for(self.conn, self.stops("Lisbon"), call=self.call)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(again["Lisbon"]["source"], "ai")

    def test_an_old_guide_is_written_again_and_refresh_forces_it(self):
        ai_content.guides_for(self.conn, self.stops("Lisbon"), call=self.call)
        old = (ai_content._now() - timedelta(days=200)).isoformat()
        self.conn.execute("UPDATE city_content SET generated_at = ?", (old,))
        ai_content.guides_for(self.conn, self.stops("Lisbon"), call=self.call)
        self.assertEqual(len(self.calls), 2)
        ai_content.guides_for(self.conn, self.stops("Lisbon"), call=self.call, refresh=True)
        self.assertEqual(len(self.calls), 3)

    def test_when_the_model_fails_an_old_guide_is_better_than_none(self):
        ai_content.guides_for(self.conn, self.stops("Lisbon"), call=self.call)
        self.conn.execute("UPDATE city_content SET generated_at = ?", ((ai_content._now() - timedelta(days=200)).isoformat(),))

        def down(messages):
            raise ai_content.AiError("down")

        got = ai_content.guides_for(self.conn, self.stops("Lisbon"), call=down)
        self.assertEqual(got["Lisbon"]["source"], "ai")

    def test_when_the_model_fails_a_curated_city_uses_the_hand_written_guide(self):
        def down(messages):
            raise ai_content.AiError("down")

        got = ai_content.guides_for(self.conn, self.stops("Lisbon"), call=down)
        self.assertEqual(got["Lisbon"]["source"], "curated")
        self.assertEqual(got["Lisbon"]["items"], deck.things()["Lisbon"]["items"])
        self.assertEqual(self.conn.execute("SELECT COUNT(*) AS n FROM city_content").fetchone()["n"], 0)

    def test_an_airport_town_with_no_guide_is_left_out_not_invented(self):
        def down(messages):
            raise ai_content.AiError("down")

        got = ai_content.guides_for(self.conn, self.stops("Katowice (KTW)"), call=down)
        self.assertNotIn("Katowice (KTW)", got)

    def test_without_a_key_nothing_is_asked(self):
        os.environ.pop("ANTHROPIC_API_KEY", None)
        got = ai_content.guides_for(self.conn, self.stops("Lisbon", "Katowice (KTW)"))
        self.assertEqual(got["Lisbon"]["source"], "curated")
        self.assertNotIn("Katowice (KTW)", got)
        self.assertEqual(ai_content._used_today(self.conn), 0)

    def test_the_daily_limit_stops_the_asking(self):
        with mock.patch.dict(os.environ, {"DETOUR_AI_DAILY_LIMIT": "0"}):
            got = ai_content.guides_for(self.conn, self.stops("Lisbon"), call=self.call)
        self.assertEqual(self.calls, [])
        self.assertEqual(got["Lisbon"]["source"], "curated")

    def test_the_limit_counts_what_was_used_and_leaves_room_for_a_second_try(self):
        with mock.patch.dict(os.environ, {"DETOUR_AI_DAILY_LIMIT": "3"}):
            ai_content.guides_for(self.conn, self.stops("Lisbon", "Madrid", "Rome"), call=self.call)
        self.assertEqual(len(self.calls), 1)          # 3 left, 2 held back per place: only one place fits
        self.assertEqual(ai_content._used_today(self.conn), 1)

    def test_a_guide_that_fails_the_check_is_not_kept(self):
        got = ai_content.guides_for(self.conn, self.stops("Lisbon"), call=lambda m: '{"items": []}')
        self.assertEqual(got["Lisbon"]["source"], "curated")
        self.assertEqual(self.conn.execute("SELECT COUNT(*) AS n FROM city_content").fetchone()["n"], 0)
        self.assertEqual(ai_content._used_today(self.conn), 2)    # both tries were paid for

    def test_a_broken_row_is_ignored(self):
        self.conn.execute("INSERT INTO city_content (name, content, model, generated_at) VALUES ('Lisbon', '{\"items\": []}', 'm', ?)",
                          (ai_content._now().isoformat(),))
        got = ai_content.guides_for(self.conn, self.stops("Lisbon"), call=self.call)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(got["Lisbon"]["source"], "ai")

    def test_a_slow_answer_does_not_hold_the_deck(self):
        release = threading.Event()

        def slow(messages):
            release.wait(5)
            return json.dumps(good())

        try:
            got = ai_content.guides_for(self.conn, self.stops("Lisbon"), call=slow, wait_seconds=0.2)
        finally:
            release.set()
        self.assertEqual(got["Lisbon"]["source"], "curated")
        self.assertEqual(ai_content._used_today(self.conn), 1)    # asked, so counted

    def test_an_airport_place_is_asked_for_by_its_town(self):
        ai_content.guides_for(self.conn, self.stops("Katowice (KTW)"), call=self.call)
        self.assertIn("Town or city: Katowice\n", self.calls[0])
        self.assertIn("Country: Poland", self.calls[0])
        self.assertIn("Its airport:", self.calls[0])
        self.assertNotIn("Town or city: Katowice (KTW)", self.calls[0])

    def test_two_places_are_asked_together(self):
        got = ai_content.guides_for(self.conn, self.stops("Lisbon", "Madrid", "Lisbon"), call=self.call)
        self.assertEqual(sorted(got), ["Lisbon", "Madrid"])
        self.assertEqual(len(self.calls), 2)


class InTheDeck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = seeded()

    TRAVELLERS = [{"name": "Gon", "passports": ["ES"], "origin": "Madrid"}]

    def build(self, stops, guides):
        return deck.build_deck(self.conn, {"stops": stops, "travellers": self.TRAVELLERS}, guides=guides)

    def ai(self, **extra):
        return {**good(), "source": "ai", "model": "claude-test-1", "generated_at": "2026-11-25T10:00:00+00:00", **extra}

    def slide(self, built, kind):
        return next(s for s in built["slides"] if s["kind"] == kind)

    def test_an_ai_guide_is_labelled_on_the_slides_that_use_it(self):
        built = self.build([{"name": "Lisbon", "nights": 3}], {"Lisbon": self.ai()})
        for kind in ("days", "stay", "photos"):
            note = self.slide(built, kind)["note"]
            self.assertIn("written by an AI model", note)
            self.assertIn("claude-test-1", note)
            self.assertIn("not been checked by a person", note)
        self.assertEqual(built["guide"]["ai"], ["Lisbon"])
        self.assertEqual(built["guide"]["model"], "claude-test-1")
        self.assertEqual(built["guide"]["generated_at"], "2026-11-25")

    def test_the_days_use_the_ai_places(self):
        built = self.build([{"name": "Lisbon", "nights": 3}], {"Lisbon": self.ai()})
        names = {s["name"] for d in self.slide(built, "days")["days"] for s in d["slots"]}
        self.assertIn("Old Gate", names)
        self.assertNotIn("Belém Tower", names)

    def test_a_hand_written_guide_is_labelled_differently(self):
        built = self.build([{"name": "Lisbon", "nights": 3}], {"Lisbon": {**deck.things()["Lisbon"], "source": "curated"}})
        note = self.slide(built, "days")["note"]
        self.assertIn("written for Detour from general knowledge", note)
        self.assertNotIn("AI model", note)
        self.assertEqual(built["guide"]["curated"], ["Lisbon"])

    def test_a_place_with_no_guide_is_said_so_and_has_free_days(self):
        built = self.build([{"name": "Katowice (KTW)", "nights": 2}], {})
        self.assertIn("no guide for Katowice", self.slide(built, "days")["note"])
        days = self.slide(built, "days")["days"]
        self.assertEqual(days[0]["slots"][0]["kind"], "free")
        self.assertFalse(any(s["kind"] in ("sight", "museum", "walk", "view", "food", "trip", "market") for d in days for s in d["slots"]))
        self.assertEqual(built["guide"]["none"], ["Katowice (KTW)"])

    def test_photo_searches_use_the_town_not_the_airport_code(self):
        built = self.build([{"name": "Katowice (KTW)", "nights": 3}], {"Katowice (KTW)": self.ai()})
        queries = [i["query"] for i in self.slide(built, "photos")["items"]]
        self.assertTrue(queries)
        for q in queries:
            self.assertTrue(q.endswith(" Katowice"), q)
            self.assertNotIn("KTW", q)

    def test_the_checklist_and_tips_say_when_the_note_came_from_a_model(self):
        guide = self.ai()
        guide["items"][0]["note"] = "Book ahead, it sells out"
        built = self.build([{"name": "Lisbon", "nights": 4}], {"Lisbon": guide})
        book = self.slide(built, "checklist")["groups"][1]["items"]
        self.assertTrue(any(i.startswith("Check whether to book ahead: Old Gate") for i in book), book)
        tips = " ".join(self.slide(built, "tips")["tips"])
        self.assertIn("Buy a weekly transit pass. (written by an AI model)", tips)

    def test_a_country_with_no_price_level_has_no_nightly_estimate(self):
        self.assertFalse(costs.daily_costs("PG")["index_known"])
        row = self.conn.execute("SELECT * FROM places WHERE iata IS NOT NULL AND country_code = 'PG' LIMIT 1").fetchone()
        self.assertIsNotNone(row)
        built = self.build([{"name": row["name"], "nights": 2}], {})
        place = self.slide(built, "stay")["places"][0]
        self.assertIsNone(place["nightly_eur"])
        self.assertEqual(place["basis"], "unknown")

    def test_the_default_asks_ai_content_for_the_guides(self):
        with mock.patch.object(ai_content, "guides_for", return_value={"Lisbon": self.ai()}) as asked:
            built = deck.build_deck(self.conn, {"stops": [{"name": "Lisbon", "nights": 2}], "travellers": self.TRAVELLERS})
        asked.assert_called_once()
        self.assertEqual(built["guide"]["ai"], ["Lisbon"])


if __name__ == "__main__":
    unittest.main()
