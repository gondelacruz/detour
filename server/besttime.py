"""The best time in a trip's days for one place the group wants to fit in ("Find a time to visit the Alhambra").

The AI, when it is set up, reads the days (where the group is each day, the date and weekday, what is already planned and when) and
the place, and picks a day and a part of it with a reason: opening days, a market's day, sunset, being near what is planned. Without
it, rules: a day in the place's city, the part of the day that suits the kind of place, and the day with the most room."""

import re

from . import ai_content

SLOTS = ["Breakfast", "Morning", "Lunch", "Afternoon", "Dinner", "Night"]
# The parts of the day each kind of place suits, best first
FITS = {
    "cafe": ["Breakfast", "Morning", "Afternoon"], "food": ["Lunch", "Dinner"], "restaurant": ["Dinner", "Lunch"],
    "bar": ["Night", "Dinner"], "nightlife": ["Night"], "market": ["Morning", "Lunch"], "shopping": ["Afternoon", "Morning"],
    "museum": ["Morning", "Afternoon"], "sight": ["Morning", "Afternoon"], "nature": ["Morning", "Afternoon"],
    "beach": ["Afternoon", "Morning"], "viewpoint": ["Afternoon", "Morning"], "activity": ["Morning", "Afternoon"],
    "neighbourhood": ["Afternoon", "Morning"],
}
MAX_DAYS = 30

SYSTEM = """You fit one place into a group's trip. You get the days (number, date and weekday when known, the city they are in, \
what is planned and when) and the place. Pick the best day and part of the day to go: think of when it is open (many museums close \
on Mondays, markets have their days), the best light or crowd, a day it is near what is already planned, and a part of the day \
that is still free. Parts of the day: Breakfast, Morning, Lunch, Afternoon, Dinner, Night. Answer with JSON only:
{"day": day number, "when": "one part of the day", "why": "one short sentence for the traveller"}"""


def _clean(s, n=80):
    return re.sub(r"\s+", " ", str(s or "")).strip()[:n]


def _kind(place):
    k = _clean(place.get("kind"), 20).lower()
    return {"food": "restaurant"}.get(k, k) if k else "sight"


def by_rules(days, place):
    """{day, when, why}: a day in the place's city with the most room in the part of the day that suits it."""
    stop = _clean(place.get("stop") or place.get("area")).lower()
    here = [d for d in days if stop and stop in _clean(d.get("stop")).lower()] or days
    fits = FITS.get(_kind(place), ["Morning", "Afternoon"])

    def busy(d, slot):
        return sum(1 for it in d.get("items") or [] if it.get("when") == slot)

    best = None
    for rank, slot in enumerate(fits):
        for d in here:
            score = (busy(d, slot), rank, len(d.get("items") or []), d["n"])
            if best is None or score < best[0]:
                best = (score, d, slot)
    _, day, slot = best
    where = f" in {day['stop']}" if day.get("stop") else ""
    free = "free" if not busy(day, slot) else "the least busy"
    return {"day": day["n"], "when": slot, "why": f"Day {day['n']}{where} has {free} {slot.lower()}, a good time for it."}


def choose(days, place, use_ai=None, call=None):
    """The best day (counted from 1) and part of the day for the place, and why; by: ai or rules. ValueError without days."""
    days = [d for d in (days or []) if isinstance(d, dict)][:MAX_DAYS]
    for i, d in enumerate(days):
        d["n"] = i + 1
    if not days:
        raise ValueError("The trip has no days yet: plan the days first.")
    place = place if isinstance(place, dict) else {}
    if not _clean(place.get("name")):
        raise ValueError("Which place?")
    pick = dict(by_rules(days, place), by="rules")
    if use_ai is None:
        use_ai = ai_content.configured()
    if not use_ai:
        return pick
    lines = ["The days:"]
    for d in days:
        planned = "; ".join(f"{_clean(it.get('when'), 20)}: {_clean(it.get('name'))}" for it in (d.get("items") or [])[:12]) or "nothing yet"
        when = " ".join(x for x in (_clean(d.get("weekday"), 10), _clean(d.get("date"), 10)) if x)
        lines.append(f"- Day {d['n']}{f' ({when})' if when else ''}, in {_clean(d.get('stop')) or 'the destination'}: {planned}")
    lines.append(f"The place: {_clean(place.get('name'))} ({_kind(place)})" + (f", in {_clean(place.get('area') or place.get('stop'))}" if place.get('area') or place.get('stop') else "")
                 + (f". {_clean(place.get('note'), 200)}" if place.get("note") else ""))
    try:
        text = (call or (lambda m: ai_content.anthropic_call(m, timeout=25, system=SYSTEM, max_tokens=400,
                                                               model_name=ai_content.chat_model(), effort="low")))(
            [{"role": "user", "content": "\n".join(lines)}])
        got = ai_content.extract_json(text)
        n = int(got.get("day"))
        when = _clean(got.get("when"), 20).title()
    except (ai_content.AiError, ValueError, TypeError):
        return pick
    if not 1 <= n <= len(days) or when not in SLOTS:
        return pick
    return {"day": n, "when": when, "why": _clean(got.get("why"), 200) or pick["why"], "by": "ai"}
