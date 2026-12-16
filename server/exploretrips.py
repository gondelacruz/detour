"""Explore in the v2 app: sample trips to browse, and trips for whatever is typed in its one search bar ("Thailand", "a warm place in
March 5 hours away", "cheap mountain destination", "somewhere to meet Ana in July").

A trip is a route with nights per stop and a short outline of what to do:

  {"id", "title", "country", "code", "themes": [...], "best": [months], "summary",
   "stops": [{"name", "nights", "lat", "lon"}], "plan": [{"days", "place", "text"}],
   "days", "day_each", "total_each"}     # day_each: a day's stay, food and transport for one person, in euros; total without flights

The browsing page shows the hand-written trips of seed/explore_trips.json. A search is answered by the model when it is set up and
today's budget allows: either trips, or one short question when it cannot answer without one ({"ask": {"question", "choices"}}).
Without the model (or when it fails) the hand-written trips are matched to the words typed: a country or city named, a kind of trip,
a month, how far, and whose home cities to meet between. Countries that governments advise against travelling to are never shown."""

import json
import re
from datetime import date
from pathlib import Path

from . import ai_content, costs, exploreask

SEED = json.loads((Path(__file__).parent / "seed" / "explore_trips.json").read_text(encoding="utf-8"))["trips"]
THEMES = ("beach", "city", "nature", "ski", "food", "culture", "cheap", "roadtrip")
THEME_WORDS = {
    "beach": ("beach", "sea", "island", "swim", "coast", "tropical", "snorkel", "dive", "warm", "sun"),
    "city": ("city", "cities", "weekend", "urban", "capital"),
    "nature": ("nature", "hike", "hiking", "trek", "mountain", "outdoor", "lake", "fjord", "national park", "wildlife"),
    "ski": ("ski", "snow", "snowboard"),
    "food": ("food", "eat", "cuisine", "wine", "foodie"),
    "culture": ("culture", "history", "museum", "art", "temple", "ruins", "ancient"),
    "cheap": ("cheap", "budget", "affordable", "student", "low cost"),
    "roadtrip": ("road trip", "roadtrip", "drive", "driving", "car"),
}
MAX_MESSAGES = 10
MAX_ASKS = 2

SYSTEM = """You suggest trips in the Explore page of a trip planner for students. The person typed something in the search bar: a place
("Thailand", "Lisbon"), or a wish ("a warm place in March 5 hours away", "cheap mountain destination", "somewhere to meet Ana in July").
You are told where they fly from and where the friends they named live.
Reply with ONE JSON object and nothing else, in one of two shapes:
{"ask": {"question": "...", "choices": ["...", "..."]}}
{"say": "...", "trips": [{"title": "...", "country": "...", "themes": ["..."], "best": [1, 2], "summary": "...",
  "picture": "...", "stops": [{"name": "...", "nights": 3}], "plan": [{"days": "1–3", "place": "...", "text": "..."}]}]}

- Ask only when you truly cannot suggest anything without the answer (for example where a friend lives, when you are not told),
  at most 2 questions in all, with 2 to 6 short choices. Otherwise give trips.
- 4 to 6 trips, different from each other: for one country, different routes (the classic, a beach one, a city one, an off the beaten
  track one); for a wish, different places. Real, doable routes of 3 to 14 nights in total, 1 to 5 stops, with realistic travel.
- "country": the country, in English. "stops": real towns or cities, in English, in travel order. "nights": a whole number.
- "plan": 2 to 5 lines covering every day in order; "days" like "1–3" or "4"; "text": one sentence of concrete things to do
  (named sights, food, day trips).
- "themes": from beach, city, nature, ski, food, culture, cheap, roadtrip. "best": the months it is usually at its best, 1-12.
- "title": a short name (at most 6 words). "summary": one sentence on why it is good.
- "picture": the exact English Wikipedia article title of the trip's most striking sight or landscape (for its photo).
- Respect the distance, month and budget asked for. Never suggest places that governments advise against travelling to.
- "say": one short sentence introducing them. No prices as numbers."""


