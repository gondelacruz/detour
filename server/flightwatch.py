"""Flight watches: the flights a person asked Detour to keep an eye on, with a price line that grows every few hours and
a call on when to book. No web code in here.

A watch is a search, kept: who flies (each passenger from their own city), where to, and the dates, set or dynamic (a window,
the least nights, the days of the week to leave and come back on). Every CHECK_HOURS the job (`python -m server.flightwatch`,
run by .github/workflows/watch-flights.yml) looks up the cheapest real one-way fares for each leg, picks the cheapest dates
everyone can fly on, and adds one point: the price for the whole group. Then it decides: book now, wait, or keep watching.

The call starts from rules anyone can check (the lowest price seen, how far off the trip is, the person's own price). When the AI
is set up it also reads the news for the route (strikes, events, holidays, sales) and explains its call in plain words; it may only
quote prices this file gave it, and only links its web search returned. When the call is to book, the person gets an email once
per new low.
"""
import json
import re
import sys
import time
from datetime import date, datetime, timedelta, timezone

from . import ai_content, mailer
from .codes import place_code, search_link

MAX_WATCHES = 8              # per account: every watch costs a few requests at every check
MAX_PASSENGERS = 9
MAX_ALSO = 3          # other cities a passenger can fly from (Dubai, and also Abu Dhabi or Sharjah)
NEAR_AIRPORT_KM = 170
MAX_HOURS = 30               # the longest flight time a filter can ask for; past it is "any"
CHECK_HOURS = 6              # how often the job runs (see the workflow); the cheap-fare cache changes a few times a day
WINDOW_DAYS = 120            # the longest window of dates a dynamic watch may have
AHEAD_DAYS = 330             # how far ahead a trip may start
AI_EVERY_HOURS = 24          # the AI reads the news for a watch at most this often, unless a new low or the person's price is hit
# Times of day a flexible watch may leave or come back at: (name, first hour, hour it ends), by the departure's local time
TIMES = [("morning", 5, 12), ("afternoon", 12, 18), ("evening", 18, 24), ("night", 0, 5)]
DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
VERDICTS = ("buy", "wait", "watch")
SOURCE_LIVE = "aviasales-cache"
SOURCE_STORED = "stored-fares"
SOURCE_GOOGLE = "google-flights"
GOOGLE_EVERY_HOURS = 24       # a watch the cheap-fare cache has nothing for is looked up on Google Flights at most this often
GOOGLE_DAYS = 3               # and on at most this many days each way (one search a day and city: the month's budget is shared)


class LimitReached(Exception):
    pass


def _now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _day(value, name):
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        raise ValueError(f"{name} is not a date.")


def _place(conn, name):
    name = re.sub(r"\s+", " ", str(name or "")).strip()[:80]
    if not name:
        return None
    return conn.execute("SELECT * FROM places WHERE lower(name) = lower(?)", (name,)).fetchone()


def _times(raw):
    """Four booleans (morning, afternoon, evening, night); all on when not given or none is on."""
    if not isinstance(raw, list) or len(raw) != len(TIMES):
        return [True] * len(TIMES)
    on = [bool(t) for t in raw]
    return on if any(on) else [True] * len(TIMES)


def _in_times(hour, times):
    """A departure hour inside the times asked for; an hour that is not known is kept (stored fares do not say)."""
    if hour is None or all(times):
        return True
    return any(on and a <= hour < b for on, (_, a, b) in zip(times, TIMES))


def _days(raw):
    if not isinstance(raw, list) or len(raw) != 7:
        return [True] * 7
    days = [bool(d) for d in raw]
    return days if any(days) else [True] * 7


# ---------------------------------------------------------------- the search a watch keeps

def _can_pair(start, end, shortest, longest, out_days, back_days):
    """Some day out and day back in the window fit the days of the week and the length of stay."""
    for i in range((end - start).days + 1):
        depart = start + timedelta(days=i)
        if not out_days[depart.weekday()]:
            continue
        last = (end - depart).days if longest is None else min(longest, (end - depart).days)
        if any(back_days[(depart + timedelta(days=n)).weekday()] for n in range(shortest, last + 1)):
            return True
    return False


def clean_spec(conn, raw, today=None):
    """The watch as Detour keeps it, or ValueError saying what is missing. raw is
    {passengers: [{name, from, also?: [other cities they could fly from]}], destination, dates: {mode: set, depart, return} or
    {mode: dynamic, from, to, min_nights, max_nights, out_days[7], back_days[7], out_times[4], back_times[4], one_way}, target_eur}.
    max_nights is the longest stay (None: up to the end of the window); the times are morning, afternoon, evening and night."""
    today = today or date.today()
    raw = raw if isinstance(raw, dict) else {}
    dest = _place(conn, raw.get("destination"))
    if not dest or dest["kind"] == "country":   # a trip that is a country so far: its best airport for these passengers
        from . import fly_into
        origins = [p.get("from") for p in raw.get("passengers") or [] if isinstance(p, dict)]
        try:
            dest = _place(conn, fly_into.choose(conn, dest["name"] if dest else raw.get("destination"), origins, use_ai=False)["city"])
        except ValueError:
            dest = None
    if not dest:
        raise ValueError("Add where you want to fly to." if not raw.get("destination") else f"Detour does not know {raw.get('destination')} yet.")
    if not place_code(dest):
        raise ValueError(f"There are no flights to track to {dest['name']}: pick a city.")
    people = raw.get("passengers") if isinstance(raw.get("passengers"), list) else []
    if not people:
        raise ValueError("Add at least one passenger.")
    if len(people) > MAX_PASSENGERS:
        raise ValueError(f"A watch can follow up to {MAX_PASSENGERS} passengers.")
    passengers = []
    for i, p in enumerate(people):
        p = p if isinstance(p, dict) else {}
        name = re.sub(r"\s+", " ", str(p.get("name") or "")).strip()[:40]
        origin = _place(conn, p.get("from"))
        who = name or f"Passenger {i + 1}"
        if not origin:
            raise ValueError(f"Add where {who} flies from." if not p.get("from") else f"Detour does not know {p.get('from')} yet.")
        if not place_code(origin):
            raise ValueError(f"There are no flights to track from {origin['name']}: pick a city.")
        if place_code(origin) == place_code(dest):
            raise ValueError(f"{who} already lives in {dest['name']}.")
        also, codes = [], {place_code(origin)}
        for extra in (p.get("also") if isinstance(p.get("also"), list) else [])[:MAX_ALSO]:
            other = _place(conn, extra)
            if not other:
                raise ValueError(f"Detour does not know {extra} yet.")
            code = place_code(other)
            if not code:
                raise ValueError(f"There are no flights to track from {other['name']}: pick a city.")
            if code in codes or code == place_code(dest):
                continue
            codes.add(code)
            also.append(other["name"])
        passengers.append({"name": name, "from": origin["name"], **({"also": also} if also else {})})

    d = raw.get("dates") if isinstance(raw.get("dates"), dict) else {}
    if d.get("mode") == "dynamic":
        start, end = _day(d.get("from"), "The first day"), _day(d.get("to"), "The last day")
        if end < start:
            start, end = end, start
        if (end - start).days > WINDOW_DAYS:
            raise ValueError(f"Keep the window under {WINDOW_DAYS // 30} months.")
        one_way = bool(d.get("one_way"))
        try:
            nights = max(1, min(60, int(d.get("min_nights") or 1)))
        except (TypeError, ValueError):
            nights = 1
        if not one_way and (end - start).days < nights:
            raise ValueError(f"The window is shorter than {nights} nights.")
        try:
            longest = int(d["max_nights"]) if d.get("max_nights") not in (None, "", False) else None
        except (TypeError, ValueError):
            longest = None
        if longest is not None:
            longest = max(nights, min(60, longest))
        out_days, back_days = _days(d.get("out_days")), _days(d.get("back_days"))
        if not one_way and not _can_pair(start, end, nights, longest, out_days, back_days):
            raise ValueError("No dates in that window fit those days and that length of stay: change one of them.")
        dates = {"mode": "dynamic", "from": start.isoformat(), "to": end.isoformat(), "min_nights": nights, "max_nights": longest,
                 "out_days": out_days, "back_days": back_days,
                 "out_times": _times(d.get("out_times")), "back_times": _times(d.get("back_times")), "one_way": one_way}
        first = start
    else:
        if not d.get("depart"):
            raise ValueError("Add the dates you want to fly.")
        depart = _day(d.get("depart"), "The day you leave")
        back = _day(d["return"], "The day you come back") if d.get("return") else None
        if back and back <= depart:
            raise ValueError("Come back after the day you leave.")
        dates = {"mode": "set", "depart": depart.isoformat(), "return": back.isoformat() if back else None}
        first = depart
    if first < today:
        raise ValueError("Those dates have passed.")
    if (first - today).days > AHEAD_DAYS:
        raise ValueError("Fares are not out that far ahead yet: pick dates within the next 11 months.")

    target = raw.get("target_eur")
    if target in ("", None):
        target = None
    else:
        try:
            target = round(float(target), 2)
        except (TypeError, ValueError):
            raise ValueError("That price is not valid.")
        if not 0 < target <= 100000:
            raise ValueError("That price is not valid.")
    return {"passengers": passengers, "destination": dest["name"], "dates": dates, "target_eur": target,
            "filters": clean_filters(raw.get("filters"))}


