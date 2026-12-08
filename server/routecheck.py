"""A second look at the multi-stop trips Plan my trip builds, before they are shown.

Two checks, in order:
  1. distance: every leg between two stops is short enough to make sense on one trip, and no two stops are too far
     apart (no Tokyo + Almaty, no Paris -> Bangkok -> Morocco). Always runs, needs nothing.
  2. the AI, when it is set up: one short request with every route, asking whether each is a trip a sensible travel
     agent would suggest (region, order, travel time between the stops, the number of nights). A route it rejects is dropped.

`review(conn, origin, routes)` returns {"checked_by_ai": bool, "verdicts": [{"ok": bool, "reason": str}]}, one per route.
"""
import json
import math

from . import ai_content

MAX_HOP_KM = 1500
MAX_SPAN_KM = 2800
MAX_ROUTES = 16
MAX_STOPS = 6

SYSTEM = (
    "You check multi-city trips built by a travel planner for students. For each route decide whether a sensible, "
    "experienced travel agent would suggest it as one trip: the stops are in one region, close enough that moving between "
    "them is a short flight, train or bus, and in an order that does not double back. Reject routes that mix far-apart "
    "regions (for example Tokyo with Almaty, or Paris then Bangkok then Morocco) or that waste days travelling. "
    "Answer with JSON only: {\"verdicts\": [{\"ok\": true or false, \"reason\": \"at most 12 words\"}]}, one verdict per "
    "route, in the order given."
)


def km(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(min(1.0, h)))


def distance_problem(stops):
    """Why a route of place rows (with name, lat, lon) makes no sense, or '' when it does."""
    for a, b in zip(stops, stops[1:]):
        if km(a, b) > MAX_HOP_KM:
            return f"{a['name']} to {b['name']} is {round(km(a, b))} km"
    for i, a in enumerate(stops):
        for b in stops[i + 1:]:
            if km(a, b) > MAX_SPAN_KM:
                return f"{a['name']} and {b['name']} are too far apart for one trip"
    return ""


def _rows(conn, names):
    from .optimizer import _place
    out = []
    for name in names:
        try:
            out.append(_place(conn, name))
        except ValueError:
            out.append(None)
    return out


def ai_verdicts(origin, routes, call=None):
    """The AI's verdict on each route ({ok, reason}), or None when it could not answer."""
    lines = [f"Travellers fly from: {origin or 'not given'}", "Routes:"]
    lines += [f"{i + 1}. {' -> '.join(r)}" for i, r in enumerate(routes)]
    try:
        text = (call or ai_content.anthropic_call)([{"role": "user", "content": "\n".join(lines)}], timeout=20,
                                                   system=SYSTEM, max_tokens=900)
        data = ai_content.extract_json(text)
    except (ai_content.AiError, ValueError):
        return None
    got = data.get("verdicts")
    if not isinstance(got, list) or len(got) != len(routes):
        return None
    out = []
    for v in got:
        if not isinstance(v, dict) or not isinstance(v.get("ok"), bool):
            return None
        out.append({"ok": v["ok"], "reason": str(v.get("reason") or "")[:120]})
    return out


def review(conn, origin, routes, call=None, use_ai=None):
    routes = [[str(n)[:80] for n in r[:MAX_STOPS]] for r in routes[:MAX_ROUTES] if isinstance(r, list) and r]
    verdicts = []
    for names in routes:
        rows = _rows(conn, names)
        if any(r is None for r in rows):
            verdicts.append({"ok": True, "reason": ""})          # a place we cannot locate is left to the AI
            continue
        problem = distance_problem(rows)
        verdicts.append({"ok": not problem, "reason": problem})
    use_ai = ai_content.configured() if use_ai is None else use_ai
    if not use_ai:
        return {"checked_by_ai": False, "verdicts": verdicts}
    still = [i for i, v in enumerate(verdicts) if v["ok"]]
    if not still:
        return {"checked_by_ai": False, "verdicts": verdicts}
    ai = ai_verdicts(origin, [routes[i] for i in still], call=call)
    if ai is None:
        return {"checked_by_ai": False, "verdicts": verdicts}
    for i, v in zip(still, ai):
        verdicts[i] = v
    return {"checked_by_ai": True, "verdicts": verdicts}