def _plain(value, limit):
    return " ".join(str(value or "").split())[:limit]


def km(a, b):
    return exploreask.km(a, b)


def _point(conn, name, code=None):
    """(lat, lon) of a town by name, in its country when the country is known."""
    base = name.split(" or ")[0].strip()
    q = "SELECT lat, lon FROM places WHERE lower(name) = lower(?) AND lat IS NOT NULL"
    args = [base]
    if code:
        q += " AND country_code = ?"
        args.append(code)
    row = conn.execute(q + " ORDER BY is_destination DESC LIMIT 1", args).fetchone()
    return (row["lat"], row["lon"]) if row else None


def _code(conn, country):
    row = conn.execute("SELECT code FROM countries WHERE lower(name) = lower(?)", (country,)).fetchone()
    return row["code"] if row else None


def enrich(conn, trip):
    """A trip with its country code, each stop's place on the map, its length and what a day costs."""
    code = _code(conn, trip["country"])
    stops = []
    for s in trip["stops"]:
        p = s.get("at") or _point(conn, s["name"], code) or _point(conn, s["name"])
        stops.append({"name": s["name"], "nights": s["nights"], "lat": p[0] if p else None, "lon": p[1] if p else None})
    days = sum(s["nights"] for s in stops) or 1
    c = costs.daily_costs(code) if code else None
    day = (c["stay"] + c["food"] + c["transport"]) if c else None
    return {**trip, "code": code, "stops": stops, "days": days, "day_each": day, "total_each": day * days if day else None}


_catalogue = {}


def catalogue(conn):
    """The hand-written trips, ready to show (worked out once per process)."""
    if "trips" not in _catalogue:
        rows = exploreask._country_rows(conn)
        out = []
        for t in SEED:
            if not exploreask.clean_countries(conn, [t["country"]], rows):
                continue
            out.append(enrich(conn, t))
        _catalogue["trips"] = out
    return _catalogue["trips"]


def clean_request(raw):
    messages = []
    for m in (raw.get("messages") or [])[-MAX_MESSAGES:]:
        role, text = m.get("role"), _plain(m.get("text"), 400)
        if role not in ("assistant", "user"):
            raise ValueError("A message must be from the assistant or the user.")
        if text:
            messages.append({"role": role, "text": text})
    text = _plain(raw.get("text"), 400)
    if not text and not messages:
        raise ValueError("Type something to look for.")
    friends = []
    for f in (raw.get("friends") or [])[:20]:
        name, home = _plain((f or {}).get("name"), 40), _plain((f or {}).get("from"), 80)
        if name:
            friends.append({"name": name, "from": home})
    origins = [_plain(o, 80) for o in (raw.get("origins") or [])[:6] if _plain(o, 80)]
    return {"text": text, "messages": messages, "friends": friends, "origins": origins}


def _named_friends(req):
    said = " ".join([req["text"]] + [m["text"] for m in req["messages"] if m["role"] == "user"]).lower()
    return [f for f in req["friends"] if re.search(rf"\b{re.escape(f['name'].split()[0].lower())}\b", said)]


def _hours(text):
    m = re.search(r"(\d+(?:[.,]\d)?)\s*(?:h\b|hrs?\b|hours?\b)", text)
    return float(m.group(1).replace(",", ".")) if m else None


