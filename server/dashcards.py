"""Dashboard cards made on request. CATALOGUE is the stored list of every kind of card the dashboard can draw, with the settings each
takes. A sentence typed into the dashboard's AI bar ("create a card with the cheapest 3 day weekend trip from the UAE to Madrid in the
next 6 months", "put a destination a day for the next big holiday, with pictures") becomes one card: {kind, title, params}. The model
picks from the catalogue when it is set up; a small reader of the usual words does it otherwise. The page draws the card
(dashboard.js); cards that need fresh data ask for it here (cheapest_dates)."""

import json
import re
from datetime import date, timedelta

from . import ai_content, airports, gflights, live, optimizer

# Every kind of card. params: name -> what it is. The page knows how to draw each kind; nothing outside this list is ever made.
CATALOGUE = [
    {"kind": "board", "title": "Cheapest flights next weekend", "params": {},
     "about": "The five cheapest flights from home for the coming weekend, on split-flap price tiles."},
    {"kind": "photo", "title": "A cheap place a day", "params": {},
     "about": "One of the cheapest places from home, a different one each day, with a big photo and its price."},
    {"kind": "holiday", "title": "Next holiday", "params": {},
     "about": "A countdown to the next public holiday at home, with the cheapest places to go."},
    {"kind": "routes", "title": "Short trips", "params": {"max_km": "furthest distance in km, 1000-8000 (default 4000)"},
     "about": "The nearest places from home with their distance drawn as a bar and their price."},
    {"kind": "cheapest_dates", "title": "Cheapest dates to a city",
     "params": {"to": "the destination city (English name)", "from": "the city flown from, or null for home",
                "nights": "nights away, 1-21 (a 3 day trip is 2 nights)", "weekend": "true when the trip must include a Saturday and Sunday",
                "months": "how many months ahead to look, 1-11"},
     "about": "The cheapest pairs of dates and their prices for one route over the coming months, from live searches when available."},
    {"kind": "holiday_daily", "title": "A destination a day for the next holiday",
     "params": {"nights": "nights away, 1-14 (default 3)", "holiday": "which holiday, or null for the next big one"},
     "about": "Counts down to the next big holiday and shows one destination each day, with a photo and the price for those dates, and the days still to come."},
    {"kind": "watch", "title": "Price of one flight", "params": {"to": "the destination city", "from": "the city flown from, or null for home"},
     "about": "The current fare to one city, checked again while the dashboard is open."},
    {"kind": "region", "title": "Cheapest in a region or country",
     "params": {"area": "a region (Europe, Asia, Middle East, Africa, North America, South America, Oceania) or a country"},
     "about": "The cheapest places to fly to in one region or country."},
    {"kind": "best_month", "title": "Best countries for a month",
     "params": {"month": "1-12, or null for next month", "theme": "beach, ski, culture, nature, cheap, food or party, or null"},
     "about": "The countries usually at their best in a month (or for a kind of trip), nearest to home first."},
]
KINDS = {c["kind"]: c for c in CATALOGUE}

SYSTEM = """You turn a request typed into the AI bar of a travel dashboard into one card from this catalogue, or decide it is not a
request for a card. Catalogue (kind: what it shows; params):
{catalogue}
Reply with one JSON object and nothing else:
{{"card": {{"kind": "...", "title": "...", "params": {{...}}}}, "say": "..."}}
- Pick the kind that answers the request best and fill its params from the request. Cities are English city names; for a country
  given as where someone flies from, use null when it is the home country (home is given) and otherwise its main city.
- "title": a short title for the card, in the person's words (at most 60 characters).
- "say": one short sentence saying what the card shows.
- When the request is a question that is not asking for a card, reply {{"card": null, "say": ""}}.
"""

REGIONS = ("europe", "asia", "middle east", "africa", "north america", "south america", "oceania", "caribbean")
NUMBERS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
           "eleven": 11, "twelve": 12, "a": 1, "an": 1}
