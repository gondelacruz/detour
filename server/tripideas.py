"""Finding a destination in the v2 app's Add trip (and on a trip that has none yet): a short conversation, then ideas.

The page sends what it knows (the dates or the months, where each person flies from, how many are going) and the conversation so
far. The answer is either one more question, with short answers to tap, or a few destinations with a sentence on why each fits:

  {"ask": {"question": "...", "choices": ["...", ...]}, "by_ai": bool}
  {"say": "...", "title": "...", "ideas": [{"place", "country", "kind": "city"|"country", "why", "tags": [...], "days": [...]}], "by_ai": bool}

"days" is a short plan for the idea, when the model wrote one: [{"days": "1-2", "place": "Lisbon", "text": "what to do"}]. The page
can also send the places already shown (exclude), to get different ones ("More ideas"); the names of the people going; and the
occasion ("Eid", "a birthday"), which the title is made of: "Eid with Josemaria".

The model leads the conversation when it is set up and today's budget allows. Without it (or when it fails) a scripted version asks
three fixed questions and the hand-written guide of Explore the map (exploreask.py) picks the countries. Every place in an answer is
checked against Detour's own places: a country the app does not know, or one that governments advise against travelling to, is
dropped, and so is a city that is not in the places table."""

import json
from datetime import date

from . import ai_content, exploreask

MAX_MESSAGES = 16
MAX_TEXT = 400
MAX_QUESTIONS = 3        # questions before the ideas, model or script

# The scripted questions, used without the model. Each answer is plain text the guide can read ("beach", "ski", "cheap", ...).
SCRIPT = [
    ("What do you want this trip to feel like?",
     ["Sun and beaches", "Snow and mountains", "Big city energy", "Food above all", "Culture and history", "Nature and hiking",
      "Party and nightlife", "Slow and relaxing", "Somewhere unusual"]),
    ("How far would you go?", ["A short flight", "Anywhere in Europe", "Long-haul is fine", "Train or bus only"]),
    ("What's the budget like?", ["As cheap as possible", "Comfortable", "Treat ourselves"]),
]

SYSTEM = """You help a group of students decide where to travel, inside the "Add trip" screen of a trip planner.
You get what is already known (dates or months, where each person flies from, how many are going) and the conversation so far.
Reply with ONE JSON object and nothing else, in one of two shapes:
{"ask": {"question": "...", "choices": ["...", "..."]}}
{"say": "...", "title": "...", "ideas": [{"place": "...", "country": "...", "kind": "city", "why": "...", "tags": ["...", "..."],
  "days": [{"days": "1-2", "place": "...", "text": "..."}]}]}

Asking:
- Ask at most 3 questions in the whole conversation, one at a time, each the one that changes the answer most: the feeling
  they are after, how far they would go, the budget, what they want to avoid, the pace. Build on what they already said; never ask
  about dates or who is going (you are told) and never repeat a question.
- 4 to 8 "choices": short (at most 4 words), concrete and varied, the way a well-travelled friend would offer them.
- When they have said enough, or ask for ideas, stop asking and give ideas.

Ideas:
- 5 or 6 ideas, best first, mixing famous and less obvious places. Fit the season of their dates, the distance and the cost of
  getting there from their home cities, and everything they said.
- "kind": "city" when one city (and day trips from it) is the trip, "country" for a trip through several places.
  "place" is the city or the country, in English; "country" is always the country.
- "why": one specific sentence for this group (the weather in their month, what they said they want). No prices as numbers and no
  visa rules.
- "tags": 2 or 3 words each at most, like "Warm in April", "Cheap eats", "Short flight".
- "days": the trip there, day by day, fitted to its length (4 days when no dates are given): 3 to 6 entries, each covering one day
  or a few ("1", "2-3"), with the place and one sentence naming real things to do, see and eat there, the way a friend who knows it
  would plan it. A country trip moves between 2 or 3 places in a sensible order; a city trip can include a day trip.
- "title": a short, warm name for the trip while it has no destination (at most 5 words), like "Sunny spring escape". When there is
  an occasion (a holiday such as Eid or Christmas, a birthday, a graduation, a honeymoon), the title is the occasion with the names
  of the others going: "Eid with Josemaria", "Sara's birthday with Ana and Leo", or just the occasion when it is one person.
- Never suggest a place listed as already shown: those are ones they have seen or turned down.
- "say": one short sentence introducing the ideas.
- Never suggest a place that governments advise against travelling to (war, conflict, unrest)."""


def _plain(value, limit):
    return " ".join(str(value or "").split())[:limit]