def clean_filters(raw):
    """{direct: non-stop flights only, max_hours: the longest a leg may take (None: any)}."""
    raw = raw if isinstance(raw, dict) else {}
    hours = raw.get("max_hours")
    try:
        hours = int(hours) if hours not in (None, "", False) else None
    except (TypeError, ValueError):
        hours = None
    if hours is not None and not 1 <= hours <= MAX_HOURS:
        hours = None
    return {"direct": bool(raw.get("direct")), "max_hours": hours}


def origins_of(p):
    """The cities a passenger can fly from: their own first, then the others they would also use."""
    return (p["from"], *(p.get("also") or []))


def groups(spec):
    """[(origins, how many fly from there, names)], in the order the passengers were given; origins is the tuple of cities they
    can fly from, their own first (one city for most)."""
    out = {}
    for p in spec["passengers"]:
        out.setdefault(origins_of(p), []).append(p["name"])
    return [(origins, len(names), [n for n in names if n]) for origins, names in out.items()]


def _either(names):
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} or {names[-1]}"


def airports_near(conn, name, limit=4):
    """Other cities with an airport within NEAR_AIRPORT_KM of a city, nearest first: [{name, km}]. Dubai gives Sharjah, Ras Al
    Khaimah and Abu Dhabi, to fly from whichever is cheapest."""
    from .ground import km
    home = _place(conn, name)
    if not home or home["lat"] is None:
        return []
    own = place_code(home)
    box = NEAR_AIRPORT_KM / 100
    rows = conn.execute(
        "SELECT * FROM places WHERE kind = 'city' AND iata IS NOT NULL AND iata != '' AND (intl = 1 OR is_destination = 1) "
        "AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ?", (home["lat"] - box, home["lat"] + box, home["lon"] - box * 1.4, home["lon"] + box * 1.4)).fetchall()
    out, seen = [], {own}
    for r in rows:
        code = place_code(r)
        far = km(home, r)
        if not code or code in seen or far > NEAR_AIRPORT_KM:
            continue
        seen.add(code)
        size = 0 if r["is_destination"] else {"L": 1, "M": 2}.get(r["airport_type"] or "", 3)
        out.append({"name": r["name"].split(",")[0], "km": int(round(far)), "_size": size})
    # the big airports first (more flights, better fares), shown nearest first
    out = sorted(sorted(out, key=lambda x: (x["_size"], x["km"]))[:limit], key=lambda x: x["km"])
    return [{"name": x["name"], "km": x["km"]} for x in out]


def _short(iso):
    d = date.fromisoformat(iso)
    return f"{d.day} {d.strftime('%b')}"


def date_text(dates):
    if dates["mode"] == "set":
        if dates["return"]:
            return f"leaving {_short(dates['depart'])} and coming back {_short(dates['return'])}"
        return f"one way on {_short(dates['depart'])}"
    out, back = dates["out_days"], dates["back_days"]
    text = f"any dates between {_short(dates['from'])} and {_short(dates['to'])}"
    if not dates["one_way"]:
        lo, hi = dates["min_nights"], dates.get("max_nights")
        if hi == lo:
            text += f", {lo} night{'s' if lo != 1 else ''}"
        elif hi:
            text += f", {lo} to {hi} nights"
        else:
            text += f", at least {lo} night{'s' if lo != 1 else ''}"
    else:
        text += ", one way"
    for days, word in ((out, "leaving"), (back, "coming back")):
        if word == "coming back" and dates["one_way"]:
            continue
        if not all(days):
            picked = [DAY_NAMES[i] for i, on in enumerate(days) if on]
            text += f", {word} on a {' or '.join(picked) if len(picked) <= 2 else ', '.join(picked[:-1]) + ' or ' + picked[-1]}"
    for key, word in (("out_times", "leaving"), ("back_times", "coming back")):
        times = dates.get(key)
        if not times or all(times) or (word == "coming back" and dates["one_way"]):
            continue
        picked = [TIMES[i][0] for i, on in enumerate(times) if on]
        text += f", {word} in the {' or '.join(picked)}" if len(picked) <= 2 else f", {word} in the {', '.join(picked[:-1])} or {picked[-1]}"
    return text


def describe(spec):
    """One plain sentence: what is being watched."""
    parts = []
    for origins, count, names in groups(spec):
        who = ", ".join(names) if names and len(names) == count else f"{count} passenger{'s' if count != 1 else ''}"
        parts.append(f"{who} from {_either(origins)}")
    people = "; ".join(parts)
    f = spec.get("filters") or {}
    extra = "".join([", direct flights only" if f.get("direct") else "",
                     f", up to {f['max_hours']} hours a flight" if f.get("max_hours") else ""])
    return f"Flights to {spec['destination']} for {people}, {date_text(spec['dates'])}{extra}."


