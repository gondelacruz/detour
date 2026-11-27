"""Public holidays of a country, from the `holidays` package (no network, no key). Used by the helper (so it can answer "when are the next
UAE public holidays?") and by the AI planner (a tool). Islamic holidays follow the moon, so the package marks them "estimated": we say
so, and they can be a day off."""
import re
from datetime import date, timedelta

try:
    import holidays as _holidays
except ImportError:           # the package is optional: without it nothing is known and the callers say so
    _holidays = None

ALIASES = {"uae": "AE", "emirates": "AE", "uk": "GB", "britain": "GB", "england": "GB", "usa": "US", "america": "US",
           "holland": "NL", "czechia": "CZ", "turkiye": "TR"}
WORDS = re.compile(r"\b(public|bank|national|official)?\s*holidays?\b|\bday[s]? off\b|\beid\b|\bramadan\b", re.I)


def available():
    return _holidays is not None


def country_in(conn, text):
    """The ISO code of the country a text names (its name, or UAE / UK / USA), or None."""
    low = " " + re.sub(r"[^a-z0-9 ]+", " ", (text or "").lower()) + " "
    for alias, code in ALIASES.items():
        if f" {alias} " in low:
            return code
    best = None
    for row in conn.execute("SELECT code, name FROM countries"):
        name = re.sub(r"[^a-z0-9 ]+", " ", row["name"].lower()).strip()
        if f" {name} " in low and (best is None or len(name) > best[0]):
            best = (len(name), row["code"])
    return best[1] if best else None


def country_name(conn, code):
    row = conn.execute("SELECT name FROM countries WHERE code = ?", (code,)).fetchone()
    return row["name"] if row else code


def upcoming(code, today=None, months=12, limit=12):
    """The public holidays of a country from today on, runs of days joined: [{start, end, name, estimated}] (dates as ISO text).
    None when the country is not covered."""
    if _holidays is None:
        return None
    today = today or date.today()
    end = today + timedelta(days=int(months * 30.5))
    try:
        found = _holidays.country_holidays(code, years=sorted({today.year, end.year}))
    except (NotImplementedError, KeyError):
        return None
    days = sorted((d, n) for d, n in found.items() if today <= d <= end)
    runs = []
    for d, n in days:
        estimated = "(estimated)" in n
        name = re.sub(r"\s*\(estimated\)", "", n).strip()
        name = re.sub(r"\s+Holiday$", "", name)
        if runs and (d - runs[-1]["_last"]).days <= 1:
            run = runs[-1]
            run["_last"] = d
            run["end"] = d.isoformat()
            run["estimated"] = run["estimated"] or estimated
            if name not in run["_names"]:
                run["_names"].append(name)
            continue
        runs.append({"start": d.isoformat(), "end": d.isoformat(), "_last": d, "_names": [name], "estimated": estimated})
    out = []
    for r in runs[:limit]:
        out.append({"start": r["start"], "end": r["end"], "name": " / ".join(r["_names"]), "estimated": r["estimated"]})
    return out


def describe(items):
    """The list as short sentences for a model or a person."""
    lines = []
    for h in items:
        when = h["start"] if h["start"] == h["end"] else f"{h['start']} to {h['end']}"
        lines.append(f"{h['name']}: {when}" + (" (estimated: depends on the moon)" if h["estimated"] else ""))
    return lines


def facts_for(conn, text, today=None):
    """For the helper: when the person asks about public holidays of a country they name, the list; else an empty text."""
    if not WORDS.search(text or ""):
        return ""
    code = country_in(conn, text)
    if not code:
        return ""
    items = upcoming(code, today, months=12, limit=8)
    if not items:
        return ""
    return (f"Public holidays Detour holds for {country_name(conn, code)} from {(today or date.today()).isoformat()}: " + "; ".join(describe(items)) +
            ". Answer from this list; say the dates marked estimated can move by a day.")
