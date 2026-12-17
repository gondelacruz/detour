"""Live flight prices: Google Flights through SerpApi (https://serpapi.com/google-flights-api).

Detour's cached prices (Aviasales Data API) are only good for ranking many places. For one trip with exact dates this
module asks for the real prices, airlines, times and stops. One search per route and dates, always for ONE adult (the
documentation does not say whether `price` is per person or for everyone, so the page multiplies), kept 15 minutes.

Settings (environment variables):
  SERPAPI_KEY             the SerpApi key. Without it live prices are off and the page falls back to the cached fare.
  SERPAPI_MONTHLY_LIMIT   searches Detour may pay for in a calendar month (default 240, under the free plan's 250).
  SERPAPI_CACHE_MINUTES   how long a result is reused (default 15).
  SERPAPI_DEEP_SEARCH     1 (default) matches what Google Flights shows in a browser but is slower; 0 is faster.
"""
import json
import os
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timezone

ENDPOINT = "https://serpapi.com/search.json"
MAX_OPTIONS = 12
_cache = {}   # (origin ids, destination ids, depart, return) -> (time, result)


class LiveError(Exception):
    """A reason live prices could not be had. `code` is what the page reacts to."""
    code = "upstream"

    def __init__(self, message):
        super().__init__(message)
        self.message = message


class NotConfigured(LiveError):
    code = "not_configured"


class OverBudget(LiveError):
    code = "budget"


class Upstream(LiveError):
    code = "upstream"


def configured():
    return bool(os.environ.get("SERPAPI_KEY"))


def _ssl_context():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def fetch(params, timeout=55):
    """One SerpApi request. Returns the decoded JSON, or raises Upstream. The key never appears in an error."""
    key = os.environ.get("SERPAPI_KEY", "")
    url = f"{ENDPOINT}?{urllib.parse.urlencode({**params, 'api_key': key})}"
    try:
        with urllib.request.urlopen(url, timeout=timeout, context=_ssl_context()) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", "replace")
        try:
            message = json.loads(body).get("error") or body
        except ValueError:
            message = body
        raise Upstream(f"SerpApi answered {err.code}: {str(message)[:200]}".replace(key, "***") if key else str(message)[:200])
    except (urllib.error.URLError, OSError, ValueError) as err:
        raise Upstream(f"Could not reach SerpApi: {str(err)[:120]}".replace(key, "***") if key else "Could not reach SerpApi")


# ---- reading an answer ----

def _clock(text):
    """'2026-12-23 08:15' -> a naive datetime (local time at the airport, which is all the page shows)."""
    return datetime.strptime(str(text)[:16], "%Y-%m-%d %H:%M")


