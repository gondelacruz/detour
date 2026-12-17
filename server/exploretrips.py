"""Explore in the v2 app: trips to browse, and trips for whatever is typed in its one search bar ("Thailand", "safari in Africa",
"a warm place in March 5 hours away", "somewhere to meet Ana in July").

A trip is a route with nights per stop and what you'd do each day:

  {"id", "title", "country", "code", "themes": [...], "best": [months], "summary", "picture",
   "stops": [{"name", "nights", "lat", "lon"}], "plan": [{"days", "place", "text"}],
   "days", "day_each", "total_each"}     # day_each: a day's stay, food and transport for one person, in euros; total without flights

The shelves Explore opens on are the hand-written trips of seed/explore_trips.json, so they show at once. A search they answer
well (a country or town they cover, a kind of trip, a month) is answered from them too; anything else goes to the model, which answers
with outlines (plan: [], written when a trip is opened, plan_for) or one short question ({"ask": {"question", "choices"}}). Without
the model the reason is raised as NoTrips. Countries that governments advise against travelling to are never shown."""

import json
import logging
import re
from datetime import date
from pathlib import Path

from . import ai_content, costs, exploreask

THEMES = ("beach", "city", "nature", "ski", "food", "culture", "cheap", "roadtrip", "safari", "wildlife")
MAX_MESSAGES = 10
MAX_ASKS = 2


log = logging.getLogger("detour")


class NoTrips(Exception):
    """Why no trips could be found just now (a sentence to show)."""


SYSTEM = """You suggest trips in the Explore page of a trip planner for students. The person typed something in the search bar
("Thailand", "safari in Africa", "a warm place in March 5 hours away", "cheap mountain destination", "somewhere to meet Ana in July"),
or tapped a country or city on the map. You are told where they fly from and where the friends they named live.
Reply with ONE JSON object and nothing else, in one of two shapes:
{"ask": {"question": "...", "choices": ["...", "..."]}}
{"say": "...", "trips": [{"title": "...", "country": "...", "themes": ["..."], "best": [1, 2], "summary": "...", "picture": "...",
  "stops": [{"name": "...", "nights": 3, "lat": 13.75, "lon": 100.5}]}]}

- Ask only when you truly cannot suggest anything without the answer (for example where a friend lives, when you are not told),
  at most 2 questions in all, with 2 to 6 short choices. Otherwise give trips.
- 6 trips that answer exactly what was asked (a safari means safari countries; a country means trips in that country), different from
  each other: for one country, different routes (the classic, a beach one, a city one, an off the beaten track one); for a wish,
  different places. Real, doable routes of 3 to 14 nights, 1 to 5 stops, in travel order, with realistic travel between them.
- One city, town or island asked for (or itineraries for it): at least 3 and up to 6 trips all to THAT place, each a different way to
  spend the time there: the classic sights, food and markets, slow and local neighbourhoods, nature or beaches, and ones with day
  trips to named places nearby (or a night in one of them as a second stop). Keep the number of days asked for. Their titles and
  summaries say what makes each one different and name the day trips.
- "country": the main country, in English. "stops": real towns, parks or islands, in English, with "nights" a whole number and their
  "lat"/"lon" to 2 decimals.
- "themes": 1 to 3 of beach, city, nature, ski, food, culture, cheap, roadtrip, safari, wildlife. "best": the months it is usually at its best, 1-12.
- "title": a short name (at most 6 words). "summary": one sentence on why it is good.
- "picture": the exact English Wikipedia article title of the trip's most striking sight or landscape (for its photo).
- Respect the distance, month and budget asked for. Never suggest places that governments advise against travelling to.
- "say": one short sentence introducing them. No prices as numbers."""

PLAN_SYSTEM = """You write what to do on a trip, for the Explore page of a trip planner for students. You get the route: its stops in
order with the nights in each. Reply with ONE JSON object and nothing else:
{"plan": [{"days": "1–3", "place": "...", "text": "..."}]}
- 3 to 6 lines that cover every day in order, from day 1 to the last; "days" like "1–3" or "4". Follow the trip's title and summary:
  its style and the day trips it names.
- "place": where you are those days. "text": one or two sentences of concrete things to do: named sights, food to try, day trips,
  how to get to the next stop when you move on. No prices as numbers."""


