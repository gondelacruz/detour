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

from . import ai_content, geo, live
from . import places as finder

KINDS = {"restaurant", "cafe", "bar", "sight", "museum", "nature", "beach", "shopping", "activity", "neighbourhood"}
KEEP_DAYS = 14
CACHE = "spots2|"       # spots| answers could hold a "no places" for a food search, from before food searches fell back to Maps

# Eating and drinking, in English and Spanish: a search with these and a city ("restaurants in A Coruña") is for places, and Google
# Maps can answer it without the model (when the model fails, says no, or cannot be asked)
FOOD = re.compile(r"\b(restaurants?|restaurantes?|caf[eé]s?|coffee(?: shops?)?|cafeter[ií]as?|bars?|pubs?|tapas|pintxos|brunch|breakfasts?|"
                  r"lunch|dinners?|food|eat(?:ing)?|comer|cenar|pizzas?|pizzerias?|sushi|ramen|seafood|marisquer[ií]as?|bak(?:ery|eries)|"
                  r"panader[ií]as?|wine bars?|cocktails?|ice cream|helader[ií]as?|steak ?houses?|asadors?|bistros?|street food|vegan|vegetarian)\b", re.I)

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


# Sights and things to do: a search with these and a city ("things to do in Dubai", "museums Paris") is for places too
SIGHTS = re.compile(r"\b(attractions?|things to do|what to do|what to see|places to (?:visit|see|go)|sights?|sightseeing|landmarks?|"
                    r"museums?|galler(?:y|ies)|parks?|gardens?|beach(?:es)?|viewpoints?|views?|markets?|souks?|malls?|shopping|"
                    r"nightlife|clubs?|theme parks?|water parks?|activities|tours?|day trips?|hikes?|hiking|temples?|mosques?|"
                    r"churches|cathedrals?|castles?|palaces?|monuments?|qu[eé] hacer|qu[eé] ver|atracciones|museos?|playas?)\b", re.I)
# Words of a trip, not of places in a town ("a beach holiday in March", "cheap beach week"): those stay Explore's trips
TRIP_WORDS = re.compile(r"\b(holidays?|vacations?|trips?|getaways?|escapes?|breaks?|weeks?|weekends?|days|nights|honeymoon|"
                        r"january|february|march|april|may|june|july|august|september|october|november|december|"
                        r"spring|summer|autumn|fall|winter|warm|sunny|cheap flights?|destinations?|countries|country)\b", re.I)
GENERIC_SIGHTS = {"attractions", "attraction", "things to do", "what to do", "what to see", "places to visit", "places to see", "places to go",
                  "sights", "sight", "sightseeing", "landmarks", "landmark", "activities", "qué hacer", "que hacer", "qué ver", "que ver", "atracciones"}


def place_search(text):
    """(what to look for on Google Maps, the city, food?) for a search for places in a city, by its words alone: "restaurants in
    A Coruña", "best coffee Lisbon", "things to do in Dubai", "museums Paris". None when the words are not that or name no city."""
    asked = food_search(text)
    if asked:
        return (*asked, True)
    text = re.sub(r"\s+", " ", text or "").strip()[:200]
    found = [m.group(0) for m in SIGHTS.finditer(text)]
    if not found or TRIP_WORDS.search(text):
        return None
    m = re.search(r"\b(?:in|en|near|around|at|close to|cerca de)\s+(.+)$", text, re.I)
    if not m and not any(w.lower() in GENERIC_SIGHTS for w in found):
        return None          # "beaches Algarve" could be a trip; "beaches in the Algarve" and "things to do Dubai" are places
    place = m.group(1) if m else SIGHTS.sub(" ", text)
    place = re.sub(r"\b(best|good|great|cheap|free|top|fun|must see|some|the best|mejores?|de|del|for|to|the|in|en)\b", " ", place, flags=re.I)
    place = re.sub(r"\s+", " ", re.sub(r"[^\w\s'’-]", " ", place)).strip()
    if len(place) < 2:
        return None
    words = [w.lower() for w in found]
    want = "tourist attractions" if all(w in GENERIC_SIGHTS for w in words) else " ".join(dict.fromkeys(w for w in words if w not in GENERIC_SIGHTS))
    return want, place, False


def food_search(text):
    """(what to eat or drink, the city) for a search like "restaurants in A Coruña", "best coffee Lisbon", "tapas en Sevilla";
    None when the words are not about food or name no city."""
    text = re.sub(r"\s+", " ", text or "").strip()[:200]
    found = [m.group(0) for m in FOOD.finditer(text)]
    if not found:
        return None
    m = re.search(r"\b(?:in|en|near|around|at|close to|cerca de)\s+(.+)$", text, re.I)
    place = m.group(1) if m else FOOD.sub(" ", text)
    place = re.sub(r"\b(best|good|great|cheap|top|where to|places to|places|some|the best|mejores?|buen[oa]s?|baratos?|de|del|for|to)\b", " ", place, flags=re.I)
    place = re.sub(r"[^\w\s'’-]", " ", place)
    place = re.sub(r"\s+", " ", place).strip()
    if len(place) < 2:
        return None
    generic = {"eat", "eating", "comer", "cenar", "food", "lunch", "dinner", "dinners"}
    want = " ".join(dict.fromkeys(w.lower() for w in found if w.lower() not in generic)) or "restaurants"
    return want, place


