"""Explore's search for places, not trips: "tapas in Madrid", "rooftop bars Lisbon", "museums in Paris", "Sagrada Familia".

The model first says whether the search is for places inside a city at all (a country, a city alone or a kind of trip is not; those
are Explore's trips). When it is, it names the city and a handful of real places. For food and drink, the places come from Google
Maps instead (places.restaurants: real listings, with their rating, price and photo) when the server has SerpApi set up and the
month's searches allow; otherwise the model's own list is used. Answers are kept 14 days for the same words.
"""
import json
import re
from collections import OrderedDict
from datetime import datetime, timedelta, timezone

from . import ai_content, live
from . import places as finder

KINDS = {"restaurant", "cafe", "bar", "sight", "museum", "nature", "beach", "shopping", "activity", "neighbourhood"}
KEEP_DAYS = 14

SYSTEM = """You help the search bar of a travel app. Decide whether the search asks for particular places to go INSIDE a city or area (restaurants, cafés, bars, a dish to eat, markets, shops, museums, sights, viewpoints, beaches, things to do, or one named attraction) rather than for a trip or a destination. Reply with ONE JSON object and nothing else:
{"places": true, "title": "...", "city": "...", "country": "...", "lat": 0.0, "lon": 0.0, "food": false, "maps_query": "...", "spots": [{"name": "...", "kind": "...", "area": "...", "why": "..."}]}
- "places": false for a country or a city on its own ("Barcelona", "Thailand"), a kind of trip ("safari in Africa", "a warm place in March", "cheap beach week", "skiing in February") or anything about where to travel. Then send only {"places": false}.
- "places": true for searches like "tapas in Madrid", "best ramen Tokyo", "museums in Paris", "rooftop bars Lisbon", "Sagrada Familia", "things to do in Rome", "where to eat in Porto", "brunch Copenhagen".
- "title": a short heading for what was found ("Tapas in Madrid", "Sagrada Família and around").
- "city" and "country": where the places are (for a named attraction, its city); "lat" and "lon": that city's centre.
- "food": true when it is about eating or drinking. "maps_query": what to type into Google Maps in that city to find them ("tapas bar", "ramen", "rooftop bar"), two or three words.
- "spots": six to ten real, well-known places that answer it; for one named attraction, that place first and then three to five worth pairing with it close by. "kind": one of restaurant, cafe, bar, sight, museum, nature, beach, shopping, activity, neighbourhood. "area": its neighbourhood. "why": one concrete line on why it is worth it (a dish, a view, the price, the feel), no hype.
Leave out any place you are not sure exists."""

_kept = OrderedDict()


class NoSpots(Exception):
    """The model could not be asked, or did not answer."""


def _plain(v, n):
    return re.sub(r"\s+", " ", v if isinstance(v, str) else "").strip()[:n]


def _number(v, lo, hi):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return x if lo <= x <= hi else None


def _words(text):
    return re.sub(r"\s+", " ", (text or "").lower()).strip()[:200]


def clean(data):
    """What the model said, checked: {places: False} or {places, title, city, country, centre, food, maps_query, spots}."""
    if not isinstance(data, dict) or data.get("places") is not True:
        return {"places": False}
    lat, lon = _number(data.get("lat"), -90, 90), _number(data.get("lon"), -180, 180)
    spots, seen = [], set()
    for s in data.get("spots") or []:
        if not isinstance(s, dict):
            continue
        name = _plain(s.get("name"), 80)
        if not name or name.lower() in seen:
            continue
        seen.add(name.lower())
        kind = _plain(s.get("kind"), 20).lower()
        spots.append({"name": name, "kind": kind if kind in KINDS else "sight", "area": _plain(s.get("area"), 60), "why": _plain(s.get("why"), 160)})
    city = _plain(data.get("city"), 80)
    if not city or not spots:
        return {"places": False}
    return {"places": True, "title": _plain(data.get("title"), 80) or city, "city": city, "country": _plain(data.get("country"), 60),
            "centre": (lat, lon) if lat is not None and lon is not None else None, "food": data.get("food") is True,
            "maps_query": _plain(data.get("maps_query"), 60), "spots": spots[:10]}


def _from_maps(conn, said, allow):
    """Real listings for a food search: Google Maps through places.restaurants, each with what the model said about it if it named it."""
    answer = finder.restaurants(conn, said["city"], said["centre"], said["maps_query"] or said["title"], allow=allow)
    why = {s["name"].lower(): s["why"] for s in said["spots"]}
    out = []
    for r in answer.get("results") or []:
        kind = "cafe" if re.search(r"caf|coffee|bakery|brunch", r.get("category") or "", re.I) else \
            "bar" if re.search(r"\bbar\b|pub|wine|cocktail", r.get("category") or "", re.I) else "restaurant"
        out.append({"name": r["name"], "kind": kind, "area": r.get("address") or "", "why": why.get(r["name"].lower()) or r.get("snippet") or r.get("category") or "",
                    "rating": r.get("rating"), "reviews": r.get("reviews"), "price": r.get("price") or "", "photo": r.get("photo") or "",
                    "maps_url": r.get("maps_url") or "", "lat": r.get("lat"), "lon": r.get("lon")})
    return out


def kept(conn, text, now=None):
    """The answer already given for these words in the last 14 days, or None."""
    now = now or datetime.now(timezone.utc)
    key = "spots|" + _words(text)
    if key in _kept and now - _kept[key][0] < timedelta(days=KEEP_DAYS):
        return _kept[key][1]
    row = conn.execute("SELECT payload, fetched_at FROM place_cache WHERE key = ?", (key,)).fetchone()
    if row:
        try:
            if now - datetime.fromisoformat(row["fetched_at"]) < timedelta(days=KEEP_DAYS):
                return json.loads(row["payload"])
        except ValueError:
            pass
    return None


def answer(conn, text, allow=None, call=None, now=None):
    """{places: False} when the search is for trips; else {places: True, title, city, country, food, spots: [{name, kind, area, why,
    rating?, reviews?, price?, photo?, maps_url?, lat?, lon?}], from_maps}. NoSpots when the model cannot be asked."""
    now = now or datetime.now(timezone.utc)
    key = "spots|" + _words(text)
    remembered = kept(conn, text, now)
    if remembered is not None:
        return remembered
    kwargs = {"timeout": 30, "system": SYSTEM, "max_tokens": 1400, "model_name": ai_content.chat_model()}
    if call is None:
        kwargs["effort"] = "low"
    try:
        data = ai_content.extract_json((call or ai_content.anthropic_call)([{"role": "user", "content": f"The search: {text[:200]}"}], **kwargs))
    except ai_content.NotConfigured:
        raise NoSpots("The AI is not set up on this server yet.")
    except (ai_content.AiError, ValueError, TypeError, AttributeError, json.JSONDecodeError):
        raise NoSpots("Couldn't look for places just now.")
    said = clean(data)
    if not said["places"]:
        out = said
    else:
        spots, from_maps = said["spots"], False
        if said["food"] and said["centre"]:
            try:
                found = _from_maps(conn, said, allow)
                if found:
                    spots, from_maps = found, True
            except (live.LiveError, finder.Refused):
                pass        # the model's own list
        out = {"places": True, "title": said["title"], "city": said["city"], "country": said["country"], "food": said["food"],
               "spots": spots, "from_maps": from_maps}
    _kept[key] = (now, out)
    while len(_kept) > 500:
        _kept.popitem(last=False)
    finder._keep(conn, key, out, now)
    return out
