"""Where a place is: OpenStreetMap's Nominatim, asked by the server and remembered.

The page used to ask Nominatim itself, straight from each visitor's browser. Its usage policy
(https://operations.osmfoundation.org/policies/nominatim/) allows one request a second for the whole application, wants a
User-Agent that says who is asking, and wants answers kept instead of asked again. So the page now asks Detour, and Detour:

  - looks in its own table first (geo_cache), for a found place and for one that was not found,
  - asks Nominatim for the rest, one at a time and at least a second apart, however many visitors there are,
  - sends a User-Agent of its own (set DETOUR_GEO_CONTACT to an e-mail address or a site, as the policy asks),
  - only keeps an answer that lies close to the city the page named, so a name that exists in another country can never
    land on the map.

Settings (environment variables):
  DETOUR_GEO_CONTACT   how OpenStreetMap can reach whoever runs this (an e-mail address or a web address). Sent in the User-Agent.
  DETOUR_GEO_URL       another Nominatim server (a paid or self-hosted one), same API. Default: the public one.
"""
import json
import math
import re
import os
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

PUBLIC_URL = "https://nominatim.openstreetmap.org/search"
GAP_SECONDS = 1.05           # between two requests to the public service (its rule is one a second)
MAX_WAITING = 8              # visitors queued for their turn; more than this get "busy" instead of a long wait
KEEP_FOUND_DAYS = 180        # a place does not move
KEEP_MISSED_DAYS = 14        # a miss may be the wording; try again later
NEAR_KM, WIDE_KM = 60, 140   # how far from the city centre an answer may be (a day trip gets the wide one)
NEAR_SPAN, WIDE_SPAN = 0.45, 1.2   # degrees of latitude either side of the centre that Nominatim is told to look in

_gate = threading.Lock()          # held while a request to Nominatim is being made or waited for
_count = threading.Lock()         # guards the number of visitors waiting
_state = {"last": 0.0, "waiting": 0}


class GeoError(Exception):
    """A reason a place could not be looked up. `code` is what the page reacts to."""
    code = "upstream"

    def __init__(self, message, code=None):
        super().__init__(message)
        self.message = message
        if code:
            self.code = code


def user_agent():
    contact = os.environ.get("DETOUR_GEO_CONTACT", "").strip()
    return f"Detour-trip-planner/1.0 ({contact})" if contact else "Detour-trip-planner/1.0"


def _ssl_context():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def km_between(a, b):
    rad = math.radians
    h = math.sin(rad(b[0] - a[0]) / 2) ** 2 + math.cos(rad(a[0])) * math.cos(rad(b[0])) * math.sin(rad(b[1] - a[1]) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def viewbox(centre, wide):
    """left,top,right,bottom of the box Nominatim is told to look in."""
    span = WIDE_SPAN if wide else NEAR_SPAN
    lon_span = span / max(0.2, math.cos(math.radians(centre[0])))
    return f"{centre[1] - lon_span:.5f},{centre[0] + span:.5f},{centre[1] + lon_span:.5f},{centre[0] - span:.5f}"


def cache_key(query, centre, wide):
    words = " ".join(query.lower().split())
    return f"{words}|{centre[0]:.2f},{centre[1]:.2f}|{'w' if wide else 'n'}"


def fetch(query, centre, wide, timeout=15):
    """One request to Nominatim. Returns the decoded list, or raises GeoError."""
    params = {"format": "jsonv2", "limit": "1", "bounded": "1", "accept-language": "en", "q": query,
              "viewbox": viewbox(centre, wide)}
    url = f"{os.environ.get('DETOUR_GEO_URL') or PUBLIC_URL}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={"User-Agent": user_agent(), "Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout, context=_ssl_context()) as response:
            rows = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        raise GeoError(f"The map service answered {err.code}.")
    except (urllib.error.URLError, OSError, ValueError):
        raise GeoError("The map service could not be reached.")
    return rows if isinstance(rows, list) else []


def _recent(row, now):
    days = KEEP_FOUND_DAYS if row["lat"] is not None else KEEP_MISSED_DAYS
    try:
        asked = datetime.fromisoformat(row["asked_at"])
    except ValueError:
        return False
    return now - asked < timedelta(days=days)


def _cached(conn, key, now):
    """The remembered answer for a key, or None when there is none or it is old."""
    row = conn.execute("SELECT lat, lon, asked_at FROM geo_cache WHERE key = ?", (key,)).fetchone()
    if not row or not _recent(row, now):
        return None
    if row["lat"] is None:
        return {"found": False, "cached": True}
    return {"found": True, "lat": row["lat"], "lon": row["lon"], "cached": True}