# ---------------------------------------------------------------- prices

def _months(start, end):
    out, y, m = [], start.year, start.month
    while (y, m) <= (end.year, end.month):
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def _window(dates):
    """(first day out, last day out, first day back, last day back or None)."""
    if dates["mode"] == "set":
        d = date.fromisoformat(dates["depart"])
        r = date.fromisoformat(dates["return"]) if dates["return"] else None
        return d, d, r, r
    a, b = date.fromisoformat(dates["from"]), date.fromisoformat(dates["to"])
    return a, b, (None if dates["one_way"] else a), (None if dates["one_way"] else b)


def _fits(offer, filters):
    """A fare the filters allow. A fare whose stops are not known is not counted as direct; one whose flight time is not known is
    kept (the cheap-fare cache does not always say)."""
    if filters.get("direct") and offer.get("transfers") != 0:
        return False
    hours, minutes = filters.get("max_hours"), offer.get("minutes")
    return not (hours and isinstance(minutes, (int, float)) and minutes > hours * 60)


def _cheapest_by_day(offers, first, last, filters=None, times=None):
    out = {}
    for o in offers:
        day = o.get("departs_on")
        if not day or not isinstance(o.get("price"), (int, float)) or not _fits(o, filters or {}):
            continue
        if times and not _in_times(o.get("hour"), times):
            continue
        if first.isoformat() <= day <= last.isoformat() and (day not in out or o["price"] < out[day]):
            out[day] = float(o["price"])
    return out


def price(conn, spec, offers_for, today=None):
    """The cheapest dates every group can fly on, and what they cost: {total_eur, depart, return, legs: [...]} or None when no
    real fare covers every leg. offers_for(origin_code, dest_code, month, direct) gives one-way fares per person, in euros."""
    today = today or date.today()
    dates = spec["dates"]
    out_a, out_b, back_a, back_b = _window(dates)
    out_a = max(out_a, today)
    if out_b < out_a:
        return None
    dest = _place(conn, spec["destination"])
    d_code = place_code(dest)
    plan = []
    filters = spec.get("filters") or {}
    direct = bool(filters.get("direct"))
    for origins, count, names in groups(spec):
        # each city they can fly from, priced on its own: out and back from the same airport, so one search books it
        ways = []
        for origin in origins:
            o_code = place_code(_place(conn, origin))
            outs, backs = [], []
            for m in _months(out_a, out_b):
                outs += offers_for(o_code, d_code, m, direct)
            if back_a:
                for m in _months(back_a, back_b):
                    backs += offers_for(d_code, o_code, m, direct)
            ways.append({"from": origin, "code": o_code,
                         "out": _cheapest_by_day(outs, out_a, out_b, filters, dates.get("out_times")),
                         "back": _cheapest_by_day(backs, back_a, back_b, filters, dates.get("back_times")) if back_a else {}})
        plan.append({"count": count, "names": names, "ways": ways, "home": origins[0]})

    def cheapest(g, out_key, back_key):
        """The way this group flies on these dates for least, or None when no city of theirs has fares for both"""
        best_way = None
        for w in g["ways"]:
            if out_key not in w["out"] or (back_key and back_key not in w["back"]):
                continue
            cost = w["out"][out_key] + (w["back"][back_key] if back_key else 0)
            if best_way is None or cost < best_way[0]:
                best_way = (cost, w)
        return best_way

    best = None
    span = (out_b - out_a).days
    for i in range(span + 1):
        depart = out_a + timedelta(days=i)
        key = depart.isoformat()
        if dates["mode"] == "dynamic" and not dates["out_days"][depart.weekday()]:
            continue
        if any(all(key not in w["out"] for w in g["ways"]) for g in plan):
            continue
        if not back_a:
            picked = [cheapest(g, key, None) for g in plan]
            cost = sum(g["count"] * c[0] for g, c in zip(plan, picked))
            if best is None or cost < best[0]:
                best = (cost, key, None, [c[1] for c in picked])
            continue
        if dates["mode"] == "set":
            backs = [back_a]
        else:
            last = (back_b - depart).days if not dates.get("max_nights") else min(dates["max_nights"], (back_b - depart).days)
            backs = [depart + timedelta(days=n) for n in range(dates["min_nights"], last + 1)]
        for r in backs:
            rk = r.isoformat()
            if dates["mode"] == "dynamic" and not dates["back_days"][r.weekday()]:
                continue
            picked = [cheapest(g, key, rk) for g in plan]
            if any(c is None for c in picked):
                continue
            cost = sum(g["count"] * c[0] for g, c in zip(plan, picked))
            if best is None or cost < best[0]:
                best = (cost, key, rk, [c[1] for c in picked])
    if not best:
        return None
    total, depart, ret, ways = best
    legs = [{"from": w["from"], "count": g["count"], "names": g["names"], "out_eur": round(w["out"][depart]),
             "back_eur": round(w["back"][ret]) if ret else None,
             "link": search_link(w["code"], d_code, depart, ret, g["count"]),
             **({"home": g["home"], "options": [x["from"] for x in g["ways"]]} if len(g["ways"]) > 1 else {})}
            for g, w in zip(plan, ways)]
    return {"total_eur": round(total), "depart": depart, "return": ret, "legs": legs}


def _ids_for(conn, code):
    from .codes import PLACE_CODES
    names = [n for n, c in PLACE_CODES.items() if c == code]
    marks = ",".join("?" * len(names)) or "''"
    return [r["id"] for r in conn.execute(f"SELECT id FROM places WHERE iata = ? OR name IN ({marks})", (code, *names)).fetchall()]


def stored_offers(conn):
    """Fares the weekly job already stored (one way, per day), for when the live cache cannot be asked."""
    def offers(o_code, d_code, month, direct=False):
        o_ids, d_ids = _ids_for(conn, o_code), _ids_for(conn, d_code)
        if not o_ids or not d_ids:
            return []
        rows = conn.execute(
            f"SELECT flight_eur, travel_date, departs_on, transfers FROM fares WHERE is_estimate = 0 AND travel_date IS NOT NULL "
            f"AND travel_date >= ? AND travel_date <= ? AND origin_id IN ({','.join('?' * len(o_ids))}) "
            f"AND destination_id IN ({','.join('?' * len(d_ids))})", (month + "-01", month + "-31", *o_ids, *d_ids)).fetchall()
        return [{"price": r["flight_eur"], "departs_on": str(r["departs_on"] or r["travel_date"])[:10], "transfers": r["transfers"]}
                for r in rows]
    return offers


def live_offers(token, pause=0.1):
    """The live cheap-fare cache (Travelpayouts), one request per route and month, remembered for this run."""
    from .ingest_fares import RateLimited, aviasales_cheapest
    seen = {}

    def offers(o_code, d_code, month, direct=False):
        key = (o_code, d_code, month, direct)
        if key not in seen:
            got = []
            for attempt in range(3):
                try:
                    got = [o for o in aviasales_cheapest(token, o_code, d_code, month, direct) if o["currency"] == "eur"]
                    break
                except RateLimited:
                    time.sleep(2 + attempt * 3)
                except RuntimeError:
                    break
            seen[key] = got
            time.sleep(pause)
        return seen[key]
    return offers