MONTHS = ("january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december")
CARD_WORDS = re.compile(r"\b(card|cards|add|create|make|put|pin|show me|give me|widget|track|watch|keep an eye|dashboard|tile)\b")
NUM = r"(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a|an)"


def _num(word):
    return int(word) if str(word).isdigit() else NUMBERS.get(str(word).lower())


def _place_names(conn):
    """[(lower name, name)] of the places and countries, longest first, so 'Abu Dhabi' wins over 'Abu'."""
    names = [(r["name"].lower(), r["name"]) for r in conn.execute(f"SELECT name FROM places WHERE {airports.POOL}")
             if not re.search(r"\(", r["name"])]
    names += [(r["name"].lower(), r["name"]) for r in conn.execute("SELECT name FROM countries")]
    names += [("uae", "United Arab Emirates"), ("uk", "United Kingdom"), ("usa", "United States")]
    return sorted(set(names), key=lambda n: -len(n[0]))


def _found(conn, text):
    """The places named in a text, in the order they appear: [name]."""
    low = f" {text.lower()} "
    hits = []
    taken = []
    for key, name in _place_names(conn):
        for m in re.finditer(rf"(?<![a-z]){re.escape(key)}(?![a-z])", low):
            span = (m.start(), m.end())
            if any(a < span[1] and span[0] < b for a, b in taken):
                continue
            taken.append(span)
            hits.append((span[0], name))
    return [n for _, n in sorted(hits)]


def _is_country(conn, name):
    return bool(conn.execute("SELECT 1 FROM countries WHERE lower(name) = lower(?)", (name,)).fetchone())


def city_for(conn, name, home=None):
    """A city for a name that may be a country: home when home is in that country, else the country's best-connected city."""
    if not name:
        return None
    row = conn.execute("SELECT code, name FROM countries WHERE lower(name) = lower(?)", (name,)).fetchone()
    if not row:
        try:
            return optimizer._place(conn, name)["name"]
        except ValueError:
            return None
    if home:
        try:
            if optimizer._place(conn, home)["country_code"] == row["code"]:
                return None                       # home itself
        except ValueError:
            pass
    reach = airports.reach_by_iata()
    rows = conn.execute(f"SELECT name, iata, is_destination FROM places WHERE country_code = ? AND {airports.POOL}", (row["code"],)).fetchall()
    if not rows:
        return None
    return max(rows, key=lambda r: (reach.get(r["iata"] or "", 0), r["is_destination"]))["name"]