def scripted(conn, req, today):
    """Without the model: the hand-written trips that fit the words, best first."""
    said = " ".join([req["text"]] + [m["text"] for m in req["messages"] if m["role"] == "user"])
    low = f" {said.lower()} "
    trips = catalogue(conn)
    rows = exploreask._country_rows(conn)
    countries = {n for n in rows if re.search(rf"\b{re.escape(n)}\b", low)}
    countries |= {v for k, v in exploreask.ALIASES.items() if re.search(rf"\b{re.escape(k)}\b", low)}
    towns = {s["name"].lower() for t in trips for s in t["stops"] if re.search(rf"\b{re.escape(s['name'].lower())}\b", low)}
    themes = {k for k, words in THEME_WORDS.items() if any(w in low for w in words)}
    month = exploreask.month_in(said, today)
    hours = _hours(low)
    friends = _named_friends(req)
    homes, _ = exploreask._origins(conn, req["origins"] + [f["from"] for f in friends if f["from"]])

    picked = trips
    if countries or towns:
        picked = [t for t in trips if t["country"].lower() in countries or any(s["name"].lower() in towns for s in t["stops"])]
        if not picked:
            made = [_made_for(conn, c) for c in countries] + [_made_for_town(conn, n) for n in towns]
            picked = [t for t in made if t]

    def where(t):     # its first stop on the map, or else its country's best-known city
        return next(((s["lat"], s["lon"]) for s in t["stops"] if s["lat"] is not None), None) or (rows.get(t["country"].lower()) or (0, 0, None))[2]

    def score(t):
        s = 0.0
        s += 3 * len(themes & set(t["themes"]))
        if month:
            s += 2.5 if month in t["best"] else -2
        if homes and where(t):
            far = [km(h, where(t)) for h in homes]
            if hours:
                limit = max(400, (hours - 0.5) * 750)
                s += -6 if max(far) > limit * 1.15 else 1
            if len(homes) > 1:
                s -= (max(far) - min(far)) / 600 + max(far) / 2500     # fair to everyone, and not too far for anyone
            else:
                s -= max(far) / 4000
        return s

    picked = sorted(picked, key=score, reverse=True)
    if themes and not (countries or towns):
        picked = [t for t in picked if themes & set(t["themes"])] or picked
    picked = picked[:8]
    say = "" if picked else "Nothing fits that yet. Try a country, a city or a kind of trip."
    if friends and len(homes) > 1:
        say = f"Trips that are fair for everyone, from {', '.join(req['origins'] + [f['from'] for f in friends if f['from']])}."
    return {"say": say, "trips": picked, "by_ai": False}


def _made_for_town(conn, name):
    row = conn.execute("SELECT p.name, p.highlights, c.name AS country FROM places p JOIN countries c ON c.code = p.country_code "
                       "WHERE lower(p.name) = lower(?) LIMIT 1", (name,)).fetchone()
    return _city_trip(conn, row["name"], row["country"], _list(row["highlights"])) if row else None


def _made_for(conn, country_key):
    """A trip for a country Detour has no hand-written trip for: its best-known city, and what to do there."""
    rows = exploreask._country_rows(conn)
    hit = rows.get(country_key)
    if not hit or not exploreask.clean_countries(conn, [hit[0]], rows):
        return None
    row = conn.execute("SELECT name, highlights FROM places WHERE country_code = ? AND lat IS NOT NULL "
                       "ORDER BY is_destination DESC, (iata IS NULL), name LIMIT 1", (hit[1],)).fetchone()
    return _city_trip(conn, row["name"], hit[0], _list(row["highlights"])) if row else None


def _list(raw):
    try:
        got = json.loads(raw) if isinstance(raw, str) else raw
        return [str(x) for x in got] if isinstance(got, list) else []
    except ValueError:
        return []


def _city_trip(conn, city, country, highlights):
    plan = [{"days": "1", "place": city, "text": "Arrive, walk the centre and find somewhere good for dinner."}]
    if highlights:
        plan.append({"days": "2–3", "place": city, "text": ", ".join(highlights[:3]) + "."})
    else:
        plan.append({"days": "2–3", "place": city, "text": "The main sights, a market and a day trip nearby."})
    plan.append({"days": "4", "place": city, "text": "A slow morning, last visits and home."})
    trip = {"id": f"made-{re.sub(r'[^a-z0-9]+', '-', city.lower())}", "title": f"{city} in four days", "country": country,
            "themes": ["city"], "best": [], "summary": f"A first look at {city}.", "picture": city, "stops": [{"name": city, "nights": 4}], "plan": plan}
    return enrich(conn, trip)


