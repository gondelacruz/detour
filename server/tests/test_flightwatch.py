import json
import unittest
from datetime import date, datetime, timedelta, timezone

from server import ai_content, auth, db, flightwatch, seed

TODAY = date(2027, 1, 10)


def iso(n):
    return (TODAY + timedelta(days=n)).isoformat()


def fares(table):
    """table: {(from, to): {day offset: euros}} -> offers_for. Codes as Aviasales has them (DXB, AMM, LON...)."""
    def offers_for(o, d, month, direct=False):
        out = []
        for n, fare in (table.get((o, d)) or {}).items():
            eur, transfers, minutes, hour = (fare + (None,))[:4] if isinstance(fare, tuple) else (fare, 0, None, None)
            if iso(n).startswith(month):
                out.append({"price": eur, "departs_on": iso(n), "currency": "eur", "transfers": transfers, "minutes": minutes, "hour": hour})
        return out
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

    def test_length_of_stay_and_times_of_day_in_words(self):
        s = flightwatch.clean_spec(self.conn, spec(dates={"mode": "dynamic", "from": iso(30), "to": iso(60), "min_nights": 3, "max_nights": 5,
                                                          "out_times": [False, False, True, False], "back_times": [True, True, True, True]}), TODAY)
        self.assertEqual((s["dates"]["min_nights"], s["dates"]["max_nights"]), (3, 5))
        self.assertIn("3 to 5 nights", flightwatch.describe(s))
        self.assertIn("leaving in the evening", flightwatch.describe(s))
        self.assertNotIn("coming back in", flightwatch.describe(s))
        same = flightwatch.clean_spec(self.conn, spec(dates={"mode": "dynamic", "from": iso(30), "to": iso(60), "min_nights": 4, "max_nights": 4}), TODAY)
        self.assertIn(", 4 nights", flightwatch.describe(same))

    def test_a_window_no_dates_fit_is_refused(self):
        # Leaving only on a Monday and back only on a Monday, staying 2 to 3 nights: never
        days = [True, False, False, False, False, False, False]
        with self.assertRaisesRegex(ValueError, "No dates"):
            flightwatch.clean_spec(self.conn, spec(dates={"mode": "dynamic", "from": iso(30), "to": iso(60), "min_nights": 2, "max_nights": 3,
                                                          "out_days": days, "back_days": days}), TODAY)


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

    def test_longest_stay_and_times_of_day_narrow_the_dates(self):
        one = [{"name": "", "from": "Dubai"}]
        table = {("DXB", "AMM"): {31: (50, 0, None, 7), 33: (80, 0, None, 19)}, ("AMM", "DXB"): {36: (60, 0, None, 10), 44: (20, 0, None, 10)}}
        loose = flightwatch.clean_spec(self.conn, spec(passengers=one, dates={"mode": "dynamic", "from": iso(30), "to": iso(45), "min_nights": 3}), TODAY)
        self.assertEqual(flightwatch.price(self.conn, loose, fares(table), TODAY)["total_eur"], 70)       # 31 out, 44 back: 13 nights
        short = dict(loose, dates=dict(loose["dates"], max_nights=5))
        self.assertEqual(flightwatch.price(self.conn, short, fares(table), TODAY)["total_eur"], 110)     # 31 out, 36 back
        evening = dict(short, dates=dict(short["dates"], out_times=[False, False, True, False]))
        got = flightwatch.price(self.conn, evening, fares(table), TODAY)
        self.assertEqual((got["depart"], got["return"], got["total_eur"]), (iso(33), iso(36), 140))


class SeveralOrigins(Base):
    """Someone in the UAE can fly from Dubai, Sharjah or Abu Dhabi: the watch prices each and keeps the cheapest."""
    def uae(self, **dates):
        return flightwatch.clean_spec(self.conn, spec(passengers=[{"name": "Natalie", "from": "Dubai", "also": ["Sharjah", "Abu Dhabi", "Dubai"]}],
                                                      **dates), TODAY)

    def test_kept_and_described(self):
        s = self.uae()
        self.assertEqual(s["passengers"], [{"name": "Natalie", "from": "Dubai", "also": ["Sharjah", "Abu Dhabi"]}])
        self.assertIn("Natalie from Dubai, Sharjah or Abu Dhabi", flightwatch.describe(s))
        plain = flightwatch.clean_spec(self.conn, spec(), TODAY)
        self.assertNotIn("also", plain["passengers"][0])
        with self.assertRaises(ValueError):
            flightwatch.clean_spec(self.conn, spec(passengers=[{"name": "", "from": "Dubai", "also": ["Nowhereville"]}]), TODAY)

    def test_the_cheapest_city_out_and_back_from_the_same_airport(self):
        s = self.uae()
        got = flightwatch.price(self.conn, s, fares({("DXB", "AMM"): {40: 150}, ("AMM", "DXB"): {47: 140},
                                                    ("SHJ", "AMM"): {40: 90}, ("AMM", "SHJ"): {47: 95},
                                                    ("AUH", "AMM"): {40: 60}}), TODAY)   # Abu Dhabi has no way back
        self.assertEqual(got["total_eur"], 185)
        leg = got["legs"][0]
        self.assertEqual((leg["from"], leg["home"], leg["options"]), ("Sharjah", "Dubai", ["Dubai", "Sharjah", "Abu Dhabi"]))
        self.assertIn("SHJ", leg["link"])

    def test_flexible_dates_can_pick_another_city_on_other_days(self):
        s = self.uae(dates={"mode": "dynamic", "from": iso(30), "to": iso(40), "min_nights": 3, "max_nights": 3,
                            "out_days": [True] * 7, "back_days": [True] * 7})
        got = flightwatch.price(self.conn, s, fares({("DXB", "AMM"): {31: 80}, ("AMM", "DXB"): {34: 80},
                                                    ("AUH", "AMM"): {35: 50}, ("AMM", "AUH"): {38: 60}}), TODAY)
        self.assertEqual((got["total_eur"], got["depart"], got["legs"][0]["from"]), (110, iso(35), "Abu Dhabi"))

    def test_airports_near(self):
        near = [x["name"] for x in flightwatch.airports_near(self.conn, "Dubai")]
        self.assertIn("Sharjah", near)
        self.assertIn("Abu Dhabi", near)
        self.assertNotIn("Dubai", near)


