"""Two things the model writes for one trip, on the trip page:

- picks (the Vision board tab): from what the traveller liked on Explore and saved to the trip, the handful of things that fit
  this trip best, each a real named place with why it fits and when in the day it goes;
- advice (the For you tab): practical tips for this place at that time of year (money, getting around, customs, what to book
  ahead, the weather) and a few recommendations the trip does not have yet.

Every answer is checked here before the app sees it: kinds and parts of the day from fixed lists, short plain text, nothing the
trip already has. No prices, opening times or visa rules: those come from Detour's own tables."""

import json

from . import ai_content

KINDS = ("sight", "museum", "walk", "view", "market", "food", "trip", "relax", "night")
PARTS = ("Morning", "Afternoon", "Night")
TIP_KINDS = ("money", "transport", "culture", "food", "weather", "booking", "safety", "packing")
MAX_PICKS = 8
MAX_TIPS = 6

PICKS_SYSTEM = """You help plan one trip, for a trip planner for students. You get the trip (where, when, the stops, what the days
already hold) and what the traveller liked on Explore and saved. Reply with ONE JSON object and nothing else:
{"line": "one short sentence: the feel of this trip, from what they liked",
 "picks": [{"name": "...", "place": "the stop it is in", "kind": "sight", "part": "Morning", "why": "...", "wiki": "..."}]}
- 4 to 8 picks: real, named places or things to do, taken from what they liked first, then close to it in spirit.
- Only in the trip's stops. Nothing the days or the saved places already have.
- "kind": one of sight, museum, walk, view, market, food, trip, relax, night. "part": Morning, Afternoon or Night.
- "why": one short sentence linking it to what they liked. No prices, no opening times.
- "wiki": the exact title of the English Wikipedia article about that place, or the landmark or street it happens at (for a
  tapas crawl on Cava Baja, "Calle de la Cava Baja"; for sunset at the Alhambra, "Alhambra"). Empty when there is none."""

ADVICE_SYSTEM = """You give practical advice for one trip, for a trip planner for students. You get the trip (where, when, the
stops, what is booked, what the days hold). Reply with ONE JSON object and nothing else:
{"tips": [{"kind": "money", "title": "...", "text": "..."}],
 "picks": [{"name": "...", "place": "the stop it is in", "kind": "food", "why": "...", "wiki": "..."}]}
- 4 to 6 tips, specific to this place at that time of year: kind is one of money, transport, culture, food, weather, booking,
  safety, packing. "title" is a few words; "text" one or two short sentences a student can act on. Say what to book ahead if
  something on the days needs it. Never give prices, opening hours, phone numbers or visa rules.
- 3 to 5 picks the trip does not have yet: real, named places, good value, near the stops.
- "kind" for picks: one of sight, museum, walk, view, market, food, trip, relax, night.
- "wiki" for picks: the exact title of the English Wikipedia article about that place or the landmark it is at; empty when none."""

ARRANGE_SYSTEM = """You fit things a traveller saved into the days of their trip. You get the days (each in one stop, with what it
already holds) and the things, numbered. Reply with ONE JSON object and nothing else:
{"placed": [{"n": 1, "day": 2, "when": "Morning", "why": "..."}]}
- Every thing goes on a day in the stop it is in (a thing in no stop of the trip: leave it out). "day" is the day's number.
- Spread them out: a day with a lot already gets fewer; things near each other go on the same day.
- "when": one of Breakfast, Morning, Lunch, Afternoon, Dinner, Night. Food at a meal time, nights out at Night, views at the end
  of the afternoon.
- "why": a few words ("near the Prado, same morning"). No prices, no opening times."""
WHENS = ("Breakfast", "Morning", "Lunch", "Afternoon", "Dinner", "Night")


class NoAdvice(Exception):
    pass


def _plain(value, limit):
    return " ".join(str(value or "").split())[:limit]


def _about(req):
    """The trip in a few lines, for the model."""
    stops = ", ".join(f"{_plain(s.get('name'), 60)} ({int(s.get('nights') or 0)} nights)" for s in (req.get("stops") or [])[:10]) or "not set"
    days = "; ".join(f"Day {i + 1}" + (f" in {_plain(d.get('stop'), 60)}" if d.get("stop") else "") + f" {_plain(d.get('title'), 60)}: " + ", ".join(_plain(x, 60) for x in (d.get("items") or [])[:8])
                     for i, d in enumerate((req.get("days") or [])[:21])) or "nothing planned yet"
    lines = [
        f"Trip: {_plain(req.get('title'), 80)} to {_plain(req.get('destination'), 80)}"
        + (f", {_plain(req.get('country'), 60)}" if req.get("country") else "") + ".",
        f"When: {_plain(req.get('start'), 10)} to {_plain(req.get('end'), 10)}." if req.get("start") else "When: no dates yet.",
        f"People: {int(req.get('people') or 1)}." + (f" From: {_plain(req.get('home'), 60)}." if req.get("home") else ""),
        f"Stops: {stops}.",
        f"The days: {days}.",
        "Saved places: " + ("; ".join(_plain(n, 80) for n in (req.get("places") or [])[:60]) or "none") + ".",
    ]
    if req.get("booked"):
        lines.append("Booked: " + "; ".join(_plain(b, 80) for b in req["booked"][:20]) + ".")
    return lines


def _have(req):
    names = [*(req.get("places") or [])]
    for d in req.get("days") or []:
        names += d.get("items") or []
    return {_plain(n, 80).lower() for n in names if n}


