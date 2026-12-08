"""Public holidays of a country, kept in the database (tables public_holidays and holiday_sync) and refreshed, not written into the code.

Why a table: a moving holiday such as Eid changes every year and its real date is announced shortly before. A country's year is read from
a source, stored, and read again after DETOUR_HOLIDAYS_REFRESH_DAYS (default 30), so a date that was announced since is picked up.

Sources, best first:
  1. Calendarific (https://calendarific.com), when CALENDARIFIC_KEY is set: national holidays including officially announced changes.
     One request per country and year, only when that country is first asked about and then after each refresh, so the free plan is plenty.
  2. The `holidays` Python package (no network): fixed dates exact, Islamic dates calculated from the moon calendar and marked estimated.
If neither can say, the country is remembered as "none" and tried again after a day. A refresh happens when a country is asked about, so
nothing runs in the background; `python -m server.publicdays refresh [CODE ...]` refreshes by hand.

The helper (assistant.py), the AI planner (planner.py) and the dashboard (GET /api/holidays) all read the same table."""
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

try:
    import holidays as _holidays
except ImportError:           # optional: without it (and without a key) nothing is known and the callers say so
    _holidays = None

ALIASES = {"uae": "AE", "emirates": "AE", "uk": "GB", "britain": "GB", "england": "GB", "usa": "US", "america": "US",
           "holland": "NL", "czechia": "CZ", "turkiye": "TR"}
WORDS = re.compile(r"\b(public|bank|national|official)?\s*holidays?\b|\bday[s]? off\b|\beid\b|\bramadan\b", re.I)
API = "https://calendarific.com/api/v2/holidays"
SECONDS = 8                   # one request to the source


def refresh_days():
    try:
        return max(1, int(os.environ.get("DETOUR_HOLIDAYS_REFRESH_DAYS", "30")))
    except ValueError:
        return 30


def key():
    return os.environ.get("CALENDARIFIC_KEY", "").strip()


def available():
    return _holidays is not None or bool(key())


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---------------------------------------------------------------- countries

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


# ---------------------------------------------------------------- the two sources

def _from_package(code, year):
    """[(day, name, estimated)] from the holidays package, or None when it does not cover the country."""
    if _holidays is None:
        return None
    try:
        # in English where the package has it (the UAE's holidays are otherwise in Arabic), else in the country's own language
        try:
            found = _holidays.country_holidays(code, years=[year], language="en_US")
        except (TypeError, ValueError):
            found = _holidays.country_holidays(code, years=[year])
    except (NotImplementedError, KeyError):
        return None
    out = []
    for d, n in sorted(found.items()):
        out.append((d.isoformat(), re.sub(r"\s*\(estimated\)", "", n).strip(), 1 if "(estimated)" in n else 0))
    return out or None


def _from_calendarific(code, year, fetch=None):
    """[(day, name, estimated)] from Calendarific, or None when there is no key or the request or its answer is no good."""
    if not key():
        return None
    url = API + "?" + urllib.parse.urlencode({"api_key": key(), "country": code, "year": year, "type": "national"})
    try:
        if fetch:
            data = fetch(url)
        else:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Detour"}), timeout=SECONDS) as response:
                data = json.loads(response.read().decode("utf-8"))
        found = data["response"]["holidays"]
        out, seen = [], set()
        for h in found:
            day, name = str(h["date"]["iso"])[:10], str(h["name"]).strip()
            date.fromisoformat(day)
            if name and (day, name) not in seen:
                seen.add((day, name))
                out.append((day, name, 1 if "provisional" in name.lower() else 0))
        return sorted(out) or None
    except Exception:                    # no network, a bad key, a used-up plan, an odd answer: the package answers instead
        return None


# ---------------------------------------------------------------- the table

def sync(conn, code, year, fetch=None):
    """Read one country's year from the best source and store it. Returns the source used ('calendarific', 'package' or 'none')."""
    rows, source = _from_calendarific(code, year, fetch), "calendarific"
    if not rows:
        rows, source = _from_package(code, year), "package"
    if not rows:
        rows, source = [], "none"
    now = _now()
    conn.execute("DELETE FROM public_holidays WHERE country = ? AND day >= ? AND day < ?", (code, f"{year}-01-01", f"{year + 1}-01-01"))
    for day, name, estimated in rows:
        conn.execute("INSERT INTO public_holidays (country, day, name, estimated, source, fetched_at) VALUES (?, ?, ?, ?, ?, ?) "
                     "ON CONFLICT (country, day, name) DO UPDATE SET estimated = excluded.estimated, source = excluded.source, fetched_at = excluded.fetched_at",
                     (code, day, name, estimated, source, now))
    conn.execute("INSERT INTO holiday_sync (country, year, source, fetched_at) VALUES (?, ?, ?, ?) "
                 "ON CONFLICT (country, year) DO UPDATE SET source = excluded.source, fetched_at = excluded.fetched_at", (code, year, source, now))
    conn.commit()
    return source