def _plain(value, limit):
    return " ".join(str(value or "").split())[:limit]


def _point(conn, name, code=None):
    """(lat, lon) of a town Detour knows, by name, in its country when the country is known."""
    q = "SELECT lat, lon FROM places WHERE lower(name) = lower(?) AND lat IS NOT NULL"
    args = [name.strip()]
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
    out = {k: v for k, v in trip.items() if k != "stops"}
    return {**out, "code": code, "stops": stops, "days": days, "day_each": day, "total_each": day * days if day else None}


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
    exclude = [_plain(t, 80) for t in (raw.get("exclude") or [])[:60] if _plain(t, 80)]
    return {"text": text, "messages": messages, "friends": friends, "origins": origins, "exclude": exclude}


def _named_friends(req):
    said = " ".join([req["text"]] + [m["text"] for m in req["messages"] if m["role"] == "user"]).lower()
    return [f for f in req["friends"] if re.search(rf"\b{re.escape(f['name'].split()[0].lower())}\b", said)]


def _stop(s):
    """A stop from the model, or None: a name, whole nights, and its place on the map when it gave a sensible one."""
    if not isinstance(s, dict):
        return None
    name, nights = _plain(s.get("name"), 60), s.get("nights")
    if not name or not isinstance(nights, int) or not 0 < nights <= 21:
        return None
    out = {"name": name, "nights": nights}
    lat, lon = s.get("lat"), s.get("lon")
    if isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and -90 <= lat <= 90 and -180 <= lon <= 180 and (lat or lon):
        out["at"] = (round(float(lat), 4), round(float(lon), 4))
    return out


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
        stops = [s for s in (_stop(s) for s in (t.get("stops") or [])[:6]) if s]
        title = _plain(t.get("title"), 60)
        if not stops or not title or title.lower() in seen:
            continue
        seen.add(title.lower())
        best = sorted({m for m in (t.get("best") or []) if isinstance(m, int) and 1 <= m <= 12})
        themes = [x for x in (t.get("themes") or []) if x in THEMES][:3]
        slug = re.sub(r"[^a-z0-9]+", "-", f"{country[0]} {title}".lower()).strip("-")[:60]
        trip = {"id": slug, "title": title, "country": country[0], "themes": themes, "best": best,
                "summary": _plain(t.get("summary"), 240), "picture": _plain(t.get("picture"), 80) or stops[0]["name"],
                "stops": stops, "plan": []}
        out.append(enrich(conn, trip))
        if len(out) >= 6:
            break
    return out


def _call(call, system, content, timeout, max_tokens):
    # Thinking counts toward max_tokens: little of it (these are lists, not puzzles), and room for the whole answer after it
    kwargs = {"timeout": timeout, "system": system, "max_tokens": max_tokens, "model_name": ai_content.chat_model()}
    if call is None:
        kwargs["effort"] = "low"
    answer = (call or ai_content.anthropic_call)([{"role": "user", "content": content}], **kwargs)
    return ai_content.extract_json(answer)


def with_model(conn, req, today, call=None):
    friends = _named_friends(req)
    lines = [f"Today is {today.isoformat()}.",
             f"They fly from: {', '.join(req['origins']) if req['origins'] else 'not given'}.",
             "Friends they named: " + ("; ".join(f"{f['name']} lives in {f['from'] or 'an unknown place'}" for f in friends) or "none") + ".",
             f"Questions asked so far: {sum(1 for m in req['messages'] if m['role'] == 'assistant')} of at most {MAX_ASKS}.",
             f"They typed: {req['text']}"]
    if req.get("exclude"):
        lines.append("They have already seen these trips, so suggest different ones (other places or other kinds of trip), and do not "
                     "ask a question: " + "; ".join(req["exclude"]) + ".")
    if req["messages"]:
        lines += ["", "Then:"] + [f"{'You' if m['role'] == 'assistant' else 'They'}: {m['text']}" for m in req["messages"]]
    data = _call(call, SYSTEM, "\n".join(lines), 60, 7000)
    ask = data.get("ask")
    asked = sum(1 for m in req["messages"] if m["role"] == "assistant")
    if isinstance(ask, dict) and asked < MAX_ASKS and not req.get("exclude"):
        question = _plain(ask.get("question"), 200)
        choices = [_plain(c, 40) for c in (ask.get("choices") or []) if isinstance(c, str) and _plain(c, 40)][:6]
        if question:
            return {"ask": {"question": question, "choices": choices}, "by_ai": True}
    trips = clean_trips(conn, data.get("trips"))
    seen = {x.lower() for x in req.get("exclude") or []}
    trips = [t for t in trips if t["title"].lower() not in seen]
    if trips:
        return {"say": _plain(data.get("say"), 240), "trips": trips, "by_ai": True}
    return None