def clean_request(raw):
    """The conversation and the facts, checked. ValueError says what is wrong."""
    messages = []
    for m in (raw.get("messages") or [])[-MAX_MESSAGES:]:
        role = m.get("role")
        text = _plain(m.get("text"), MAX_TEXT)
        if role not in ("assistant", "user"):
            raise ValueError("A message must be from the assistant or the user.")
        if text:
            messages.append({"role": role, "text": text})
    months = sorted({int(n) for n in raw.get("months") or [] if isinstance(n, int) and 1 <= n <= 12})
    origins = [_plain(o, 80) for o in (raw.get("origins") or [])[:12] if _plain(o, 80)]
    people = raw.get("people") if isinstance(raw.get("people"), int) and 1 <= raw.get("people") <= 30 else 1
    start = raw.get("start") if isinstance(raw.get("start"), str) else None
    end = raw.get("end") if isinstance(raw.get("end"), str) else None
    for d in (start, end):
        if d:
            date.fromisoformat(d)            # ValueError for a bad date
    exclude = [_plain(x, 60) for x in (raw.get("exclude") or [])[:40] if _plain(x, 60)]
    names = [_plain(x, 40) for x in (raw.get("names") or [])[:12] if _plain(x, 40)]
    return {"messages": messages, "months": months, "origins": origins, "people": people, "start": start, "end": end,
            "ideas_now": bool(raw.get("ideas_now")), "exclude": exclude, "names": names, "occasion": _plain(raw.get("occasion"), 60)}


def _asked(messages):
    return sum(1 for m in messages if m["role"] == "assistant")


def _month_of(req, today):
    if req["start"]:
        return date.fromisoformat(req["start"]).month
    if req["months"]:
        return req["months"][0]
    return None


def _city_known(conn, name, country):
    row = conn.execute("SELECT 1 FROM places p JOIN countries c ON c.code = p.country_code "
                       "WHERE lower(p.name) = lower(?) AND lower(c.name) = lower(?) LIMIT 1", (name, country)).fetchone()
    return row is not None


def clean_days(days):
    """An idea's day plan, checked: at most 6 entries, each with its days, a place and a sentence."""
    out = []
    for d in days if isinstance(days, list) else []:
        if not isinstance(d, dict):
            continue
        when = _plain(d.get("days"), 12).replace("–", "-")
        text = _plain(d.get("text"), 260)
        if when and text and all(part.strip().isdigit() for part in when.split("-")):
            out.append({"days": when, "place": _plain(d.get("place"), 60), "text": text})
        if len(out) >= 6:
            break
    return out


def clean_ideas(conn, ideas, exclude=()):
    """The model's ideas that Detour knows, at most 6, none of them one already shown."""
    out, seen = [], {x.lower() for x in exclude}
    rows = exploreask._country_rows(conn)
    for idea in ideas if isinstance(ideas, list) else []:
        if not isinstance(idea, dict):
            continue
        country = exploreask.clean_countries(conn, [idea.get("country") or idea.get("place")], rows)
        if not country:
            continue
        kind = "city" if idea.get("kind") == "city" else "country"
        place = _plain(idea.get("place"), 60) if kind == "city" else country[0]
        if kind == "city" and not _city_known(conn, place, country[0]):
            kind, place = "country", country[0]
        if place.lower() in seen:
            continue
        seen.add(place.lower())
        tags = [_plain(t, 24) for t in (idea.get("tags") or []) if isinstance(t, str) and _plain(t, 24)][:3]
        entry = {"place": place, "country": country[0], "kind": kind, "why": _plain(idea.get("why"), 220), "tags": tags}
        days = clean_days(idea.get("days"))
        if days:
            entry["days"] = days
        out.append(entry)
        if len(out) >= 6:
            break
    return out


def _facts(req, today):
    when = (f"{req['start']} to {req['end']}" if req["start"] and req["end"] else
            ", ".join(exploreask.MONTHS[m - 1].capitalize() for m in req["months"]) if req["months"] else "not decided")
    return "\n".join([f"Today is {today.isoformat()}.",
                      f"When: {when}.",
                      f"Going: {req['people']} {'person' if req['people'] == 1 else 'people'}.",
                      f"Flying from: {', '.join(req['origins']) if req['origins'] else 'not given'}.",
                      f"The others going: {', '.join(req['names']) if req['names'] else 'no one named'}.",
                      f"Occasion: {req['occasion'] or 'none given (use one only if they mention it)'}.",
                      f"Already shown, never suggest again: {', '.join(req['exclude']) if req['exclude'] else 'nothing yet'}.",
                      f"Questions asked so far: {_asked(req['messages'])} of at most {MAX_QUESTIONS}."
                      + (" The person wants ideas now: give ideas." if req["ideas_now"] else "")])


