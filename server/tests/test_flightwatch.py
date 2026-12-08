import json
import unittest
from datetime import date, datetime, timedelta, timezone

from server import ai_content, auth, db, flightwatch, seed

TODAY = date(2027, 1, 10)


def iso(n):
    return (TODAY + timedelta(days=n)).isoformat()


def fares(table):
    """table: {(from, to): {day offset: euros}} -> offers_for. Codes as Aviasales has them (DXB, AMM, LON...)."""
    def offers_for(o, d, month):
        return [{"price": eur, "departs_on": iso(n), "currency": "eur"} for n, eur in (table.get((o, d)) or {}).items()
                if iso(n).startswith(month)]
    return offers_for


def spec(**over):
    base = {"passengers": [{"name": "Natalie", "from": "Dubai"}, {"name": "Hannah", "from": "London"}],
            "destination": "Amman", "dates": {"mode": "set", "depart": iso(40), "return": iso(47)}, "target_eur": None}
    base.update(over)
    return base


def ai(answer):
    """A fake AI turn: the text answer, after a web search that returned one page."""
    def call(messages):
        return [{"type": "server_tool_use", "name": "web_search", "id": "s1"},
                {"type": "web_search_tool_result", "content": [{"url": "https://news.example.com/strike", "title": "Strike"}]},
                {"type": "text", "text": json.dumps(answer)}]
    return call


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.conn = db.memory()
        db.create_schema(cls.conn)
        seed.seed(cls.conn)
        cls.user = auth.create_user(cls.conn, "w@example.com", "W", "password123")

    def setUp(self):
        self.conn.execute("DELETE FROM watch_prices")
        self.conn.execute("DELETE FROM flight_watches")
        self.conn.commit()


class Spec(Base):
    def test_cleans_and_describes(self):
        s = flightwatch.clean_spec(self.conn, spec(), TODAY)
        self.assertEqual([p["from"] for p in s["passengers"]], ["Dubai", "London"])
        text = flightwatch.describe(s)
        self.assertIn("Natalie from Dubai", text)
        self.assertIn("Hannah from London", text)
        self.assertIn("Amman", text)

    def test_says_what_is_missing(self):
        with self.assertRaisesRegex(ValueError, "where you want"):
            flightwatch.clean_spec(self.conn, spec(destination=""), TODAY)
        with self.assertRaisesRegex(ValueError, "Hannah flies from"):
            flightwatch.clean_spec(self.conn, spec(passengers=[{"name": "Hannah", "from": ""}]), TODAY)
        with self.assertRaisesRegex(ValueError, "passed"):
            flightwatch.clean_spec(self.conn, spec(dates={"mode": "set", "depart": iso(-3), "return": None}), TODAY)
        with self.assertRaisesRegex(ValueError, "after"):
            flightwatch.clean_spec(self.conn, spec(dates={"mode": "set", "depart": iso(9), "return": iso(5)}), TODAY)

    def test_dynamic_dates_in_words(self):
        days = [False, False, False, False, True, False, False]
        s = flightwatch.clean_spec(self.conn, spec(dates={"mode": "dynamic", "from": iso(30), "to": iso(60), "min_nights": 3,
                                                          "out_days": days, "back_days": [True] * 7}), TODAY)
        self.assertIn("at least 3 nights", flightwatch.describe(s))
        self.assertIn("leaving on a Friday", flightwatch.describe(s))


class Price(Base):
    def test_set_dates_add_up_every_leg(self):
        s = flightwatch.clean_spec(self.conn, spec(), TODAY)
        got = flightwatch.price(self.conn, s, fares({("DXB", "AMM"): {40: 150}, ("AMM", "DXB"): {47: 140},
                                                    ("LON", "AMM"): {40: 200}, ("AMM", "LON"): {47: 210}}), TODAY)
        self.assertEqual(got["total_eur"], 700)
        self.assertEqual((got["depart"], got["return"]), (iso(40), iso(47)))
        self.assertEqual([l["from"] for l in got["legs"]], ["Dubai", "London"])

    def test_no_point_when_a_leg_has_no_fare(self):
        s = flightwatch.clean_spec(self.conn, spec(), TODAY)
        self.assertIsNone(flightwatch.price(self.conn, s, fares({("DXB", "AMM"): {40: 150}, ("AMM", "DXB"): {47: 140}}), TODAY))

    def test_dynamic_dates_pick_the_cheapest_shared_dates(self):
        s = flightwatch.clean_spec(self.conn, spec(passengers=[{"name": "", "from": "Dubai"}, {"name": "", "from": "Dubai"}],
                                                   dates={"mode": "dynamic", "from": iso(30), "to": iso(45), "min_nights": 4,
                                                          "out_days": [True] * 7, "back_days": [True] * 7}), TODAY)
        got = flightwatch.price(self.conn, s, fares({("DXB", "AMM"): {30: 100, 33: 60, 44: 20},
                                                    ("AMM", "DXB"): {35: 90, 38: 70, 45: 300}}), TODAY)
        # 33 out (60) and 38 back (70), twice; leaving on the 44th leaves no 4-night return inside the window
        self.assertEqual(got["total_eur"], 260)
        self.assertEqual((got["depart"], got["return"]), (iso(33), iso(38)))