FAILED = "Couldn't find trips just now. Try again in a moment."


def reply(conn, raw, today=None, call=None, use_ai=True):
    """Trips, or a question back. NoTrips when the model cannot answer."""
    req = clean_request(raw)
    today = today or date.today()
    if not use_ai:
        raise NoTrips("Searching for trips needs Detour's AI, which is not available right now. Try again later.")
    try:
        got = with_model(conn, req, today, call)
    except ai_content.NotConfigured:
        raise NoTrips("Searching for trips needs Detour's AI, which is not set up here.")
    except (ai_content.AiError, ValueError, TypeError, AttributeError, json.JSONDecodeError) as err:
        log.warning("explore trips: %s: %s", type(err).__name__, err)
        raise NoTrips(FAILED)
    if not got:
        raise NoTrips("Nothing came up for that. Try a country, a city or a kind of trip.")
    return got


def plan_for(trip, origin=None, call=None):
    """What you'd do each day on a trip: [{days, place, text}], written by the model. NoTrips when it cannot."""
    stops = [s for s in (trip.get("stops") or []) if isinstance(s, dict) and _plain(s.get("name"), 60)][:6]
    if not stops:
        raise ValueError("A trip needs its stops.")
    route = "; ".join(f"{_plain(s['name'], 60)}: {int(s.get('nights') or 1)} nights" for s in stops)
    content = "\n".join([f"Trip: {_plain(trip.get('title'), 60)} ({_plain(trip.get('country'), 60)}).",
                         f"About: {_plain(trip.get('summary'), 240)}",
                         f"Route, in order: {route}.",
                         f"They fly in from: {_plain(origin, 80) or 'not given'}."])
    try:
        data = _call(call, PLAN_SYSTEM, content, 45, 4000)
    except ai_content.NotConfigured:
        raise NoTrips("Day plans need Detour's AI, which is not set up here.")
    except (ai_content.AiError, ValueError, TypeError, AttributeError, json.JSONDecodeError):
        raise NoTrips("Couldn't write the days just now. Try again in a moment.")
    plan = []
    for p in (data.get("plan") or [])[:8]:
        if isinstance(p, dict) and _plain(p.get("text"), 320):
            plan.append({"days": _plain(p.get("days"), 10), "place": _plain(p.get("place"), 60), "text": _plain(p.get("text"), 320)})
    if not plan:
        raise NoTrips("Couldn't write the days just now. Try again in a moment.")
    return plan


# ---- The hand-written trips: Explore's shelves, and searches they answer well ----

SEED = json.loads((Path(__file__).parent / "seed" / "explore_trips.json").read_text(encoding="utf-8"))["trips"]
THEME_WORDS = {
    "beach": ("beach", "beaches", "sea", "island", "islands", "coast", "tropical", "snorkel", "snorkelling", "diving", "sun"),
    "city": ("city", "cities", "urban", "capital", "city break"),
    "nature": ("nature", "hike", "hiking", "trek", "trekking", "mountain", "mountains", "outdoor", "outdoors", "lake", "lakes",
               "fjord", "fjords", "glacier", "glaciers", "national park", "national parks"),
    "ski": ("ski", "skiing", "snow", "snowboard", "snowboarding"),
    "food": ("food", "foodie", "eat", "eating", "cuisine", "wine"),
    "culture": ("culture", "history", "museum", "museums", "art", "temple", "temples", "ruins", "ancient"),
    "cheap": ("cheap", "budget", "affordable", "student", "low cost", "inexpensive"),
    "roadtrip": ("road trip", "roadtrip", "drive", "driving"),
    "safari": ("safari", "safaris", "game drive"),
    "wildlife": ("wildlife", "animals", "animal"),
}
FILLER = set("""a an the in on at to for of and or with by from my our me i we us some any good great nice best top new few
trip trips travel travelling traveling holiday holidays vacation vacations getaway break idea ideas place places somewhere destination
destinations go going want like looking look find show see where what days day week weeks month around visit""".split())
MONTH_WORDS = {name.lower(): i + 1 for i, name in enumerate(("January", "February", "March", "April", "May", "June", "July", "August",
                                                             "September", "October", "November", "December"))}