def clean_trips(conn, trips):
    """The model's trips, checked: known, safe countries; sensible stops and nights; at most 6."""
    rows = exploreask._country_rows(conn)
    out, seen = [], set()
    for i, t in enumerate(trips if isinstance(trips, list) else []):
        if not isinstance(t, dict):
            continue
        country = exploreask.clean_countries(conn, [t.get("country")], rows)
        if not country:
            continue
        stops = []
        for s in (t.get("stops") or [])[:6]:
            if not isinstance(s, dict):
                continue
            name = _plain(s.get("name"), 60)
            nights = s.get("nights")
            if name and isinstance(nights, int) and 0 < nights <= 21:
                stops.append({"name": name, "nights": nights})
        title = _plain(t.get("title"), 60)
        if not stops or not title or title.lower() in seen:
            continue
        seen.add(title.lower())
        plan = []
        for p in (t.get("plan") or [])[:6]:
            if isinstance(p, dict) and _plain(p.get("text"), 240):
                plan.append({"days": _plain(p.get("days"), 10), "place": _plain(p.get("place"), 60), "text": _plain(p.get("text"), 240)})
        best = sorted({m for m in (t.get("best") or []) if isinstance(m, int) and 1 <= m <= 12})
        themes = [x for x in (t.get("themes") or []) if x in THEMES][:4]
        trip = {"id": f"ai-{i}-{re.sub(r'[^a-z0-9]+', '-', title.lower())[:40]}", "title": title, "country": country[0],
                "themes": themes, "best": best, "summary": _plain(t.get("summary"), 240), "stops": stops, "plan": plan,
                "picture": _plain(t.get("picture"), 80) or stops[0]["name"]}
        out.append(enrich(conn, trip))
        if len(out) >= 6:
            break
    return out


def with_model(conn, req, today, call=None):
    friends = _named_friends(req)
    lines = [f"Today is {today.isoformat()}.",
             f"They fly from: {', '.join(req['origins']) if req['origins'] else 'not given'}.",
             "Friends they named: " + ("; ".join(f"{f['name']} lives in {f['from'] or 'an unknown place'}" for f in friends) or "none") + ".",
             f"Questions asked so far: {sum(1 for m in req['messages'] if m['role'] == 'assistant')} of at most {MAX_ASKS}.",
             f"They typed: {req['text']}"]
    if req["messages"]:
        lines += ["", "Then:"] + [f"{'You' if m['role'] == 'assistant' else 'They'}: {m['text']}" for m in req["messages"]]
    answer = (call or ai_content.anthropic_call)([{"role": "user", "content": "\n".join(lines)}], timeout=45,
                                                 system=SYSTEM, max_tokens=3000, model_name=ai_content.chat_model())
    data = ai_content.extract_json(answer)
    ask = data.get("ask")
    asked = sum(1 for m in req["messages"] if m["role"] == "assistant")
    if isinstance(ask, dict) and asked < MAX_ASKS:
        question = _plain(ask.get("question"), 200)
        choices = [_plain(c, 40) for c in (ask.get("choices") or []) if isinstance(c, str) and _plain(c, 40)][:6]
        if question:
            return {"ask": {"question": question, "choices": choices}, "by_ai": True}
    trips = clean_trips(conn, data.get("trips"))
    if trips:
        return {"say": _plain(data.get("say"), 240), "trips": trips, "by_ai": True}
    return None


def reply(conn, raw, today=None, call=None, use_ai=True):
    req = clean_request(raw)
    today = today or date.today()
    if use_ai:
        try:
            got = with_model(conn, req, today, call)
            if got:
                return got
        except (ai_content.AiError, ai_content.NotConfigured, ValueError, TypeError, AttributeError, json.JSONDecodeError):
            pass
    return scripted(conn, req, today)