class Watches(Base):
    table = {("DXB", "AMM"): {40: 150}, ("AMM", "DXB"): {47: 140}, ("LON", "AMM"): {40: 200}, ("AMM", "LON"): {47: 210}}

    def add(self, **over):
        return flightwatch.add_watch(self.conn, self.user, spec(**over), fares(self.table), "test", today=TODAY,
                                     now="2027-01-10T00:00:00+00:00")

    def test_add_checks_once_and_lists(self):
        wid = self.add()
        got = flightwatch.list_watches(self.conn, self.user)
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0]["id"], wid)
        self.assertEqual(got[0]["now"]["total_eur"], 700)
        self.assertEqual(got[0]["now"]["per_person_eur"], 350)
        self.assertEqual(got[0]["advice"]["verdict"], "watch")

    def test_no_twin_and_a_limit(self):
        self.add()
        with self.assertRaisesRegex(ValueError, "already"):
            self.add()

    def test_own_price_reached_is_a_buy_and_emails_once(self):
        wid = self.add(target_eur=750)
        row = self.conn.execute("SELECT * FROM flight_watches WHERE id = ?", (wid,)).fetchone()
        self.assertEqual(json.loads(row["advice"])["verdict"], "buy")
        sent = flightwatch.check(self.conn, row, fares(self.table), "test", today=TODAY, now="2027-01-10T06:00:00+00:00", use_ai=False)
        self.assertTrue(sent)
        row = self.conn.execute("SELECT * FROM flight_watches WHERE id = ?", (wid,)).fetchone()
        self.assertEqual(row["notified_eur"], 700)
        first = row["notified_at"]
        flightwatch.check(self.conn, row, fares(self.table), "test", today=TODAY, now="2027-01-10T12:00:00+00:00", use_ai=False)
        row = self.conn.execute("SELECT * FROM flight_watches WHERE id = ?", (wid,)).fetchone()
        self.assertEqual(row["notified_at"], first)          # same price: no second email

    def test_remove(self):
        wid = self.add()
        self.assertTrue(flightwatch.remove_watch(self.conn, self.user, wid))
        self.assertEqual(flightwatch.list_watches(self.conn, self.user), [])


class Advice(unittest.TestCase):
    s = {"passengers": [{"name": "", "from": "Dubai"}], "destination": "Amman",
         "dates": {"mode": "set", "depart": iso(40), "return": None}, "target_eur": None}

    def pts(self, prices, depart=None):
        start = datetime(2027, 1, 1, tzinfo=timezone.utc)
        return [{"at": (start + timedelta(hours=6 * i)).isoformat(), "total_eur": p, "depart": depart or iso(40)}
                for i, p in enumerate(prices)]

    def test_rules(self):
        new = flightwatch.rule_advice(flightwatch.signals(self.s, self.pts([300, 290]), None, TODAY))
        self.assertEqual(new["verdict"], "watch")
        low = flightwatch.rule_advice(flightwatch.signals(self.s, self.pts([300, 310, 305, 300, 290, 280, 270, 260, 250]), None, TODAY))
        self.assertEqual(low["verdict"], "wait")          # falling fast over the last day
        flat = flightwatch.rule_advice(flightwatch.signals(self.s, self.pts([300, 310, 305, 300, 290, 280, 260, 255, 255]), None, TODAY))
        self.assertEqual(flat["verdict"], "buy")          # the lowest seen, and it stopped falling
        close = flightwatch.rule_advice(flightwatch.signals(self.s, self.pts([300, 320], depart=iso(9)), None, TODAY))
        self.assertEqual(close["verdict"], "buy")

    def test_ai_keeps_to_given_prices_and_found_pages(self):
        pts = self.pts([300, 310, 305, 300, 290])
        sig = flightwatch.signals(self.s, pts, None, TODAY)
        got = flightwatch.ai_advice(self.s, pts, sig, ai({
            "verdict": "buy", "headline": "Book before the strike", "why": "It is €290 now. Fares could reach €999 next week.",
            "factors": [{"text": "A strike is planned at Amman airport.", "url": "https://news.example.com/strike"},
                        {"text": "Made up.", "url": "https://made.up/page"}]}))
        self.assertEqual(got["verdict"], "buy")
        self.assertIn("€290", got["why"])
        self.assertNotIn("999", got["why"])                  # a price nobody gave it is taken out
        self.assertEqual(got["factors"][0]["url"], "https://news.example.com/strike")
        self.assertEqual(got["factors"][1]["url"], "")      # a link its search did not return is dropped

    def test_ai_failure_falls_back_to_rules(self):
        def broken(messages):
            raise ai_content.AiError("down")
        pts = self.pts([300, 290])
        got = flightwatch.decide(self.s, pts, None, None, use_ai=True, call=broken, today=TODAY)
        self.assertEqual(got["by"], "rules")


class Draft(unittest.TestCase):
    def test_changes_only_what_was_asked(self):
        draft = spec()
        got = flightwatch.edit_draft(draft, "let the AI find the cheapest and make it Rome",
                                     call=lambda m: json.dumps({"destination": "Rome", "target_eur": None, "say": "Now Rome."}))
        self.assertEqual(got["draft"]["destination"], "Rome")
        self.assertEqual(got["draft"]["passengers"], draft["passengers"])
        self.assertEqual(got["say"], "Now Rome.")


if __name__ == "__main__":
    unittest.main()