def _spread(days, n):
    """n days spread evenly over the list (all of them when there are few)."""
    if len(days) <= n:
        return days
    return [days[round(i * (len(days) - 1) / (n - 1))] for i in range(n)] if n > 1 else days[:1]


def google_days(spec, today=None):
    """The days a Google Flights look-up searches: the set dates, or a few of the flexible ones (out, back)."""
    today = today or date.today()
    dates = spec["dates"]
    out_a, out_b, back_a, back_b = _window(dates)
    out_a = max(out_a, today)
    if out_b < out_a:
        return [], []
    if dates["mode"] == "set":
        return [out_a], [back_a] if back_a else []
    allowed = [out_a + timedelta(days=i) for i in range((out_b - out_a).days + 1)]
    outs = _spread([d for d in allowed if dates["out_days"][d.weekday()]], GOOGLE_DAYS)
    backs = []
    if back_a:
        for d in outs:
            top = dates.get("max_nights") or dates["min_nights"] + 3
            for n in range(dates["min_nights"], top + 1):
                r = d + timedelta(days=n)
                if r > back_b:
                    break
                if dates["back_days"][r.weekday()]:
                    backs.append(r)
                    break
    return outs, sorted(set(backs))


def google_offers(conn, spec, today=None, search=None):
    """Fares from Google Flights (live, through SerpApi) in the shape offers_for gives, for the days google_days picks: for a route
    the cheap-fare cache knows nothing about (it only has fares someone searched lately)."""
    from . import live
    from .codes import airport_ids
    outs, backs = google_days(spec, today)
    d_code = place_code(_place(conn, spec["destination"]))
    search = search or live.search
    seen = {}

    def offers(o_code, to_code, month, direct=False):
        got = []
        for day in (outs if to_code == d_code else backs):
            if day.isoformat()[:7] != month:
                continue
            key = (o_code, to_code, day)
            if key not in seen:
                try:
                    answer = search(conn, airport_ids(o_code), airport_ids(to_code), day, None)
                except live.LiveError:
                    answer = {}
                seen[key] = [{"price": o["price"], "departs_on": day.isoformat(),
                              "hour": o["depart"] // 60 if isinstance(o.get("depart"), int) else None,
                              "transfers": o.get("stops"), "minutes": o.get("minutes")}
                             for o in (answer or {}).get("options") or [] if isinstance(o.get("price"), (int, float))]
            got += seen[key]
        return got
    return offers


def google_ready(conn):
    """Live search is set up here and the month's budget is not mostly spent (flights for people searching come first)."""
    from . import live
    return live.configured() and live.spent_this_month(conn) < live.monthly_limit() * 0.7


def _google_tried(conn, watch_id, now):
    row = conn.execute("SELECT fetched_at FROM place_cache WHERE key = ?", (f"watch-google|{watch_id}",)).fetchone()
    try:
        return bool(row) and datetime.fromisoformat(now) - datetime.fromisoformat(row["fetched_at"]) < timedelta(hours=GOOGLE_EVERY_HOURS)
    except (TypeError, ValueError):
        return False


def _google_mark(conn, watch_id, now):
    conn.execute("INSERT INTO place_cache (key, payload, fetched_at) VALUES (?, '{}', ?) "
                 "ON CONFLICT (key) DO UPDATE SET fetched_at = excluded.fetched_at", (f"watch-google|{watch_id}", now))


def check_with_backup(conn, watch, offers_for, source, today=None, now=None, use_ai=True, notify=True, call=None, search=None):
    """check(), and when the cheap-fare cache had nothing, once a day the same watch on Google Flights."""
    found = check(conn, watch, offers_for, source, today=today, now=now, use_ai=use_ai, notify=notify, call=call)
    now = now or _now()
    if found or not (search or google_ready(conn)) or _google_tried(conn, watch["id"], now):
        return found
    _google_mark(conn, watch["id"], now)
    spec = json.loads(watch["spec"])
    return check(conn, watch, google_offers(conn, spec, today, search), SOURCE_GOOGLE, today=today, now=now, use_ai=use_ai, notify=notify, call=call)


def check_one(conn, watch_id, use_ai=True):
    """A check of one watch now (just made, or seen with no price yet): the cheap-fare cache, then Google Flights."""
    row = conn.execute("SELECT * FROM flight_watches WHERE id = ?", (watch_id,)).fetchone()
    if not row or not _row_spec(row) or points(conn, watch_id):
        return None
    offers_for, source = default_offers(conn)
    found = check_with_backup(conn, row, offers_for, source, use_ai=use_ai, notify=False)
    conn.commit()
    return found


def default_offers(conn):
    """The live cache when this server has its token, else the stored fares; and the source name to record."""
    from .ingest_fares import read_token
    token = read_token()
    return (live_offers(token), SOURCE_LIVE) if token else (stored_offers(conn), SOURCE_STORED)


# ---------------------------------------------------------------- the store

def _row_spec(row):
    try:
        return json.loads(row["spec"])
    except (TypeError, ValueError):
        return None


def record(conn, watch_id, found, source, now):
    conn.execute("INSERT INTO watch_prices (watch_id, at, total_eur, depart, ret, legs, source) VALUES (?, ?, ?, ?, ?, ?, ?) "
                 "ON CONFLICT (watch_id, at) DO NOTHING",
                 (watch_id, now, found["total_eur"], found["depart"], found["return"], json.dumps(found["legs"]), source))


def points(conn, watch_id):
    return conn.execute("SELECT at, total_eur, depart, ret, legs, source FROM watch_prices WHERE watch_id = ? ORDER BY at",
                        (watch_id,)).fetchall()


# ---------------------------------------------------------------- what the price did before the watch started

HISTORY_DAYS = 180           # how far back the history behind a watch's line goes


def _monday(iso):
    d = date.fromisoformat(iso[:10])
    return (d - timedelta(days=d.weekday())).isoformat()


def _weekly(conn, o_ids, d_ids, months, since):
    """{Monday: the cheapest one-way fare found that week} for a route and departure months, from fare_history."""
    if not o_ids or not d_ids or not months:
        return {}
    marks = lambda xs: ",".join("?" * len(xs))
    rows = conn.execute(
        f"SELECT day, flight_eur FROM fare_history WHERE origin_id IN ({marks(o_ids)}) AND destination_id IN ({marks(d_ids)}) "
        f"AND month IN ({marks(months)}) AND day >= ?", (*o_ids, *d_ids, *months, since)).fetchall()
    out = {}
    for r in rows:
        week = _monday(r["day"])
        out[week] = min(out.get(week, r["flight_eur"]), r["flight_eur"])
    return out


