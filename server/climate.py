"""Typical weather by month for a place, from NASA POWER's climatology (public data, no key, 2001 to 2020 averages on a grid of about 50 km).

This is "what it is usually like", never a forecast: for each month the average temperature of a day (avg: what Detour shows), the
warmest and coolest the month usually gets (high, low) and the rain that usually falls, as the source gives them. Answers are kept in the database (table climate_cache) for a year, by grid cell, so a place is
asked for once. Nothing here is written by a model.

  monthly(conn, lat, lon)   -> {"months": [{"high", "low", "rain_mm"} x 12], "fetched_at"}   (ClimateError when the source cannot be reached)
  many(conn, points)        -> one answer (or None) for each (lat, lon), asking the source for the missing ones side by side

Run `python -m server.climate Istanbul Lisbon` (or --warm for the curated cities, --all for every airport that flies abroad too, about 900
grid cells and a few minutes) to fill the cache ahead of time.
"""
import calendar
import json
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

URL = "https://power.larc.nasa.gov/api/temporal/climatology/point"
SOURCE = "NASA POWER climate averages, 2001 to 2020"
MONTHS = ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC")
MONTH_NAMES = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
DAYS = (31, 28.25, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
KEEP = timedelta(days=365)
TIMEOUT = 15
WORKERS = 6


class ClimateError(Exception):
    pass


def cell(lat, lon):
    """The 0.5 degree grid cell a point falls in: places a few kilometres apart share one answer."""
    return f"climate|{round(float(lat) * 2) / 2:.1f}|{round(float(lon) * 2) / 2:.1f}"


def parse(data):
    """The twelve months from a POWER answer, or ClimateError."""
    try:
        got = data["properties"]["parameter"]
        highs, lows, rain = got["T2M_MAX"], got["T2M_MIN"], got["PRECTOTCORR"]
        means = got.get("T2M") or {}
        months = []
        for i, key in enumerate(MONTHS):
            high, low, per_day = float(highs[key]), float(lows[key]), float(rain[key])
            if min(high, low, per_day) <= -900:                  # POWER's "no data" is -999
                raise ValueError("no data")
            mean = float(means[key]) if key in means and float(means[key]) > -900 else (high + low) / 2
            months.append({"high": round(high), "low": round(low), "avg": round(mean), "rain_mm": max(0, round(per_day * DAYS[i]))})
        return months
    except (KeyError, TypeError, ValueError):
        raise ClimateError("The climate source sent an answer that could not be read.")


def with_avg(months):
    """Months kept before the daily average was asked for get it from their high and low."""
    for m in months:
        if "avg" not in m:
            m["avg"] = round((m["high"] + m["low"]) / 2)
    return months


def fetch(lat, lon, opener=None):
    query = urllib.parse.urlencode({"parameters": "T2M,T2M_MAX,T2M_MIN,PRECTOTCORR", "community": "AG", "longitude": round(float(lon), 2),
                                    "latitude": round(float(lat), 2), "format": "JSON"})
    request = urllib.request.Request(f"{URL}?{query}", headers={"User-Agent": "Detour trip planner", "Accept": "application/json"})
    try:
        with (opener or urllib.request.urlopen)(request, timeout=TIMEOUT) as response:
            return parse(json.loads(response.read().decode("utf-8")))
    except ClimateError:
        raise
    except (urllib.error.URLError, OSError, ValueError) as err:
        raise ClimateError(f"The climate source could not be reached ({err}).")


def _kept(conn, key, now):
    row = conn.execute("SELECT payload, fetched_at FROM climate_cache WHERE key = ?", (key,)).fetchone()
    if not row:
        return None
    try:
        when = datetime.fromisoformat(row["fetched_at"])
        if now - when > KEEP:
            return None
        return {"months": with_avg(json.loads(row["payload"])), "fetched_at": row["fetched_at"]}
    except (ValueError, TypeError):
        return None


def _keep(conn, key, months, now):
    conn.execute("INSERT INTO climate_cache (key, payload, fetched_at) VALUES (?, ?, ?) "
                 "ON CONFLICT (key) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at",
                 (key, json.dumps(months, separators=(",", ":")), now.isoformat()))
    conn.commit()


def many(conn, points, fetcher=None, now=None, fetch_missing=True):
    """[answer or None] for each (lat, lon). Cached cells cost nothing; the others are asked for side by side (the database is only
    used here, never in the workers). With fetch_missing=False nothing is asked for: a cell that is not kept is None."""
    fetcher = fetcher or fetch
    now = now or datetime.now(timezone.utc)
    keys = [cell(lat, lon) for lat, lon in points]
    out = {}
    missing = {}
    for key, (lat, lon) in zip(keys, points):
        if key in out or key in missing:
            continue
        got = _kept(conn, key, now)
        if got:
            out[key] = got
        else:
            missing[key] = (lat, lon)
    if missing and not fetch_missing:
        out.update({key: None for key in missing})
        missing = {}
    if missing:
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            futures = {key: pool.submit(fetcher, *point) for key, point in missing.items()}
        for key, future in futures.items():
            try:
                months = future.result()
            except ClimateError:
                out[key] = None
                continue
            months = with_avg(months)
            _keep(conn, key, months, now)
            out[key] = {"months": months, "fetched_at": now.isoformat()}
    return [out.get(key) for key in keys]


def monthly(conn, lat, lon, fetcher=None, now=None):
    got = many(conn, [(lat, lon)], fetcher, now)[0]
    if not got:
        raise ClimateError("The climate source could not be reached.")
    return got


if __name__ == "__main__":
    import sys
    from . import db
    conn = db.connect()
    db.create_schema(conn)      # harmless when the tables exist; lets this run before the new version has started once
    names = [a for a in sys.argv[1:] if not a.startswith("--")]
    where = "airport_type IS NOT NULL AND intl = 1 OR is_destination = 1" if "--all" in sys.argv else "is_destination = 1"
    rows = conn.execute(f"SELECT name, lat, lon FROM places WHERE {where}").fetchall() if ("--warm" in sys.argv or "--all" in sys.argv) else \
        [r for r in (conn.execute("SELECT name, lat, lon FROM places WHERE lower(name) = lower(?)", (n,)).fetchone() for n in names) if r]
    answers = many(conn, [(r["lat"], r["lon"]) for r in rows])
    for r, a in zip(rows, answers):
        print(r["name"], "ok" if a else "no answer")