def lookup(conn, query, centre, wide=False, fetcher=None, sleeper=time.sleep, clock=time.monotonic, now=None):
    """The position of `query` near `centre` (lat, lon). Returns {"found": bool, "lat", "lon", "cached": bool}.
    Raises GeoError (code busy when too many are waiting, upstream when Nominatim cannot be reached or refuses)."""
    now = now or datetime.now(timezone.utc)
    key = cache_key(query, centre, wide)
    remembered = _cached(conn, key, now)
    if remembered:
        return remembered

    with _Turn(sleeper, clock) as turn:
        remembered = _cached(conn, key, now)      # another visitor may have asked the same while this one waited
        if remembered:
            return remembered
        turn.asked = True
        rows = (fetcher or fetch)(query, centre, wide)
    hit = rows[0] if rows else None
    point = None
    try:
        if hit:
            point = (float(hit["lat"]), float(hit["lon"]))
    except (KeyError, TypeError, ValueError):
        point = None
    if point and not (-90 <= point[0] <= 90 and -180 <= point[1] <= 180):
        point = None
    if point and km_between(centre, point) > (WIDE_KM if wide else NEAR_KM):
        point = None
    lat, lon = (round(point[0], 5), round(point[1], 5)) if point else (None, None)
    conn.execute("INSERT INTO geo_cache (key, lat, lon, asked_at) VALUES (?, ?, ?, ?) "
                 "ON CONFLICT (key) DO UPDATE SET lat = excluded.lat, lon = excluded.lon, asked_at = excluded.asked_at",
                 (key, lat, lon, now.isoformat()))
    conn.commit()
    if point is None:
        return {"found": False, "cached": False}
    return {"found": True, "lat": lat, "lon": lon, "cached": False}


class _Turn:
    """Waits for this request's turn: one at a time, at least GAP_SECONDS after the one before."""

    def __init__(self, sleeper, clock):
        self.sleeper, self.clock = sleeper, clock
        self.asked = False       # set once a request goes out; only then does the next one have to wait

    def __enter__(self):
        with _count:
            if _state["waiting"] >= MAX_WAITING:
                raise GeoError("The map is busy. Try again in a moment.", "busy")
            _state["waiting"] += 1
        _gate.acquire()
        try:
            wait = _state["last"] + GAP_SECONDS - self.clock()
            if wait > 0:
                self.sleeper(wait)
        except BaseException:
            self._leave()
            raise
        return self

    def _leave(self):
        with _count:
            _state["waiting"] -= 1
        _gate.release()

    def __exit__(self, *exc):
        if self.asked:
            _state["last"] = self.clock()
        self._leave()
        return False


def heading(name):
    """A typed town as a heading: "a coruña" is A Coruña, "san sebastián" San Sebastián (de, del, la... kept small inside a name)."""
    words = " ".join(str(name or "").split())[:80]
    return " ".join(w if i and w.lower() in ("de", "del", "la", "le", "di", "da", "do", "of", "upon") else w[:1].upper() + w[1:]
                    for i, w in enumerate(words.split()))


def city(conn, name, fetcher=None, sleeper=time.sleep, clock=time.monotonic, now=None):
    """Where a town or city is, anywhere: {found, lat, lon, name, cached}. Detour's own places first (accents and a leading article
    such as A or La ignored), else OpenStreetMap once (A Coruña, a town Detour does not keep), remembered like lookup's answers."""
    from .airports import fold
    words = heading(name)
    if len(words) < 2:
        return {"found": False, "cached": True}
    plain = fold(words)
    bare = re.sub(r"^(a|la|el|le|les|los|las|o|os|the|il|lo)\s+", "", plain)
    for n in dict.fromkeys([plain, bare]):
        row = conn.execute("SELECT name, lat, lon FROM places WHERE kind = 'city' AND norm = ? AND lat IS NOT NULL "
                           "ORDER BY is_destination DESC, intl DESC LIMIT 1", (n,)).fetchone()
        if row:
            return {"found": True, "lat": row["lat"], "lon": row["lon"], "name": row["name"], "cached": True}
    now = now or datetime.now(timezone.utc)
    key = f"city|{plain}"
    remembered = _cached(conn, key, now)
    if remembered:
        return {**remembered, "name": words} if remembered["found"] else remembered
    with _Turn(sleeper, clock) as turn:
        remembered = _cached(conn, key, now)
        if remembered:
            return {**remembered, "name": words} if remembered["found"] else remembered
        turn.asked = True
        rows = (fetcher or fetch_city)(words)
    point = None
    try:
        hit = rows[0] if rows else None
        point = (round(float(hit["lat"]), 5), round(float(hit["lon"]), 5)) if hit else None
    except (KeyError, TypeError, ValueError):
        point = None
    conn.execute("INSERT INTO geo_cache (key, lat, lon, asked_at) VALUES (?, ?, ?, ?) "
                 "ON CONFLICT (key) DO UPDATE SET lat = excluded.lat, lon = excluded.lon, asked_at = excluded.asked_at",
                 (key, point[0] if point else None, point[1] if point else None, now.isoformat()))
    conn.commit()
    if not point:
        return {"found": False, "cached": False}
    return {"found": True, "lat": point[0], "lon": point[1], "name": words, "cached": False}


def fetch_city(name, timeout=15):
    """One request to Nominatim for a settlement by name, anywhere."""
    params = {"format": "jsonv2", "limit": "1", "accept-language": "en", "q": name, "featureType": "settlement"}
    url = f"{os.environ.get('DETOUR_GEO_URL') or PUBLIC_URL}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={"User-Agent": user_agent(), "Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=timeout, context=_ssl_context()) as response:
            rows = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        raise GeoError(f"The map service answered {err.code}.")
    except (urllib.error.URLError, OSError, ValueError):
        raise GeoError("The map service could not be reached.")
    return rows if isinstance(rows, list) else []