MONTH_WORDS.update({k[:3]: v for k, v in list(MONTH_WORDS.items())})

_catalogue = {}


def catalogue(conn):
    """The hand-written trips, ready to show (worked out once per process). Never a country advised against."""
    if "trips" not in _catalogue:
        rows = exploreask._country_rows(conn)
        _catalogue["trips"] = [enrich(conn, {k: v for k, v in t.items()}) for t in SEED
                               if exploreask.clean_countries(conn, [t["country"]], rows)]
    return _catalogue["trips"]


def from_catalogue(conn, raw, today=None, enough=3):
    """The hand-written trips, when the search is one they answer: every word is a country or town they cover, a kind of trip or a
    month, and at least `enough` of them fit (a town too: one trip is not a choice). None otherwise, so the model answers instead (a
    friend, a distance, a budget, a region, anything else)."""
    req = clean_request(raw)
    if req["messages"] or _named_friends(req):
        return None
    text = f" {req['text'].lower()} "
    trips = catalogue(conn)
    left = text
    countries, towns, themes, months = set(), set(), set(), set()
    names = {t["country"].lower() for t in trips} | {k for k, v in exploreask.ALIASES.items() if k != "us" and v.lower() in {t["country"].lower() for t in trips}}
    for name in sorted(names, key=len, reverse=True):
        if re.search(rf"\b{re.escape(name)}\b", left):
            countries.add(exploreask.ALIASES.get(name, name).lower())
            left = re.sub(rf"\b{re.escape(name)}\b", " ", left)
    for name in sorted({s["name"].lower() for t in trips for s in t["stops"]}, key=len, reverse=True):
        if re.search(rf"\b{re.escape(name)}\b", left):
            towns.add(name)
            left = re.sub(rf"\b{re.escape(name)}\b", " ", left)
    for key, words in THEME_WORDS.items():
        for w in sorted(words, key=len, reverse=True):
            if re.search(rf"\b{re.escape(w)}\b", left):
                themes.add(key)
                left = re.sub(rf"\b{re.escape(w)}\b", " ", left)
    for w, m in MONTH_WORDS.items():
        if re.search(rf"\b{w}\b", left):
            months.add(m)
            left = re.sub(rf"\b{w}\b", " ", left)
    rest = [w for w in re.findall(r"[a-z0-9']+", left) if w not in FILLER]
    if rest or not (countries or towns or themes or months):
        return None
    picked = trips
    if countries or towns:
        picked = [t for t in picked if t["country"].lower() in countries or any(s["name"].lower() in towns for s in t["stops"])]
    if themes:
        kinds = lambda t: set(t["themes"]) | ({"wildlife"} if "safari" in t["themes"] else set())     # noqa: E731
        picked = [t for t in picked if themes <= kinds(t)]
    if months:
        picked = [t for t in picked if months & set(t["best"])]
    if req["exclude"]:
        seen = {x.lower() for x in req["exclude"]}
        picked = [t for t in picked if t["title"].lower() not in seen]
        enough = 1
    if not picked or len(picked) < enough:
        return None
    return {"say": "", "trips": picked[:8], "by_ai": False}


MONTH_NAMES = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November",
               "December")
SHELVES = ("best", "beach", "city", "nature", "food", "cheap")


def shelves(conn, today=None, limit=10):
    """Explore's shelves, from the hand-written trips, straight away: {best (at their best next month), beach, city, nature, food,
    cheap}: each a list of trips, those at their best next month first."""
    today = today or date.today()
    month = today.month % 12 + 1
    trips = catalogue(conn)
    good = lambda t: (month not in t["best"], t["id"])     # noqa: E731
    out = {"best": sorted([t for t in trips if month in t["best"]], key=good)[:limit]}
    for key in SHELVES[1:]:
        out[key] = sorted([t for t in trips if key in t["themes"]], key=good)[:limit]
    return {"month": month, "shelves": out}