class Watches(Base):
    table = {("DXB", "AMM"): {40: 150}, ("AMM", "DXB"): {47: 140}, ("LON", "AMM"): {40: 200}, ("AMM", "LON"): {47: 210}}

    def add(self, **over):
        return flightwatch.add_watch(self.conn, self.user, spec(**over), fares(self.table), "test", today=TODAY,
                                     now="2027-01-10T00:00:00+00:00")

    def test_new_dates_replace_the_watch(self):
        wid = self.add()
        new = flightwatch.replace_watch(self.conn, self.user, wid, spec(dates={"mode": "dynamic", "from": iso(38), "to": iso(50), "min_nights": 5, "max_nights": 8}),
                                        offers_for=fares(self.table), source="test", today=TODAY, now="2027-01-10T00:00:00+00:00")
        got = flightwatch.list_watches(self.conn, self.user)
        self.assertEqual([w["id"] for w in got], [new])
        self.assertEqual(got[0]["spec"]["dates"]["max_nights"], 8)
        self.assertIsNone(flightwatch.replace_watch(self.conn, self.user + 1, new, spec()))
        with self.assertRaisesRegex(ValueError, "passed"):
            flightwatch.replace_watch(self.conn, self.user, new, spec(dates={"mode": "set", "depart": iso(-3), "return": None}), today=TODAY)
        self.assertEqual(len(flightwatch.list_watches(self.conn, self.user)), 1)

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


class GoogleBackup(Base):
    """A route the cheap-fare cache knows nothing about is looked up on Google Flights, once a day."""
    NOW = "2027-01-10T00:00:00+00:00"

    def google(self, prices, asked):
        def search(conn, o_ids, d_ids, day, ret):
            asked.append((o_ids.split(",")[0][:3], d_ids.split(",")[0][:3], day.isoformat()))
            eur = prices.get((day - TODAY).days)
            return {"options": [{"price": eur, "depart": 9 * 60 + 30, "stops": 1, "minutes": 420}] if eur else []}
        return search

    def test_the_days_searched(self):
        set_dates = flightwatch.clean_spec(self.conn, spec(), TODAY)
        self.assertEqual(flightwatch.google_days(set_dates, TODAY), ([TODAY + timedelta(days=40)], [TODAY + timedelta(days=47)]))
        loose = flightwatch.clean_spec(self.conn, spec(dates={"mode": "dynamic", "from": iso(30), "to": iso(60), "min_nights": 5, "max_nights": 7}), TODAY)
        outs, backs = flightwatch.google_days(loose, TODAY)
        self.assertEqual(len(outs), flightwatch.GOOGLE_DAYS)
        self.assertEqual((outs[0], outs[-1]), (TODAY + timedelta(days=30), TODAY + timedelta(days=60)))
        self.assertTrue(all(5 <= (b - o).days for o, b in zip(outs, backs)))

    def test_no_cache_fare_then_google_once_a_day(self):
        one = [{"name": "Natalie", "from": "Dubai"}]
        wid = flightwatch.add_watch(self.conn, self.user, spec(passengers=one), fares({}), "test", today=TODAY, now=self.NOW)
        row = self.conn.execute("SELECT * FROM flight_watches WHERE id = ?", (wid,)).fetchone()
        asked = []
        found = flightwatch.check_with_backup(self.conn, row, fares({}), "test", today=TODAY, now=self.NOW, use_ai=False, notify=False,
                                              search=self.google({40: 180, 47: 165}, asked))
        self.assertEqual((found["total_eur"], found["depart"], found["return"]), (345, iso(40), iso(47)))
        self.assertEqual([a[2] for a in asked], [iso(40), iso(47)])
        last = self.conn.execute("SELECT source FROM watch_prices WHERE watch_id = ? ORDER BY at DESC", (wid,)).fetchone()
        self.assertEqual(last["source"], flightwatch.SOURCE_GOOGLE)
        # the next check the same day does not search Google again
        again = []
        flightwatch.check_with_backup(self.conn, row, fares({}), "test", today=TODAY, now="2027-01-10T06:00:00+00:00", use_ai=False, notify=False,
                                      search=self.google({40: 180, 47: 165}, again))
        self.assertEqual(again, [])

    def test_a_cache_fare_needs_no_google(self):
        one = [{"name": "Natalie", "from": "Dubai"}]
        wid = flightwatch.add_watch(self.conn, self.user, spec(passengers=one), fares({}), "test", today=TODAY, now=self.NOW)
        row = self.conn.execute("SELECT * FROM flight_watches WHERE id = ?", (wid,)).fetchone()
        asked = []
        found = flightwatch.check_with_backup(self.conn, row, fares({("DXB", "AMM"): {40: 150}, ("AMM", "DXB"): {47: 140}}), "test",
                                              today=TODAY, now=self.NOW, use_ai=False, notify=False, search=self.google({}, asked))
        self.assertEqual((found["total_eur"], asked), (290, []))