def read(conn, text, home=None, today=None):
    """The card without the model: {card, say}; card is None when the text does not ask for one."""
    today = today or date.today()
    t = " ".join(text.lower().split())
    if not CARD_WORDS.search(t):
        return {"card": None, "say": ""}
    places = _found(conn, text)
    route = re.search(r"\bfrom (.+?) to (.+?)(?= within| in the| in | for | over |,|\.|$)", t)
    origin, dest = None, None
    if route:
        a, b = _found(conn, route.group(1)), _found(conn, route.group(2))
        origin, dest = (a[0] if a else None), (b[0] if b else None)
    elif places:
        to = re.search(r"\bto (.+?)(?= within| in the| in | for | over |,|\.|$)", t)
        dest = (_found(conn, to.group(1)) or [None])[0] if to else None
        dest = dest or places[-1]
    nights = None
    m = re.search(r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[ -]days?\b", t)   # not "a day"
    if m and _num(m.group(1)):
        nights = max(1, _num(m.group(1)) - 1)
    m = re.search(rf"\b{NUM}[ -]nights?\b", t)
    if m and _num(m.group(1)):
        nights = _num(m.group(1))
    months = None
    m = re.search(rf"\b(?:next|coming|within the next|in the next) {NUM} months?\b", t)
    if m and _num(m.group(1)):
        months = min(11, _num(m.group(1)))
    weekend = "weekend" in t

    def card(kind, title, **params):
        return {"card": {"kind": kind, "title": title[:60], "params": params}, "say": f"Added a card: {title}."}

    if "holiday" in t and re.search(r"\b(a day|each day|every day|per day|daily|one a day)\b", t):
        return card("holiday_daily", "A destination a day for the next holiday", nights=nights or 3, holiday=None)
    if dest and ("cheapest" in t or "dates" in t or "cheap" in t) and (nights or weekend or months or "dates" in t or "trip" in t):
        dest_city = city_for(conn, dest) or dest
        from_city = city_for(conn, origin, home) if origin else None
        n = nights or (2 if weekend else 3)
        title = f"Cheapest {n + 1}-day {'weekend ' if weekend else ''}trip to {dest_city}"
        return card("cheapest_dates", title, to=dest_city, **{"from": from_city}, nights=n, weekend=weekend, months=months or 3)
    if dest and re.search(r"\b(watch|track|price of|keep an eye|fare)\b", t):
        dest_city = city_for(conn, dest) or dest
        return card("watch", f"Flights to {dest_city}", to=dest_city, **{"from": city_for(conn, origin, home) if origin else None})
    region = next((r for r in REGIONS if r in t), None)
    if region or (dest and _is_country(conn, dest) and "cheap" in t):
        area = region.title() if region else dest
        return card("region", f"Cheapest in {area}", area=area)
    month = next((i + 1 for i, name in enumerate(MONTHS) if re.search(rf"\b{name}\b", t)), None)
    if re.search(r"\bbest (countries|places|destinations)\b", t) or month:
        theme = next((k for k in ("beach", "ski", "culture", "nature", "cheap", "food", "party") if k in t), None)
        when = month or (today.month % 12 + 1)
        return card("best_month", f"Best for {MONTHS[when - 1].title()}" + (f" · {theme}" if theme else ""), month=when, theme=theme)
    if "holiday" in t:
        return card("holiday", "Next holiday")
    if weekend:
        return card("board", "Cheapest flights next weekend")
    if re.search(r"\b(short|nearby|close|near)\b", t):
        return card("routes", "Short trips", max_km=4000)
    if dest:
        dest_city = city_for(conn, dest) or dest
        return card("watch", f"Flights to {dest_city}", to=dest_city, **{"from": None})
    return {"card": None, "say": ""}


def clean(conn, raw, home=None):
    """A card the page can draw, from what the model said, or None: a known kind, its params only, cities that Detour knows."""
    if not isinstance(raw, dict) or raw.get("kind") not in KINDS:
        return None
    kind = raw["kind"]
    given = raw.get("params") if isinstance(raw.get("params"), dict) else {}
    params = {}
    for key in KINDS[kind]["params"]:
        value = given.get(key)
        if key in ("to", "from"):
            value = city_for(conn, str(value), home) if isinstance(value, str) and value.strip() else None
            if key == "to" and not value:
                return None
        elif key in ("nights", "months", "max_km", "month"):
            low, high, default = {"nights": (1, 21, 3), "months": (1, 11, 3), "max_km": (1000, 8000, 4000), "month": (1, 12, None)}[key]
            value = int(value) if isinstance(value, (int, float)) and low <= value <= high else default
        elif key == "weekend":
            value = bool(value)
        else:
            value = str(value)[:40] if isinstance(value, str) and value.strip() else None
        params[key] = value
    if kind == "region" and not params.get("area"):
        return None
    title = str(raw.get("title") or KINDS[kind]["title"]).strip()[:60]
    return {"kind": kind, "title": title, "params": params}


def make(conn, text, home=None, today=None, call=None, use_ai=True):
    """{card, say, by_ai}: the model first when allowed, the reader when it is not, fails or makes nothing usable."""
    today = today or date.today()
    if use_ai:
        try:
            catalogue = "\n".join(f"- {c['kind']}: {c['about']} params: {json.dumps(c['params'])}" for c in CATALOGUE)
            lines = [f"Today is {today.isoformat()}.", f"Home: {home or 'not given'}.", f"Request: {text}"]
            answer = (call or ai_content.anthropic_call)([{"role": "user", "content": "\n".join(lines)}], timeout=25,
                                                         system=SYSTEM.format(catalogue=catalogue), max_tokens=500)
            data = ai_content.extract_json(answer)
            if data.get("card") is None:
                return {"card": None, "say": "", "by_ai": True}
            card = clean(conn, data.get("card"), home)
            if card:
                return {"card": card, "say": str(data.get("say") or "").strip()[:300] or f"Added a card: {card['title']}.", "by_ai": True}
        except (ai_content.AiError, ai_content.NotConfigured, ValueError, TypeError, AttributeError, KeyError):
            pass
    got = read(conn, text, home, today)
    if got["card"]:
        got["card"] = clean(conn, got["card"], home) or None
    return {**got, "by_ai": False}


# ---------------------------------------------------------------- data for the cheapest_dates card

DATE_SEARCHES = 6     # live searches per card load (each is cached by live.py for a while)


def date_pairs(start, end, nights, weekend):
    pairs = []
    day = start
    while day + timedelta(days=nights) <= end:
        back = day + timedelta(days=nights)
        days = {(day + timedelta(days=k)).weekday() for k in range(nights + 1)}
        if not weekend or {5, 6} <= days:
            pairs.append((day, back))
        day += timedelta(days=1)
    return pairs


def spread(items, count):
    if len(items) <= count:
        return items
    return [items[round(k * (len(items) - 1) / (count - 1 or 1))] for k in range(count)]


def cheapest_dates(conn, origin, destination, nights, weekend, months, today=None, search=None, use_live=True):
    """The cheapest dates on one route over the coming months: {origin, destination, live, items: [{depart, return, price,
    carrier, stops, google_url}], note}. Live searches over a spread of date pairs when live prices are set up; otherwise the
    usual fare for the route with weekends to choose from, marked as an estimate."""
    today = today or date.today()
    o = optimizer._place(conn, origin)
    d = optimizer._place(conn, destination)
    if o["id"] == d["id"]:
        raise ValueError("That is where you are.")
    start = today + timedelta(days=3)
    end = min(today + timedelta(days=30 * months), today + timedelta(days=330))
    pairs = date_pairs(start, end, nights, weekend)
    if not pairs:
        raise ValueError("No dates fit: make the window longer or the stay shorter.")
    out = {"origin": o["name"], "destination": d["name"], "nights": nights, "weekend": weekend, "months": months, "live": False, "items": []}
    if use_live:
        from .planner import live_many
        picked = spread(pairs, DATE_SEARCHES)
        answers = live_many(conn, [(airports.place_airports(conn, o), airports.place_airports(conn, d), a, b) for a, b in picked], search)
        for (leave, back), found in zip(picked, answers):
            if isinstance(found, live.LiveError) or not found:
                continue
            options = found.get("options") or []
            if not options:
                continue
            best = min(options, key=lambda x: x["price"])
            out["items"].append({"depart": leave.isoformat(), "return": back.isoformat(), "price": round(best["price"]),
                                 "carrier": best.get("carrier"), "stops": best.get("stops"),
                                 "google_url": gflights.option_url(best, leave, back, 1) or found.get("google_url")})
        if out["items"]:
            out["live"] = True
            out["items"].sort(key=lambda i: i["price"])
            out["items"] = out["items"][:5]
            return out
    # No live prices: the usual round-trip fare for the route, with the first few date pairs to choose from
    fares = optimizer.fares_from(conn, o["name"], nights)["fares"]
    fare = fares.get(d["name"])
    price = round(fare["flight"]) if fare else None
    out["items"] = [{"depart": a.isoformat(), "return": b.isoformat(), "price": price, "carrier": None, "stops": None, "google_url": None}
                    for a, b in spread(pairs, 4)]
    out["note"] = "Live prices are not available, so this is the usual round-trip fare for the route. Press a date to check it live."
    return out