def _minutes_from(day_start, text):
    return int((_clock(text) - day_start).total_seconds() // 60)


def _option(raw, from_best):
    flights = raw.get("flights") or []
    if not flights or not isinstance(raw.get("price"), (int, float)):
        return None
    try:
        first = _clock(flights[0]["departure_airport"]["time"])
        day_start = first.replace(hour=0, minute=0)
        layovers = raw.get("layovers") or []
        segments = []
        for i, seg in enumerate(flights):
            segments.append({
                "from": seg["departure_airport"].get("id"), "from_name": seg["departure_airport"].get("name"),
                "to": seg["arrival_airport"].get("id"), "to_name": seg["arrival_airport"].get("name"),
                "depart": _minutes_from(day_start, seg["departure_airport"]["time"]),
                "arrive": _minutes_from(day_start, seg["arrival_airport"]["time"]),
                "number": seg.get("flight_number") or "", "airline": seg.get("airline") or "", "logo": seg.get("airline_logo") or "",
                "length": int(seg.get("duration") or 0),
                "layover": int(layovers[i].get("duration") or 0) if i < len(layovers) else 0,
            })
    except (KeyError, ValueError, TypeError, AttributeError):
        return None
    airlines = []
    for seg in segments:
        if seg["airline"] and seg["airline"] not in airlines:
            airlines.append(seg["airline"])
    details = []
    for seg in flights:
        for text in [seg.get("travel_class"), seg.get("airplane"), seg.get("legroom")] + list(seg.get("extensions") or []):
            if text and str(text) not in details and not str(text).lower().startswith("carbon emissions"):
                details.append(str(text))
    emissions = (raw.get("carbon_emissions") or {}).get("this_flight")
    total = int(raw.get("total_duration") or (segments[-1]["arrive"] - segments[0]["depart"]))
    return {
        "price": round(raw["price"]),
        "carrier": " + ".join(airlines[:2]) if airlines else "Airline not given",
        "airlines": airlines,
        "stops": max(0, len(segments) - 1),
        "minutes": total,
        "depart": segments[0]["depart"],
        "arrive": segments[-1]["arrive"],
        "hubs": [s["to"] for s in segments[:-1]],
        "segments": segments,
        "co2_kg": round(emissions / 1000) if isinstance(emissions, (int, float)) else None,
        "details": details[:8],
        "best": from_best,
    }


def parse(payload):
    """SerpApi's answer as {options, insights}. An answer with no flights gives an empty list, not an error."""
    if not isinstance(payload, dict):
        raise Upstream("SerpApi sent something unexpected")
    options = []
    for group, from_best in (("best_flights", True), ("other_flights", False)):
        for raw in payload.get(group) or []:
            option = _option(raw, from_best)
            if option:
                options.append(option)
    if not options and payload.get("error"):
        message = str(payload["error"])
        if "no results" in message.lower() or "hasn't returned any results" in message.lower():
            return {"options": [], "insights": None, "google_url": None}
        raise Upstream(f"SerpApi: {message[:200]}")
    seen, unique = set(), []
    for o in options:
        key = (o["price"], tuple(s["number"] for s in o["segments"]), o["depart"])
        if key not in seen:
            seen.add(key)
            unique.append(o)
    raw = payload.get("price_insights") or {}
    typical = raw.get("typical_price_range") or []
    insights = None
    if raw:
        history = [(int(h[0]), float(h[1])) for h in raw.get("price_history") or []
                   if isinstance(h, (list, tuple)) and len(h) == 2 and all(isinstance(v, (int, float)) for v in h)]
        insights = {"level": raw.get("price_level"), "lowest": raw.get("lowest_price"),
                    "typical_low": typical[0] if len(typical) > 1 else None,
                    "typical_high": typical[1] if len(typical) > 1 else None,
                    "history": history}
    url = (payload.get("search_metadata") or {}).get("google_flights_url")
    # `more` keeps the rest (a flight looked up by its number can be far down the list, such as a pricier connection)
    return {"options": unique[:MAX_OPTIONS], "more": unique[MAX_OPTIONS:], "insights": insights,
            "google_url": url if isinstance(url, str) else None}


# ---- the budget ----

def spent_this_month(conn, today=None):
    month = (today or date.today()).strftime("%Y-%m")
    row = conn.execute("SELECT COALESCE(SUM(searches), 0) AS n FROM live_usage WHERE day LIKE ?", (month + "-%",)).fetchone()
    return int(row["n"])


def monthly_limit():
    try:
        return int(os.environ.get("SERPAPI_MONTHLY_LIMIT", "240"))
    except ValueError:
        return 240


def record_search(conn, today=None):
    day = (today or date.today()).isoformat()
    conn.execute("INSERT INTO live_usage (day, searches) VALUES (?, 1) "
                 "ON CONFLICT (day) DO UPDATE SET searches = live_usage.searches + 1", (day,))
    conn.commit()


# ---- the search ----

def search(conn, origin_ids, dest_ids, depart, ret=None, now=None, fetcher=None, return_hours=None, airlines=None):
    """Live options for one route and dates, for one adult, in euros. `depart` and `ret` are dates.
    `return_hours` (from, to), whole hours 0-24, keeps only round trips whose flight back leaves in those hours.
    `airlines` (two-letter codes, comma separated) keeps only flights of those airlines.
    Raises NotConfigured, OverBudget or Upstream. Returns the parsed answer plus checked_at, cached and spent."""
    if not configured() and fetcher is None:
        raise NotConfigured("Live prices are not set up on this server yet.")
    now = now or time.time()
    if return_hours is not None and (not ret or tuple(return_hours) == (0, 24)):
        return_hours = None
    key = (origin_ids, dest_ids, depart.isoformat(), ret.isoformat() if ret else None, tuple(return_hours or ()), airlines or "")
    ttl = 60 * float(os.environ.get("SERPAPI_CACHE_MINUTES", "15"))
    hit = _cache.get(key)
    if hit and now - hit[0] < ttl:
        return {**hit[1], "cached": True}
    if spent_this_month(conn) >= monthly_limit():
        raise OverBudget("Live prices are paused until next month to stay inside the search budget.")
    params = {"engine": "google_flights", "departure_id": origin_ids, "arrival_id": dest_ids,
              "outbound_date": depart.isoformat(), "type": 1 if ret else 2, "currency": "EUR", "hl": "en",
              "adults": 1, "deep_search": "true" if os.environ.get("SERPAPI_DEEP_SEARCH", "1") != "0" else "false"}
    if ret:
        params["return_date"] = ret.isoformat()
    if airlines:
        params["include_airlines"] = airlines
    if return_hours:
        # Google Flights takes the hours a flight may leave in as "from,to" (0-23); 24 means "until the end of the day"
        params["return_times"] = f"{int(return_hours[0])},{min(23, int(return_hours[1]))}"
    payload = (fetcher or fetch)(params)
    result = parse(payload)
    record_search(conn)
    # Nothing for a city's several airports: once more with only the main one of each end (one airport Google does not
    # know empties the whole search)
    if not result["options"] and ("," in origin_ids or "," in dest_ids) and spent_this_month(conn) < monthly_limit():
        payload = (fetcher or fetch)({**params, "departure_id": origin_ids.split(",")[0], "arrival_id": dest_ids.split(",")[0]})
        result = parse(payload)
        record_search(conn)
    result = {**result, "checked_at": datetime.fromtimestamp(now, timezone.utc).replace(microsecond=0).isoformat(),
              "cached": False}
    _cache[key] = (now, result)
    return result


def search_many(conn, jobs, fetcher=None, workers=6, now=None):
    """Several searches side by side: jobs is [(origin_ids, dest_ids, depart, ret)]. Returns one entry per job, in order: the answer
    search() would give, or the LiveError it would raise. The cache and the budget are read and written here, on this thread; only
    the requests to the search service run in the workers (the database is never used in them)."""
    from concurrent.futures import ThreadPoolExecutor
    if not configured() and fetcher is None:
        return [NotConfigured("Live prices are not set up on this server yet.") for _ in jobs]
    now = now or time.time()
    ttl = 60 * float(os.environ.get("SERPAPI_CACHE_MINUTES", "15"))
    out = [None] * len(jobs)
    todo = []
    for i, (o, d, depart, ret) in enumerate(jobs):
        key = (o, d, depart.isoformat(), ret.isoformat() if ret else None, ())
        hit = _cache.get(key)
        if hit and now - hit[0] < ttl:
            out[i] = {**hit[1], "cached": True}
        else:
            todo.append((i, key, o, d, depart, ret))
    room = monthly_limit() - spent_this_month(conn)
    for n, job in enumerate(todo):
        if n >= room:
            out[job[0]] = OverBudget("Live prices are paused until next month to stay inside the search budget.")
    todo = [j for n, j in enumerate(todo) if n < room]
    deep = "true" if os.environ.get("SERPAPI_DEEP_SEARCH", "1") != "0" else "false"

    def one(job):
        _, _, o, d, depart, ret = job
        params = {"engine": "google_flights", "departure_id": o, "arrival_id": d, "outbound_date": depart.isoformat(),
                  "type": 1 if ret else 2, "currency": "EUR", "hl": "en", "adults": 1, "deep_search": deep}
        if ret:
            params["return_date"] = ret.isoformat()
        return (fetcher or fetch)(params)

    if todo:
        with ThreadPoolExecutor(max_workers=max(1, min(workers, len(todo)))) as pool:
            futures = [(job, pool.submit(one, job)) for job in todo]
        for job, future in futures:
            i, key = job[0], job[1]
            try:
                result = parse(future.result())
            except LiveError as err:
                out[i] = err
                continue
            except Exception as err:          # a network error the fetcher did not wrap
                out[i] = Upstream(f"The live search failed ({err}).")
                continue
            record_search(conn)
            result = {**result, "checked_at": datetime.fromtimestamp(now, timezone.utc).replace(microsecond=0).isoformat(), "cached": False}
            _cache[key] = (now, result)
            out[i] = result
    return out