def with_model(conn, req, today, call=None):
    """The model's answer, checked, or None when it gave nothing usable."""
    lines = [_facts(req, today), "", "The conversation so far:"]
    lines += [f"{'You' if m['role'] == 'assistant' else 'They'}: {m['text']}" for m in req["messages"]] or ["(nothing yet: open it)"]
    answer = (call or ai_content.anthropic_call)([{"role": "user", "content": "\n".join(lines)}], timeout=55,
                                                 system=SYSTEM, max_tokens=3200, model_name=ai_content.chat_model())
    data = ai_content.extract_json(answer)
    ask = data.get("ask")
    must_answer = req["ideas_now"] or _asked(req["messages"]) >= MAX_QUESTIONS
    if isinstance(ask, dict) and not must_answer:
        question = _plain(ask.get("question"), 160)
        choices = [_plain(c, 40) for c in (ask.get("choices") or []) if isinstance(c, str) and _plain(c, 40)][:8]
        if question:
            return {"ask": {"question": question, "choices": choices}, "by_ai": True}
    ideas = clean_ideas(conn, data.get("ideas"), req["exclude"])
    if ideas:
        return {"say": _plain(data.get("say"), 240), "title": _plain(data.get("title"), 50), "ideas": ideas, "by_ai": True}
    return None


THEME_WORDS = {   # the scripted answers, as words the guide knows
    "sun and beaches": "beach", "snow and mountains": "ski", "food above all": "food", "culture and history": "culture",
    "nature and hiking": "nature", "party and nightlife": "party", "as cheap as possible": "cheap",
}


def scripted(conn, req, today):
    """Without the model: the next fixed question, then the guide's countries, nearest first."""
    asked = _asked(req["messages"])
    if asked < len(SCRIPT) and not req["ideas_now"]:
        question, choices = SCRIPT[asked]
        return {"ask": {"question": question, "choices": choices}, "by_ai": False}
    said = " ".join(m["text"] for m in req["messages"] if m["role"] == "user").lower()
    words = " ".join(w for k, w in THEME_WORDS.items() if k in said)
    got = exploreask.guide(conn, f"{words} {said}", req["origins"], today, month_hint=_month_of(req, today))
    countries = got["countries"]
    theme = exploreask.theme_in(f"{words} {said}")
    month = _month_of(req, today)
    rows = exploreask._country_rows(conn)
    homes, home_countries = exploreask._origins(conn, req["origins"])
    if theme:                    # both halves of the year, so a shoulder month or a short-flight limit still finds something
        t = exploreask.THEMES[theme]
        extra = t.get("all") or (t["summer"] + t["winter"])
        countries += [c for c in exploreask.clean_countries(conn, extra, rows) if c not in countries and c not in home_countries]
    far = {c: (min(exploreask.km(h, rows[c.lower()][2]) for h in homes) if homes and rows[c.lower()][2] else None) for c in countries}
    near = 1600 if ("train or bus" in said or "short flight" in said) else 3200 if "europe" in said else None
    if near and homes:
        close = [c for c in countries if far[c] is not None and far[c] <= near]
        countries = close or sorted(countries, key=lambda c: far[c] if far[c] is not None else 1e9)
    if "long-haul" in said and homes:
        countries = sorted(countries, key=lambda c: -(far[c] or 0) if (far[c] or 0) > 4000 else 0)
    label = exploreask.THEMES[theme]["label"] if theme else "a trip"
    month_name = exploreask.MONTHS[month - 1].capitalize() if month else ""
    best = set(exploreask.BEST_IN.get(month, [])) if month else set()
    ideas = []
    shown = {x.lower() for x in req["exclude"]}
    for c in [c for c in countries if c.lower() not in shown][:6]:
        tags = []
        if c in best:
            tags.append(f"Great in {month_name}")
        if far.get(c) is not None:
            tags.append("Short flight" if far[c] < 1600 else "Long-haul" if far[c] > 5000 else "Medium flight")
        if theme:
            tags.append(label.replace("a ", "").capitalize())
        why = f"Known for {label}" if theme else "A good fit"
        why += f", and usually at its best in {month_name}." if c in best else (f" in {month_name}." if month_name else ".")
        ideas.append({"place": c, "country": c, "kind": "country", "why": why, "tags": tags[:3]})
    season = f" in {month_name}" if month_name else ""
    if not ideas:
        return {"say": "Nothing fits all of that. Try fewer limits.", "title": "", "ideas": [], "by_ai": False}
    return {"say": f"A few places that fit {label}{season}.", "title": "", "ideas": ideas, "by_ai": False}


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