def _together(per_group):
    """Totals for the whole group on the days every group has a price: per_group is [(count, {day: price per person})]."""
    if not per_group or any(not prices for _, prices in per_group):
        return []
    days = set.intersection(*[set(prices) for _, prices in per_group])
    return [{"day": d, "total_eur": round(sum(c * prices[d] for c, prices in per_group))} for d in sorted(days)]


def route_history(conn, spec, today=None):
    """The cheapest fares Detour recorded for these routes and departure months, week by week, for the whole group (out and back)."""
    today = today or date.today()
    out_a, out_b, back_a, back_b = _window(spec["dates"])
    since = (today - timedelta(days=HISTORY_DAYS)).isoformat()
    d_ids = _ids_for(conn, place_code(_place(conn, spec["destination"])))
    per_group = []
    for origins, count, _ in groups(spec):
        week = {}
        for origin in origins:      # week by week, the cheapest of the cities they can fly from
            o_ids = _ids_for(conn, place_code(_place(conn, origin)))
            out = _weekly(conn, o_ids, d_ids, _months(out_a, out_b), since)
            if back_a:
                back = _weekly(conn, d_ids, o_ids, _months(back_a, back_b), since)
                out = {w: out[w] + back[w] for w in out if w in back}
            for w, eur in out.items():
                week[w] = min(week.get(w, eur), eur)
        per_group.append((count, week))
    return _together(per_group)


def google_history(conn, spec, depart, ret, search=None, today=None):
    """Google Flights' own price history for these exact dates (about the last two months), one live search per city flown from,
    for the whole group. Empty when live search is not set up, would eat into the month's budget, or has no history."""
    from . import live
    from .codes import airport_ids
    if search is None:
        if not live.configured() or live.spent_this_month(conn) > live.monthly_limit() * 0.7:
            return []
        search = live.search
    d_code = place_code(_place(conn, spec["destination"]))
    per_group = []
    for origins, count, _ in groups(spec):
        # one search from all their airports at once (Google takes several, comma separated)
        o_ids = ",".join(dict.fromkeys(i for o in origins for i in airport_ids(place_code(_place(conn, o))).split(",")))
        try:
            got = search(conn, o_ids, airport_ids(d_code), date.fromisoformat(depart),
                         date.fromisoformat(ret) if ret else None)
        except live.LiveError:
            return []
        history = ((got or {}).get("insights") or {}).get("history") or []
        prices = {}
        for stamp, eur in history:
            day = datetime.fromtimestamp(stamp, timezone.utc).date().isoformat()
            prices[day] = min(prices.get(day, eur), eur)
        per_group.append((count, prices))
    return _together(per_group)


def save_history(conn, watch_id, source, rows):
    conn.execute("DELETE FROM watch_history WHERE watch_id = ? AND source = ?", (watch_id, source))
    for r in rows:
        conn.execute("INSERT INTO watch_history (watch_id, day, total_eur, source) VALUES (?, ?, ?, ?) "
                     "ON CONFLICT (watch_id, day, source) DO NOTHING", (watch_id, r["day"], r["total_eur"], source))


def add_watch(conn, user_id, raw, offers_for=None, source=None, today=None, now=None, search=None):
    """Starts a watch and checks its price once. Returns the new id. ValueError for bad input, LimitReached at the limit."""
    spec = clean_spec(conn, raw, today)
    n = conn.execute("SELECT COUNT(*) AS n FROM flight_watches WHERE user_id = ?", (user_id,)).fetchone()["n"]
    if n >= MAX_WATCHES:
        raise LimitReached(f"You can watch {MAX_WATCHES} trips. Stop one to add another.")
    for row in conn.execute("SELECT spec FROM flight_watches WHERE user_id = ?", (user_id,)).fetchall():
        old = _row_spec(row)
        if old and {k: old.get(k) for k in ("passengers", "destination", "dates", "filters")} == {k: spec[k] for k in ("passengers", "destination", "dates", "filters")}:
            raise ValueError("You are already watching those flights.")
    now = now or _now()
    row = conn.execute("INSERT INTO flight_watches (user_id, spec, target_eur, created_at) VALUES (?, ?, ?, ?) RETURNING id",
                       (user_id, json.dumps(spec), spec["target_eur"], now)).fetchone()
    if offers_for is None:
        offers_for, source = default_offers(conn)
    found = check(conn, {"id": row["id"], "spec": json.dumps(spec), "target_eur": spec["target_eur"], "advice": None,
                         "notified_eur": None, "user_id": user_id}, offers_for, source, today=today, now=now, use_ai=False, notify=False)
    save_history(conn, row["id"], "route", route_history(conn, spec, today))
    d = spec["dates"]
    depart, ret = (found["depart"], found["return"]) if found else ((d["depart"], d["return"]) if d["mode"] == "set" else (None, None))
    if depart:
        save_history(conn, row["id"], "google", google_history(conn, spec, depart, ret, search, today))
    conn.commit()
    return row["id"]


def replace_watch(conn, user_id, watch_id, raw, **kw):
    """The same watch with a new search (other dates, say): the new one is checked first, then takes the old one's place, with a
    new price line. Returns the new id, or None when there is no such watch. ValueError for bad input."""
    if not conn.execute("SELECT 1 FROM flight_watches WHERE id = ? AND user_id = ?", (watch_id, user_id)).fetchone():
        return None
    spec = clean_spec(conn, raw, kw.get("today"))
    keys = ("passengers", "destination", "dates", "filters")
    for row in conn.execute("SELECT spec FROM flight_watches WHERE user_id = ? AND id != ?", (user_id, watch_id)).fetchall():
        old = _row_spec(row)
        if old and {k: old.get(k) for k in keys} == {k: spec[k] for k in keys}:
            raise ValueError("You are already watching those flights.")
    remove_watch(conn, user_id, watch_id)
    return add_watch(conn, user_id, spec, **kw)


def set_target(conn, user_id, watch_id, target_eur):
    if target_eur is not None and not 0 < float(target_eur) <= 100000:
        raise ValueError("That price is not valid.")
    row = conn.execute("SELECT * FROM flight_watches WHERE id = ? AND user_id = ?", (watch_id, user_id)).fetchone()
    if not row:
        return False
    spec = _row_spec(row) or {}
    spec["target_eur"] = target_eur
    conn.execute("UPDATE flight_watches SET target_eur = ?, spec = ? WHERE id = ?", (target_eur, json.dumps(spec), watch_id))
    row = conn.execute("SELECT * FROM flight_watches WHERE id = ?", (watch_id,)).fetchone()
    pts = points(conn, watch_id)
    if pts:                                        # the call changes at once when the person's own price is reached or moved
        advice = rule_advice(signals(spec, pts, target_eur))
        old = _advice(row)
        if old and old.get("by") == "ai" and old.get("verdict") == advice["verdict"]:
            advice = old
        conn.execute("UPDATE flight_watches SET advice = ? WHERE id = ?", (json.dumps(advice), watch_id))
    conn.commit()
    return True