if __name__ == "__main__":
    unittest.main()


class Filters(Base):
    def test_direct_only_and_longest_flight(self):
        table = {("DXB", "AMM"): {40: (90, 1, 500), 41: (150, 0, 200)}, ("AMM", "DXB"): {47: (140, 0, 210)}}
        plain = flightwatch.clean_spec(self.conn, spec(passengers=[{"name": "", "from": "Dubai"}],
                                                       dates={"mode": "dynamic", "from": iso(39), "to": iso(48), "min_nights": 3}), TODAY)
        self.assertEqual(flightwatch.price(self.conn, plain, fares(table), TODAY)["depart"], iso(40))
        direct = dict(plain, filters={"direct": True, "max_hours": None})
        self.assertEqual(flightwatch.price(self.conn, direct, fares(table), TODAY)["depart"], iso(41))
        short = dict(plain, filters={"direct": False, "max_hours": 6})
        self.assertEqual(flightwatch.price(self.conn, short, fares(table), TODAY)["total_eur"], 290)
        self.assertIn("direct flights only", flightwatch.describe(direct))
        self.assertIn("up to 6 hours", flightwatch.describe(short))

    def test_filters_are_cleaned(self):
        s = flightwatch.clean_spec(self.conn, spec(filters={"direct": 1, "max_hours": 99}), TODAY)
        self.assertEqual(s["filters"], {"direct": True, "max_hours": None})


class History(Base):
    def setUp(self):
        super().setUp()
        self.conn.execute("DELETE FROM fare_history")
        self.conn.commit()

    def ids(self, name):
        return self.conn.execute("SELECT id FROM places WHERE name = ?", (name,)).fetchone()["id"]

    def test_route_history_adds_both_ways_week_by_week(self):
        dxb, amm = self.ids("Dubai"), self.ids("Amman")
        month = iso(40)[:7]
        for day, out, back in (("2026-11-02", 120, 110), ("2026-11-04", 100, 115), ("2026-11-10", 130, 120)):
            self.conn.execute("INSERT INTO fare_history VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (dxb, amm, month, day, out, None, "t", day))
            self.conn.execute("INSERT INTO fare_history VALUES (?, ?, ?, ?, ?, ?, ?, ?)", (amm, dxb, iso(47)[:7], day, back, None, "t", day))
        s = flightwatch.clean_spec(self.conn, spec(passengers=[{"name": "", "from": "Dubai"}] * 2), TODAY)
        got = flightwatch.route_history(self.conn, s, TODAY)
        # week of 2 Nov: cheapest out 100 + cheapest back 110, for two people
        self.assertEqual(got, [{"day": "2026-11-02", "total_eur": 420}, {"day": "2026-11-09", "total_eur": 500}])

    def test_google_history_for_the_whole_group(self):
        def search(conn, o, d, depart, ret):
            base = {"DXB": 300, "LHR,LGW,STN,LTN,LCY": 400}[o]
            return {"insights": {"history": [(1767225600, base), (1767312000, base - 20)]}}      # 1 and 2 Jan 2026
        s = flightwatch.clean_spec(self.conn, spec(), TODAY)
        got = flightwatch.google_history(self.conn, s, iso(40), iso(47), search)
        self.assertEqual(got, [{"day": "2026-01-01", "total_eur": 700}, {"day": "2026-01-02", "total_eur": 660}])

    def test_listed_with_the_watch(self):
        def search(conn, o, d, depart, ret):
            return {"insights": {"history": [(1767225600, 200)]}}
        wid = flightwatch.add_watch(self.conn, self.user, spec(), fares(Watches.table), "test", today=TODAY,
                                    now="2027-01-10T00:00:00+00:00", search=search)
        got = flightwatch.list_watches(self.conn, self.user)[0]
        self.assertEqual(got["id"], wid)
        self.assertEqual(got["history"], {"source": "google", "points": [{"day": "2026-01-01", "total_eur": 400}]})
