"""Which airport to fly into, for a trip that is only a country so far ("Morocco for Eid"): flights and price trackers need a city.

The candidates are the country's cities with an airport. The AI, when it is set up, picks one for this trip: where everyone flies from,
the month, what the trip is about (its name, the places in its plan, a note) and the fares Detour knows. Without the AI, a place the
plan already goes to wins, then the cheapest real fares for the whole group, then the best-known place: a curated destination, the
capital, a large international airport. Every answer says why, and gives a few others to switch to."""

import json
import re
from pathlib import Path

from . import ai_content
from .codes import place_code

MAX_CANDIDATES = 14
MAX_OTHERS = 4
FACTS = json.loads((Path(__file__).parent / "seed" / "country_facts.json").read_text(encoding="utf-8"))["countries"]

SYSTEM = """You pick the airport a group should fly into for a trip to a country. You get the country, the cities with an airport \
(with what Detour knows about each), where each person flies from, the month, and what the trip is about. Pick the city that makes \
the trip easiest and cheapest: well connected from their homes, near what they want to do, and right for the occasion (for a \
holiday like Eid, a city where it is celebrated and flights still run). Answer with JSON only:
{"city": "a name from the list, exactly", "why": "one short sentence for the traveller", "others": ["up to 3 other names from the list, best first"]}"""

_answers = {}    # the AI's answer for the same question, kept while the server runs


def _norm(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def _country(conn, name):
    name = _norm(name)[:80]
    row = conn.execute("SELECT code, name FROM countries WHERE lower(name) = lower(?)", (name,)).fetchone()
    if row:
        return row
    place = conn.execute("SELECT country_code FROM places WHERE lower(name) = lower(?) AND kind = 'country'", (name,)).fetchone()
    return conn.execute("SELECT code, name FROM countries WHERE code = ?", (place["country_code"],)).fetchone() if place else None


def candidates(conn, code):
    """The country's cities with an airport, best known first: [{name, code, curated, international, large, capital}]."""
    capital = (FACTS.get(code) or {}).get("capital", "")
    rows = conn.execute("SELECT name, iata, airport_type, is_destination, intl FROM places WHERE kind = 'city' AND country_code = ? "
                        "AND iata IS NOT NULL AND (airport_type IS NULL OR airport_type IN ('L', 'M'))", (code,)).fetchall()
    out = []
    for r in rows:
        c = place_code(r)
        if not c:
            continue
        out.append({"name": r["name"], "code": c, "curated": bool(r["is_destination"]), "international": bool(r["intl"]),
                    "large": r["airport_type"] in (None, "L"), "capital": r["name"].lower() == capital.lower()})
    out.sort(key=lambda c: -(3 * c["curated"] + 2 * c["capital"] + c["international"] + c["large"]))
    return out[:MAX_CANDIDATES]


def fares(conn, origins, names):
    """The cheapest real one-way fare from every origin to each candidate, added up for the group: {name: euros} (only the
    candidates every origin has a fare to)."""
    out = {}
    origin_ids = []
    for o in origins:
        row = conn.execute("SELECT id FROM places WHERE lower(name) = lower(?)", (_norm(o),)).fetchone()
        if not row:
            return {}
        origin_ids.append(row["id"])
    if not origin_ids:
        return {}
    for name in names:
        total = 0
        for oid in origin_ids:
            row = conn.execute("SELECT MIN(f.flight_eur) AS eur FROM fares f JOIN places p ON p.id = f.destination_id "
                               "WHERE f.is_estimate = 0 AND f.origin_id = ? AND p.name = ?", (oid, name)).fetchone()
            if not row or row["eur"] is None:
                total = None
                break
            total += row["eur"]
        if total is not None:
            out[name] = round(total)
    return out


def _mentioned(cands, context):
    """A candidate the trip already names (a stop in its plan, its title): the first one."""
    text = " " + re.sub(r"[^a-z0-9à-ÿ]+", " ", context.lower()) + " "
    return next((c for c in cands if f" {c['name'].lower()} " in text), None)


def _by_rules(cands, prices, context):
    named = _mentioned(cands, context)
    if named:
        return named, f"Your plan already goes to {named['name']}."
    if prices:
        best = min(prices, key=prices.get)
        pick = next(c for c in cands if c["name"] == best)
        return pick, f"The cheapest flights Detour knows for everyone go to {best}."
    pick = cands[0]
    why = ("the capital" if pick["capital"] else "the best-connected airport") if not pick["curated"] else "the main place travellers fly into"
    return pick, f"{pick['name']} is {why}, so it has the most flights."


def choose(conn, country, origins=(), month=None, context="", use_ai=None, call=None):
    """{country, city, code, why, by: ai or rules, options: [{city, code, eur}]}, or ValueError when the country is unknown or has
    no airport Detour can search."""
    row = _country(conn, country)
    if not row:
        raise ValueError(f"Detour does not know {_norm(country)[:60]} as a country.")
    cands = candidates(conn, row["code"])
    if not cands:
        raise ValueError(f"There is no airport in {row['name']} that flights can be searched to.")
    origins = [_norm(o) for o in origins if _norm(o)][:9]
    context = _norm(context)[:600]
    prices = fares(conn, origins, [c["name"] for c in cands])
    pick, why = _by_rules(cands, prices, context)
    others = [c for c in cands if c is not pick]
    by = "rules"
    if use_ai is None:
        use_ai = ai_content.configured()
    if use_ai and len(cands) > 1:
        key = json.dumps([row["code"], sorted(origins), month, context])
        got = _answers.get(key)
        if got is None:
            lines = [f"Country: {row['name']}", f"Flying from: {', '.join(origins) or 'not known yet'}", f"Month: {month or 'not known yet'}",
                     f"The trip: {context or 'nothing more is known'}", "Cities with an airport:"]
            for c in cands:
                bits = [c["code"], "a main destination" if c["curated"] else "", "the capital" if c["capital"] else "",
                        "international flights" if c["international"] else "domestic only", f"about €{prices[c['name']]} for the group, one way" if c["name"] in prices else ""]
                lines.append(f"- {c['name']}: " + ", ".join(b for b in bits if b))
            try:
                text = (call or (lambda m: ai_content.anthropic_call(m, timeout=20, system=SYSTEM, max_tokens=400,
                                                                       model_name=ai_content.chat_model(), effort="low")))(
                    [{"role": "user", "content": "\n".join(lines)}])
                got = ai_content.extract_json(text)
            except (ai_content.AiError, ValueError):
                got = {}
            _answers[key] = got
        names = {c["name"].lower(): c for c in cands}
        chosen = names.get(_norm(got.get("city")).lower())
        if chosen:
            pick, why, by = chosen, _norm(got.get("why"))[:200] or why, "ai"
            ranked = [names[_norm(n).lower()] for n in (got.get("others") or []) if isinstance(n, str) and _norm(n).lower() in names]
            others = [c for c in ranked if c is not pick] + [c for c in cands if c is not pick and c not in ranked]
    options = [{"city": c["name"], "code": c["code"], "eur": prices.get(c["name"])} for c in [pick] + others[:MAX_OTHERS]]
    return {"country": row["name"], "city": pick["name"], "code": pick["code"], "why": why, "by": by, "options": options}