def remove_watch(conn, user_id, watch_id):
    for table in ("watch_prices", "watch_history"):
        conn.execute(f"DELETE FROM {table} WHERE watch_id IN (SELECT id FROM flight_watches WHERE id = ? AND user_id = ?)",
                     (watch_id, user_id))
    cur = conn.execute("DELETE FROM flight_watches WHERE id = ? AND user_id = ?", (watch_id, user_id))
    conn.commit()
    return bool(cur.rowcount)


def _advice(row):
    try:
        return json.loads(row["advice"]) if row["advice"] else None
    except (TypeError, ValueError, KeyError, IndexError):
        return None


def adopt_old_routes(conn, user_id):
    """The routes of the first tracker (one city to another, a whole month, one way) become watches, once."""
    old = conn.execute("SELECT t.*, o.name AS origin, d.name AS destination FROM tracked_routes t JOIN places o ON o.id = t.origin_id "
                       "JOIN places d ON d.id = t.destination_id WHERE t.user_id = ?", (user_id,)).fetchall()
    if not old:
        return
    today = date.today()
    for t in old:
        start = max(date.fromisoformat(t["month"] + "-01"), today)
        end = (date.fromisoformat(t["month"] + "-01") + timedelta(days=32)).replace(day=1) - timedelta(days=1)
        spec = {"passengers": [{"name": "", "from": t["origin"]}], "destination": t["destination"], "target_eur": t["target_eur"],
                "dates": {"mode": "dynamic", "from": start.isoformat(), "to": end.isoformat(), "min_nights": 1,
                          "out_days": [True] * 7, "back_days": [True] * 7, "one_way": True}}
        if end >= today:
            try:
                spec = clean_spec(conn, spec, today)
                conn.execute("INSERT INTO flight_watches (user_id, spec, target_eur, created_at) VALUES (?, ?, ?, ?)",
                             (user_id, json.dumps(spec), spec["target_eur"], t["created_at"]))
            except ValueError:
                pass
        conn.execute("DELETE FROM tracked_routes WHERE id = ?", (t["id"],))
    conn.commit()


def _ago(pts, hours, now_at):
    """The last point at least `hours` before the newest one."""
    cutoff = datetime.fromisoformat(now_at) - timedelta(hours=hours)
    older = [p for p in pts if datetime.fromisoformat(p["at"]) <= cutoff]
    return older[-1]["total_eur"] if older else None


def _history(conn, watch_id):
    """The line before the watch began: Google Flights' history when there is one (it is for these exact flights), else the
    weekly fares Detour recorded for the routes."""
    rows = conn.execute("SELECT day, total_eur, source FROM watch_history WHERE watch_id = ? ORDER BY day", (watch_id,)).fetchall()
    google = [r for r in rows if r["source"] == "google"]
    use = google or [r for r in rows if r["source"] == "route"]
    return {"source": use[0]["source"] if use else None, "points": [{"day": r["day"], "total_eur": r["total_eur"]} for r in use]}


def list_watches(conn, user_id):
    adopt_old_routes(conn, user_id)
    out = []
    for row in conn.execute("SELECT * FROM flight_watches WHERE user_id = ? ORDER BY id", (user_id,)).fetchall():
        spec = _row_spec(row)
        if not spec:
            continue
        pts = points(conn, row["id"])
        prices = [p["total_eur"] for p in pts]
        last = pts[-1] if pts else None
        legs = json.loads(last["legs"]) if last else []
        people = len(spec["passengers"])
        out.append({
            "id": row["id"], "spec": spec, "summary": describe(spec), "target_eur": row["target_eur"],
            "created_at": row["created_at"], "checked_at": row["checked_at"], "people": people,
            "points": [{"at": p["at"], "total_eur": p["total_eur"]} for p in pts],
            "now": {"total_eur": last["total_eur"], "per_person_eur": round(last["total_eur"] / people), "depart": last["depart"],
                    "return": last["ret"], "legs": legs, "source": last["source"], "at": last["at"]} if last else None,
            "lowest_eur": min(prices) if prices else None, "highest_eur": max(prices) if prices else None,
            "change_day_eur": round(prices[-1] - _ago(pts, 24, last["at"])) if last and _ago(pts, 24, last["at"]) is not None else None,
            "change_week_eur": round(prices[-1] - _ago(pts, 24 * 7, last["at"])) if last and _ago(pts, 24 * 7, last["at"]) is not None else None,
            "advice": _advice(row), "notified_at": row["notified_at"],
            "history": _history(conn, row["id"]),
            "below_target": bool(last and row["target_eur"] is not None and last["total_eur"] <= row["target_eur"]),
        })
    return out


# ---------------------------------------------------------------- the call: book, wait or keep watching

def _first_day(spec):
    d = spec["dates"]
    return date.fromisoformat(d["depart"] if d["mode"] == "set" else d["from"])


def signals(spec, pts, target, today=None):
    """The plain facts the call rests on."""
    today = today or date.today()
    prices = [p["total_eur"] for p in pts]
    now_at = pts[-1]["at"]
    first = _first_day(spec)
    depart = pts[-1]["depart"] if "depart" in pts[-1].keys() else None
    days_left = ((date.fromisoformat(depart) if depart else first) - today).days
    day_before = _ago(pts, 24, now_at)
    week_before = _ago(pts, 24 * 7, now_at)
    hours = (datetime.fromisoformat(now_at) - datetime.fromisoformat(pts[0]["at"])).total_seconds() / 3600
    return {
        "now": prices[-1], "people": len(spec["passengers"]), "lowest": min(prices), "highest": max(prices),
        "checks": len(prices), "hours_watched": round(hours), "days_left": days_left, "target": target,
        "change_day": None if day_before is None else prices[-1] - day_before,
        "change_week": None if week_before is None else prices[-1] - week_before,
        "change_last": prices[-1] - prices[-2] if len(prices) > 1 else None,
        "new_low": len(prices) > 1 and prices[-1] < min(prices[:-1]),
        "depart": depart,
    }


def _eur(value):
    return f"€{round(value):,}"


def rule_advice(s):
    """The call from the facts alone, with the reason in one or two sentences."""
    now, low, left = s["now"], s["lowest"], s["days_left"]
    # still falling: down over the last day, and the last check was lower again
    falling = (s["change_day"] is not None and s["change_day"] < -max(5, now * 0.02) and (s["change_last"] or 0) < 0)
    rising = (s["change_week"] is not None and s["change_week"] > max(5, now * 0.03))
    if s["target"] is not None and now <= s["target"]:
        verdict, headline = "buy", f"Under your price of {_eur(s['target'])}"
        why = f"It is {_eur(now)} for everyone now, {_eur(s['target'] - now)} under the price you set. Prices this good rarely last."
    elif left <= 14:
        verdict, headline = "buy", "Two weeks to go: book now"
        why = "Fares almost always climb in the last two weeks before a flight, and seats run out."
    elif s["checks"] < 4 or s["hours_watched"] < 18:
        verdict, headline = "watch", "Learning this route"
        why = f"First checks: {_eur(now)} for everyone. The line needs a day or two before it says much."
    elif now <= low * 1.01 and left <= 75 and not falling:
        verdict, headline = "buy", "Lowest price seen"
        why = f"{_eur(now)} is the lowest since the watch started, and with {left} days to go there is little room left to fall."
    elif falling:
        verdict, headline = "wait", "Still falling"
        why = f"Down {_eur(-s['change_day'])} in the last day. Wait for it to settle."
    elif left > 100:
        verdict, headline = "wait", "Still far off"
        why = f"{left} days to go. For most routes the cheapest fares come one to three months before the flight."
    elif rising and left <= 45:
        verdict, headline = "buy", "Climbing as the date nears"
        why = f"Up {_eur(s['change_week'])} this week with {left} days to go. It is unlikely to come back down."
    else:
        verdict, headline = "watch", "Nothing to act on yet"
        why = f"{_eur(now)} for everyone, {_eur(now - low)} above the lowest seen."
    return {"verdict": verdict, "headline": headline, "why": why, "factors": [], "by": "rules", "at": _now()}


