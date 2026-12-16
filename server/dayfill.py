"""Filling a day's empty slots (breakfast, morning, lunch, afternoon, dinner, night) with things to do, written by the model.

The trip page's day editor asks for one slot or for every empty one at once. Each answer is a real, named place in the city,
close to what the day already holds, and not one the trip already has."""

import json

from . import ai_content

SLOTS = ("Breakfast", "Morning", "Lunch", "Afternoon", "Dinner", "Night")
KINDS = ("sight", "museum", "walk", "view", "market", "food", "trip", "relax")

SYSTEM = """You fill in a day of a trip, for a trip planner for students. You get the city, what the day already holds and the slots
to fill. Reply with ONE JSON object and nothing else:
{"items": [{"slot": "Lunch", "name": "...", "kind": "food", "area": "...", "note": "...", "hours": 1.5}]}
- Exactly one item for each slot asked, using the slot names given.
- "name": a real, named place or thing to do in that city (a café, a restaurant, a market, a museum, a viewpoint, a bar, a walk with
  a named start). Breakfast, Lunch and Dinner are places to eat; Night is a bar, a show, a night market or an evening walk.
- Near what the day already has, so the day flows; nothing the trip already has; good value for students.
- "kind": one of sight, museum, walk, view, market, food, trip, relax. "area": the neighbourhood. "note": one short sentence on
  why or what to order. "hours": how long, a number."""


class NoFill(Exception):
    pass


def _plain(value, limit):
    return " ".join(str(value or "").split())[:limit]


def fill(req, call=None):
    """[{slot, name, kind, area, note, hours}] for the slots asked. NoFill when the model cannot answer."""
    slots = [s for s in SLOTS if s in (req.get("slots") or [])]
    if not slots:
        raise ValueError("Say which slots to fill.")
    day = "; ".join(f"{_plain(x.get('slot'), 20)}: {_plain(x.get('name'), 80)}" for x in (req.get("day") or [])[:20]) or "nothing yet"
    content = "\n".join([
        f"City: {_plain(req.get('place'), 80)}{', ' + _plain(req.get('country'), 60) if req.get('country') else ''}.",
        f"The day: {_plain(req.get('title'), 100) or 'no title'}{', on ' + _plain(req.get('date'), 20) if req.get('date') else ''}.",
        f"Already that day: {day}.",
        "Already elsewhere in the trip: " + ("; ".join(_plain(n, 80) for n in (req.get("avoid") or [])[:60]) or "nothing") + ".",
        f"Slots to fill: {', '.join(slots)}.",
    ])
    kwargs = {"timeout": 40, "system": SYSTEM, "max_tokens": 3000, "model_name": ai_content.chat_model()}
    if call is None:
        kwargs["effort"] = "low"
    try:
        data = ai_content.extract_json((call or ai_content.anthropic_call)([{"role": "user", "content": content}], **kwargs))
    except ai_content.NotConfigured:
        raise NoFill("Filling the day needs Detour's AI, which is not set up here.")
    except (ai_content.AiError, ValueError, TypeError, AttributeError, json.JSONDecodeError):
        raise NoFill("Couldn't fill the day just now. Try again in a moment.")
    out, seen = [], set()
    for x in data.get("items") or []:
        if not isinstance(x, dict):
            continue
        slot, name = _plain(x.get("slot"), 20), _plain(x.get("name"), 80)
        if slot not in slots or slot in seen or not name:
            continue
        seen.add(slot)
        kind = _plain(x.get("kind"), 20).lower()
        try:
            hours = max(0.5, min(10.0, round(float(x.get("hours")) * 2) / 2))
        except (TypeError, ValueError):
            hours = None
        out.append({"slot": slot, "name": name, "kind": kind if kind in KINDS else ("food" if slot in ("Breakfast", "Lunch", "Dinner") else "sight"),
                    "area": _plain(x.get("area"), 60) or None, "note": _plain(x.get("note"), 200) or None, "hours": hours})
    if not out:
        raise NoFill("Couldn't fill the day just now. Try again in a moment.")
    return out