def _stale(row, today):
    if not row:
        return True
    age = (datetime.now(timezone.utc) - datetime.fromisoformat(row["fetched_at"])).days
    if row["source"] == "calendarific" or (row["source"] == "package" and not key()):
        return age >= refresh_days()
    return age >= 1                      # "none", or the package's answer while a better source exists: try again tomorrow


def ensure(conn, code, today=None, fetch=None):
    """The country's current and next year are in the table and not older than the refresh time."""
    today = today or date.today()
    for year in (today.year, today.year + 1):
        row = conn.execute("SELECT source, fetched_at FROM holiday_sync WHERE country = ? AND year = ?", (code, year)).fetchone()
        if _stale(row, today) or _old_names(conn, code, year, row):
            sync(conn, code, year, fetch)


def _old_names(conn, code, year, row):
    """True when the package's names were stored in another script (before they were asked for in English) and the package now
    has them in English: they are read again once."""
    if not row or row["source"] != "package":
        return False
    names = [r["name"] for r in conn.execute("SELECT name FROM public_holidays WHERE country = ? AND day >= ? AND day < ?",
                                             (code, f"{year}-01-01", f"{year + 1}-01-01"))]
    if not any(re.search(r"[^\x00-\u024f\u2018-\u201d]", n) for n in names):
        return False
    fresh = _from_package(code, year) or []
    return bool(fresh) and {n for _, n, _ in fresh} != set(names)


def upcoming(conn, code, today=None, months=12, limit=12, fetch=None):
    """The next public holidays of a country, runs of days joined: {holidays: [{start, end, name, estimated}], source, updated}.
    None when nothing can be said about the country."""
    today = today or date.today()
    ensure(conn, code, today, fetch)
    end = today + timedelta(days=int(months * 30.5))
    rows = conn.execute("SELECT day, name, estimated, source, fetched_at FROM public_holidays WHERE country = ? AND day >= ? AND day <= ? ORDER BY day, name",
                        (code, today.isoformat(), end.isoformat())).fetchall()
    covered = conn.execute("SELECT 1 FROM public_holidays WHERE country = ? LIMIT 1", (code,)).fetchone()
    if not rows and not covered:
        return None
    runs = []
    for r in rows:
        d = date.fromisoformat(r["day"])
        name = re.sub(r"\s+Holiday$", "", r["name"])
        if runs and (d - runs[-1]["_last"]).days <= 1:
            run = runs[-1]
            run["_last"], run["end"] = d, r["day"]
            run["estimated"] = run["estimated"] or bool(r["estimated"])
            if name not in run["_names"]:
                run["_names"].append(name)
            continue
        runs.append({"start": r["day"], "end": r["day"], "_last": d, "_names": [name], "estimated": bool(r["estimated"])})
    items = [{"start": r["start"], "end": r["end"], "name": " / ".join(r["_names"]), "estimated": r["estimated"]} for r in runs[:limit]]
    sources = sorted({r["source"] for r in rows})
    return {"holidays": items, "source": sources[0] if len(sources) == 1 else ("mixed" if sources else "none"),
            "updated": max((r["fetched_at"] for r in rows), default=None)}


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
    got = upcoming(conn, code, today, months=12, limit=8)
    if not got or not got["holidays"]:
        return ""
    return (f"Public holidays Detour holds for {country_name(conn, code)} from {(today or date.today()).isoformat()}: " + "; ".join(describe(got["holidays"])) +
            ". Answer from this list; say the dates marked estimated can move by a day.")


# ---------------------------------------------------------------- by hand

def refresh_all(conn, codes=None, today=None):
    """Refresh the given countries (or every country the site has a place in) for this year and the next. Returns {code: source}."""
    today = today or date.today()
    if not codes:
        codes = [r["country_code"] for r in conn.execute("SELECT DISTINCT country_code FROM places WHERE country_code IS NOT NULL ORDER BY 1")]
    done = {}
    for code in codes:
        for year in (today.year, today.year + 1):
            done[f"{code} {year}"] = sync(conn, code, year)
    return done


if __name__ == "__main__":
    from . import db
    if len(sys.argv) < 2 or sys.argv[1] != "refresh":
        sys.exit("usage: python -m server.publicdays refresh [COUNTRY_CODE ...]")
    connection = db.connect()
    db.create_schema(connection)
    for label, source in refresh_all(connection, [c.upper() for c in sys.argv[2:]]).items():
        print(label, source)