AI_SYSTEM = """You are Detour's fare watcher. A person asked you to tell them when to book a trip's flights. You get the trip, the price \
history Detour recorded (cheapest real fares, for the whole group, in euros) and the facts worked out from it.

Decide: "buy" (book now), "wait" (it should get cheaper) or "watch" (no clear signal). Use the web search, once or twice, for news that moves \
fares on this route and these dates: strikes, airline route changes or new routes, big events or holidays at the destination, fuel prices, \
conflicts or airspace closures, sales. Weigh it with the history and how far off the trip is. Be careful: say buy only when the price is \
genuinely good or likely to rise.

Reply with JSON only, no prose around it:
{"verdict": "buy|wait|watch", "headline": "under 8 words", "why": "two or three short plain sentences for a student", \
"factors": [{"text": "one short line", "url": "a page your web search returned, or empty"}]}
Up to 4 factors. Use only the prices given to you; never invent a price or a percentage you were not given. No markdown."""


def ai_advice(spec, pts, s, call=None):
    """The AI's call, read the news included, or None when it cannot be had. call(messages) replaces the request in tests and returns
    the answer's content blocks."""
    from . import planner
    history = ", ".join(f"{p['at'][:13].replace('T', ' ')}h {_eur(p['total_eur'])}" for p in pts[-40:])
    facts = {k: v for k, v in s.items() if v is not None}
    text = (f"Trip: {describe(spec)}\nToday: {date.today().isoformat()}\nPrice history (UTC, whole group): {history}\n"
            f"Facts: {json.dumps(facts)}\nThe person's own price: {_eur(s['target']) if s['target'] else 'none, they asked you to find the cheapest moment'}")
    messages = [{"role": "user", "content": text}]
    if call is None:
        if not ai_content.configured():
            return None
        tools = [dict(planner.WEB_SEARCH_TOOL, max_uses=3)] if planner.web_search_on() else []

        def call(m):
            content, container = [], None
            for _ in range(4):
                answer = ai_content.anthropic_turn(m, tools, AI_SYSTEM, timeout=90, max_tokens=3000, container=container)
                content += answer.get("content") or []
                container = (answer.get("container") or {}).get("id") or container
                if answer.get("stop_reason") != "pause_turn":
                    break
                m = m + [{"role": "assistant", "content": answer.get("content") or []}]
            return content
    try:
        content = call(messages)
    except ai_content.AiError:
        return None
    sources = planner.web_sources(content, {})
    data = ai_content.extract_json(planner.answer_text(content) or "")
    if not isinstance(data, dict) or data.get("verdict") not in VERDICTS:
        return None
    allowed = {float(round(v)) for p in pts for v in [p["total_eur"]]} | {float(round(v)) for k, v in s.items()
                                                                          if isinstance(v, (int, float)) and not isinstance(v, bool)}
    allowed |= {float(abs(round(v))) for v in (s.get("change_day"), s.get("change_week")) if v is not None}
    clean = lambda value, limit: planner.without_unsupported(planner.tidy(str(value or ""))[:limit], allowed)
    why = clean(data.get("why"), 500)
    headline = clean(data.get("headline"), 80)
    if not why or not headline:
        return None
    factors = []
    for f in (data.get("factors") or [])[:4]:
        if not isinstance(f, dict):
            continue
        line = clean(f.get("text"), 160)
        url = str(f.get("url") or "")
        if line:
            factors.append({"text": line, "url": url if url in sources else "", "site": re.sub(r"^https://(www\.)?", "", url).split("/")[0][:60] if url in sources else ""})
    return {"verdict": data["verdict"], "headline": headline, "why": why, "factors": factors, "by": "ai", "at": _now()}


def _ai_due(old, s):
    if not old or old.get("by") != "ai":
        return True
    if s["new_low"] or (s["target"] is not None and s["now"] <= s["target"]):
        return True
    try:
        return datetime.now(timezone.utc) - datetime.fromisoformat(old["at"]) >= timedelta(hours=AI_EVERY_HOURS)
    except (KeyError, TypeError, ValueError):
        return True


def decide(spec, pts, target, old=None, use_ai=True, call=None, today=None):
    s = signals(spec, pts, target, today)
    rules = rule_advice(s)
    if s["target"] is not None and s["now"] <= s["target"]:
        use_ai = use_ai and _ai_due(old, s)
        got = ai_advice(spec, pts, s, call) if use_ai else None
        return dict(got, verdict="buy") if got else rules       # their own price was reached: that is always a buy
    if use_ai and _ai_due(old, s):
        got = ai_advice(spec, pts, s, call)
        if got:
            return got
    elif old and old.get("by") == "ai":
        return old
    return rules


# ---------------------------------------------------------------- telling the person

def alert_message(name, spec, now_eur, advice, link):
    first = (name or "").strip() or "there"
    subject = f"Book now: flights to {spec['destination']} at {_eur(now_eur)}"
    reasons = [advice["why"]] + [f["text"] for f in advice.get("factors") or []]
    text = (f"Hi {first},\n\n{describe(spec)}\n\nIt is {_eur(now_eur)} for everyone now. {advice['headline']}.\n\n"
            + "\n".join(f"- {r}" for r in reasons) + f"\n\nSee it in Detour: {link}\n\nDetour")
    import html
    body = mailer._page(f"Book now: {spec['destination']}", [
        f"Hi {html.escape(first)},", html.escape(describe(spec)),
        f"It is <strong>{html.escape(_eur(now_eur))}</strong> for everyone now. {html.escape(advice['headline'])}.",
        *[html.escape(r) for r in reasons],
    ], ("Open the flight tracker", link))
    return subject, text, body


def _notify(conn, watch, spec, now_eur, advice, now):
    """Emails the person once for each new low that is a buy. Returns True when it was sent (or there is no mail service: then the
    tracker shows it)."""
    if advice["verdict"] != "buy":
        return False
    if watch["notified_eur"] is not None and now_eur >= watch["notified_eur"] - 1:
        return False
    user = conn.execute("SELECT email, name FROM users WHERE id = ?", (watch["user_id"],)).fetchone()
    conn.execute("UPDATE flight_watches SET notified_at = ?, notified_eur = ? WHERE id = ?", (now, now_eur, watch["id"]))
    if user and mailer.provider():
        link = (mailer.public_url() or "").rstrip("/") + "/track"
        try:
            mailer.send(user["email"], *alert_message(user["name"], spec, now_eur, advice, link))
        except mailer.MailError as err:
            print(f"[flightwatch] mail to watch {watch['id']} failed: {err}", file=sys.stderr)
    return True