def from_maps_only(conn, text, allow=None):
    """A search for places answered by Google Maps alone, with no model: the city found by name, the listings near its centre. None
    when the words are not a search for places in a city or Maps cannot be asked."""
    asked = place_search(text)
    if not asked:
        return None
    want, place, food = asked
    try:
        where = geo.city(conn, place)
    except geo.GeoError:
        where = {"found": False}
    # no coordinates for the town: Google Maps is asked by its name instead, and finds it itself
    name = where["name"] if where.get("found") else geo.heading(place)
    said = {"city": name, "centre": (where["lat"], where["lon"]) if where.get("found") else None, "maps_query": want, "title": want, "spots": [],
            "food": food}
    try:
        spots = _from_maps(conn, said, allow)
    except (live.LiveError, finder.Refused):
        return None
    if not spots:
        return None
    title = "Things to do" if want == "tourist attractions" else want[:1].upper() + want[1:]
    return {"places": True, "title": f"{title} in {name}", "city": name, "country": "", "food": food,
            "spots": spots, "from_maps": True}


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


def _kind_of(category, food):
    """Detour's kind for a Google Maps category ("Seafood restaurant" is a restaurant, "Art museum" a museum)."""
    c = category.lower()
    for kind, words in (("cafe", r"caf|coffee|bakery|brunch|tea house"), ("bar", r"\bbar\b|pub|wine|cocktail|night ?club|lounge"),
                        ("restaurant", r"restaurant|diner|bistro|grill|eatery|steak|pizz|sushi|food"), ("museum", r"museum|galler|exhibit|aquarium"),
                        ("beach", r"beach"), ("nature", r"park|garden|nature|reserve|desert|mountain|lake|zoo|trail|viewpoint|lookout"),
                        ("shopping", r"mall|market|souk|shop|store|bazaar|outlet"), ("activity", r"tour|amusement|theme|water park|attraction|activity|ski|dive")):
        if re.search(words, c):
            return kind
    return "restaurant" if food else "sight"


def _from_maps(conn, said, allow):
    """Real listings for a food search: Google Maps through places.restaurants, each with what the model said about it if it named it."""
    answer = finder.restaurants(conn, said["city"], said["centre"], said["maps_query"] or said["title"], allow=allow, food=said.get("food", True))
    why = {s["name"].lower(): s["why"] for s in said["spots"]}
    out = []
    for r in answer.get("results") or []:
        kind = _kind_of(r.get("category") or "", said.get("food", True))
        out.append({"name": r["name"], "kind": kind, "area": r.get("address") or "", "why": why.get(r["name"].lower()) or r.get("snippet") or r.get("category") or "",
                    "rating": r.get("rating"), "reviews": r.get("reviews"), "price": r.get("price") or "", "photo": r.get("photo") or "",
                    "maps_url": r.get("maps_url") or "", "lat": r.get("lat"), "lon": r.get("lon"), "place_id": r.get("place_id") or ""})
    return out


def kept(conn, text, now=None):
    """The answer already given for these words in the last 14 days, or None."""
    now = now or datetime.now(timezone.utc)
    key = CACHE + _words(text)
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
    key = CACHE + _words(text)
    remembered = kept(conn, text, now)
    if remembered is not None:
        return remembered
    kwargs = {"timeout": 30, "system": SYSTEM, "max_tokens": 3000, "model_name": ai_content.chat_model()}
    if call is None:
        kwargs["effort"] = "low"
    try:
        data = ai_content.extract_json((call or ai_content.anthropic_call)([{"role": "user", "content": f"The search: {text[:200]}"}], **kwargs))
    except (ai_content.AiError, ValueError, TypeError, AttributeError, json.JSONDecodeError) as err:
        data = None
        failed = "The AI is not set up on this server yet." if isinstance(err, ai_content.NotConfigured) else "Couldn't look for places just now."
    said = clean(data) if data is not None else {"places": False}
    if not said["places"]:
        # the model failed, or said this is not for places: a food search still gets Google Maps' listings
        out = from_maps_only(conn, text, allow)
        if out is None:
            if data is None:
                raise NoSpots(failed)
            if food_search(text):
                return said          # not kept: a food search that found nothing is asked again next time
            out = said
    else:
        spots, from_maps = said["spots"], False
        if said["food"]:          # with no centre, Google finds the town by name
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