def _ask(system, content, call, max_tokens=3500):
    kwargs = {"timeout": 50, "system": system, "max_tokens": max_tokens, "model_name": ai_content.chat_model()}
    if call is None:
        kwargs["effort"] = "low"
    try:
        return ai_content.extract_json((call or ai_content.anthropic_call)([{"role": "user", "content": content}], **kwargs))
    except ai_content.NotConfigured:
        raise NoAdvice("This needs Detour's AI, which is not set up here.")
    except (ai_content.AiError, ValueError, TypeError, AttributeError, json.JSONDecodeError):
        raise NoAdvice("Couldn't get that just now. Try again in a moment.")


def _picks(raw, req, limit, with_part):
    stops = [_plain(s.get("name"), 60) for s in (req.get("stops") or []) if s.get("name")]
    have, out = _have(req), []
    for x in (raw or [])[:limit * 2] if isinstance(raw, list) else []:
        if not isinstance(x, dict):
            continue
        name = _plain(x.get("name"), 80)
        if not name or name.lower() in have or any(name.lower() == p["name"].lower() for p in out):
            continue
        kind = _plain(x.get("kind"), 12).lower()
        place = _plain(x.get("place"), 60)
        # The place, written as the trip writes its stops
        place = next((s for s in stops if s.lower() == place.lower() or s.lower() in place.lower() or place.lower() in s.lower()), place or (stops[0] if stops else ""))
        pick = {"name": name, "place": place, "kind": kind if kind in KINDS else "sight", "why": _plain(x.get("why"), 160)}
        wiki = _plain(x.get("wiki"), 100)
        if wiki:
            pick["wiki"] = wiki
        if with_part:
            part = _plain(x.get("part"), 10).capitalize()
            pick["part"] = part if part in PARTS else ("Night" if pick["kind"] == "night" else "Afternoon")
        out.append(pick)
        if len(out) >= limit:
            break
    return out


def picks(req, call=None):
    """{line, picks: [{name, place, kind, part, why}]} from what the traveller liked. NoAdvice when the model cannot answer."""
    liked = req.get("liked") or []
    if not liked and not req.get("places"):
        raise ValueError("Like a few things on Explore first.")
    content = "\n".join(_about(req) + ["What they liked on Explore:"] + [
        f"- {_plain(x.get('title'), 100)}: " + " | ".join(_plain(e, 160) for e in (x.get("lines") or [])[:8]) for x in liked[:12]])
    data = _ask(PICKS_SYSTEM, content, call)
    out = _picks(data.get("picks"), req, MAX_PICKS, with_part=True)
    if not out:
        raise NoAdvice("Couldn't find picks for this trip just now. Try again in a moment.")
    return {"line": _plain(data.get("line"), 160), "picks": out}


def advice(req, call=None):
    """{tips: [{kind, title, text}], picks: [{name, place, kind, why}]}. NoAdvice when the model cannot answer."""
    data = _ask(ADVICE_SYSTEM, "\n".join(_about(req)), call)
    tips = []
    for x in (data.get("tips") or [])[:MAX_TIPS * 2] if isinstance(data.get("tips"), list) else []:
        if not isinstance(x, dict) or not _plain(x.get("text"), 10):
            continue
        kind = _plain(x.get("kind"), 12).lower()
        tips.append({"kind": kind if kind in TIP_KINDS else "culture", "title": _plain(x.get("title"), 60) or "Good to know",
                     "text": _plain(x.get("text"), 260)})
        if len(tips) >= MAX_TIPS:
            break
    out = _picks(data.get("picks"), req, 5, with_part=False)
    if not tips and not out:
        raise NoAdvice("Couldn't get tips for this trip just now. Try again in a moment.")
    return {"tips": tips, "picks": out}


def arrange(req, call=None):
    """{placed: [{n, day, when, why}]}: which day (1-based) and part of the day each saved thing goes on. Each day named is a real
    day of the trip, each thing at most once. NoAdvice when the model cannot answer."""
    things = (req.get("things") or [])[:30]
    days = req.get("days") or []
    if not things or not days:
        raise ValueError("Nothing to fit, or no days to fit it into.")
    content = "\n".join(_about(req) + ["The things to fit in:"] + [
        f"{i + 1}. {_plain(x.get('name'), 80)}" + (f" ({_plain(x.get('kind'), 12)})" if x.get("kind") else "")
        + (f", in {_plain(x.get('place'), 60)}" if x.get("place") else "") + (f": {_plain(x.get('note'), 120)}" if x.get("note") else "")
        for i, x in enumerate(things)])
    data = _ask(ARRANGE_SYSTEM, content, call, max_tokens=2500)
    out, seen = [], set()
    for x in data.get("placed") or [] if isinstance(data.get("placed"), list) else []:
        if not isinstance(x, dict):
            continue
        try:
            n, day = int(x.get("n")), int(x.get("day"))
        except (TypeError, ValueError):
            continue
        if not (1 <= n <= len(things)) or not (1 <= day <= len(days)) or n in seen:
            continue
        when = _plain(x.get("when"), 12).capitalize()
        seen.add(n)
        out.append({"n": n, "day": day, "when": when if when in WHENS else "Afternoon", "why": _plain(x.get("why"), 80)})
    if not out:
        raise NoAdvice("Couldn't fit those in just now. Try again, or pick the days yourself.")
    return {"placed": out}