def check(conn, watch, offers_for, source, today=None, now=None, use_ai=True, notify=True, call=None):
    """One check of one watch: a new point when a fare covers every leg, then the call. Returns the point or None."""
    spec = json.loads(watch["spec"])
    now = now or _now()
    found = price(conn, spec, offers_for, today)
    conn.execute("UPDATE flight_watches SET checked_at = ? WHERE id = ?", (now, watch["id"]))
    if not found:
        return None
    record(conn, watch["id"], found, source, now)
    pts = points(conn, watch["id"])
    old = _advice(watch) if "advice" in watch.keys() else None
    advice = decide(spec, pts, watch["target_eur"], old, use_ai=use_ai, call=call, today=today)
    conn.execute("UPDATE flight_watches SET advice = ? WHERE id = ?", (json.dumps(advice), watch["id"]))
    if notify:
        _notify(conn, watch, spec, found["total_eur"], advice, now)
    return found


def refresh_advice(conn, watch_id, call=None):
    """Asks the AI for its call on one watch now (after it was added). Quietly does nothing when it cannot be had."""
    row = conn.execute("SELECT * FROM flight_watches WHERE id = ?", (watch_id,)).fetchone()
    pts = points(conn, watch_id) if row else []
    if not row or not pts:
        return
    spec = _row_spec(row)
    advice = decide(spec, pts, row["target_eur"], None, use_ai=True, call=call)
    conn.execute("UPDATE flight_watches SET advice = ? WHERE id = ?", (json.dumps(advice), watch_id))
    conn.commit()


def check_all(conn, offers_for, source, log=print, today=None, now=None, use_ai=True, call=None):
    """The job: every watch whose dates have not passed gets a check. Watches whose trip has started are removed."""
    today = today or date.today()
    counts = {"watches": 0, "priced": 0, "no_price": 0, "ended": 0}
    for w in conn.execute("SELECT * FROM flight_watches ORDER BY id").fetchall():
        spec = _row_spec(w)
        if not spec:
            continue
        a, b, _, _ = _window(spec["dates"])
        if b < today:
            conn.execute("DELETE FROM watch_prices WHERE watch_id = ?", (w["id"],))
            conn.execute("DELETE FROM watch_history WHERE watch_id = ?", (w["id"],))
            conn.execute("DELETE FROM flight_watches WHERE id = ?", (w["id"],))
            counts["ended"] += 1
            continue
        counts["watches"] += 1
        save_history(conn, w["id"], "route", route_history(conn, spec, today))
        found = check_with_backup(conn, w, offers_for, source, today=today, now=now, use_ai=use_ai, call=call)
        counts["priced" if found else "no_price"] += 1
        conn.commit()
        log(f"watch {w['id']}: {found['total_eur'] if found else 'no fare'}")
    return counts


# ---------------------------------------------------------------- changing a draft from the bar at the bottom

DRAFT_SYSTEM = """You change a flight watch that a person is setting up in a travel app, from what they type. You get the watch as JSON and \
their words. Return the whole watch, changed, as JSON only:
{"passengers": [{"name": "", "from": "City", "also": ["other cities they would fly from, optional"]}], "destination": "City", "dates": {"mode": "set", "depart": "YYYY-MM-DD", "return": "YYYY-MM-DD or null"} \
or {"mode": "dynamic", "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "min_nights": 3, "max_nights": 5 or null, "out_days": [7 booleans, Monday first], \
"back_days": [7 booleans], "out_times": [4 booleans: morning, afternoon, evening, night], "back_times": [4 booleans], "one_way": false}, "target_eur": number or null, "filters": {"direct": false, "max_hours": null or whole hours}, \
"say": "one short sentence on what you changed"}
Rules: keep everything they did not ask to change. Cities, not airports ("also from Sharjah" adds Sharjah to also). A flexible request ("any weekend in March", "sometime in \
January for a week") is dynamic dates: "for a week" is min_nights 6 and max_nights 8, "a long weekend" leaves Thursday or Friday \
and comes back Sunday or Monday, "after work" leaves in the evening. "Let the AI decide" or "find the cheapest" sets target_eur to null. "Non-stop" or "direct" sets filters.direct; "no flights longer than 8 hours" sets filters.max_hours. A price they give is for the whole \
group unless they say per person (then multiply by the passengers). Dates are in the future: today is {today}."""


def edit_draft(draft, text, call=None, today=None):
    """The draft changed as the person asked, and a sentence saying what changed. Raises ai_content.AiError when the AI cannot be had."""
    today = today or date.today()
    text = re.sub(r"\s+", " ", str(text or "")).strip()[:600]
    if not text:
        raise ValueError("Type what to change.")
    draft = draft if isinstance(draft, dict) else {}
    messages = [{"role": "user", "content": f"The watch: {json.dumps(draft)[:3000]}\nThey typed: {text}"}]
    system = DRAFT_SYSTEM.replace("{today}", today.isoformat())
    call = call or (lambda m: ai_content.anthropic_call(m, timeout=25, system=system, max_tokens=1500,
                                                        model_name=ai_content.chat_model(), effort="low"))
    data = ai_content.extract_json(call(messages) or "")
    if not isinstance(data, dict):
        return {"draft": draft, "say": "I did not catch that. Try different words."}
    say = re.sub(r"\s+", " ", str(data.pop("say", "") or "")).strip()[:200] or "Changed."
    out = dict(draft)
    if isinstance(data.get("passengers"), list):
        out["passengers"] = [{"name": str((p or {}).get("name") or "")[:40], "from": str((p or {}).get("from") or "")[:80],
                              **({"also": [str(x)[:80] for x in p["also"][:MAX_ALSO]]} if isinstance((p or {}).get("also"), list) and p["also"] else {})}
                             for p in data["passengers"][:MAX_PASSENGERS] if isinstance(p, dict)]
    if isinstance(data.get("destination"), str):
        out["destination"] = data["destination"][:80]
    if isinstance(data.get("dates"), dict):
        out["dates"] = data["dates"]
    if isinstance(data.get("filters"), dict):
        out["filters"] = clean_filters(data["filters"])
    if "target_eur" in data:
        out["target_eur"] = data["target_eur"] if isinstance(data["target_eur"], (int, float)) and not isinstance(data["target_eur"], bool) else None
    return {"draft": out, "say": say}


def main():
    from .db import connect, create_schema
    conn = connect()
    create_schema(conn)
    offers_for, source = default_offers(conn)
    print(f"Checking flight watches ({source})")
    print(check_all(conn, offers_for, source))


if __name__ == "__main__":
    main()
