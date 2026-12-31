"""Real restaurants and real hotels for a city, from Google Maps and Google Hotels through SerpApi.

Names, addresses, ratings and prices come from the source and are shown as it gave them, with the day they were looked up.
Nothing here is written by an AI model (a model may only pick from these lists, never make an entry up).

One search costs one of SerpApi's monthly searches, the same pool the live flight prices use, so:
  - an answer is kept in the database (table place_cache) and reused: restaurants 21 days, hotels 2 days (prices move),
  - a search only happens when a person asks for it on the page,
  - places may use at most DETOUR_PLACES_MONTHLY_LIMIT searches a month (default 100), and never more than the whole
    monthly limit (SERPAPI_MONTHLY_LIMIT, see live.py), so flights always keep the rest,
  - how many one visitor can start an hour is limited by the caller (see app.py).

Settings (environment variables, on top of SERPAPI_KEY from live.py):
  DETOUR_PLACES_MONTHLY_LIMIT   searches for restaurants and hotels in a calendar month (default 100).
  DETOUR_PLACES_FOOD_DAYS       days a restaurant answer is kept (default 21).
  DETOUR_PLACES_HOTEL_HOURS     hours a hotel answer is kept (default 48).
  DETOUR_PLACE_PHOTOS_MONTHLY_LIMIT  of those, how many may look up the photo of one saved place (default 40); a photo is kept
                                90 days.
"""
import json
import os
import re
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import quote

from . import live
from .geo import km_between
from .itinerary import clean_photo
from .live import NotConfigured, OverBudget, Upstream

MAX_RESULTS = 20
NEAR_KM = 40                  # a restaurant or hotel further than this from the city centre is left out
FOOD_WORDS = re.compile(r"restaurant|cafe|café|coffee|bar\b|pub\b|food|bakery|brunch|breakfast|lunch|dinner|eat|pizza|burger|kebab|sushi|tapas|market|street", re.I)


class Refused(Exception):
    """The visitor asked for too many searches (the caller decides what too many is)."""
    message = "That is a lot of searches. Try again in a little while."


# ---- the budget ----

def monthly_limit():
    try:
        return max(0, int(os.environ.get("DETOUR_PLACES_MONTHLY_LIMIT", "100")))
    except ValueError:
        return 100


def spent_this_month(conn, today=None):
    month = (today or date.today()).strftime("%Y-%m")
    row = conn.execute("SELECT COALESCE(SUM(searches), 0) AS n FROM place_usage WHERE day LIKE ?", (month + "-%",)).fetchone()
    return int(row["n"])


def _record(conn, today=None):
    """Counts one search, here and in the pool that flights share."""
    day = (today or date.today()).isoformat()
    conn.execute("INSERT INTO place_usage (day, searches) VALUES (?, 1) "
                 "ON CONFLICT (day) DO UPDATE SET searches = place_usage.searches + 1", (day,))
    live.record_search(conn, today)           # commits


def budget(conn):
    """{used, limit, left}: this month's searches for places, and what is left before places or the whole pool run out."""
    used = spent_this_month(conn)
    left = max(0, min(monthly_limit() - used, live.monthly_limit() - live.spent_this_month(conn)))
    return {"used": used, "limit": monthly_limit(), "left": left}


# ---- the cache ----

def _ttl(kind):
    if kind == "photo":
        return timedelta(days=90)
    if kind == "hotels":
        try:
            return timedelta(hours=float(os.environ.get("DETOUR_PLACES_HOTEL_HOURS", "48")))
        except ValueError:
            return timedelta(hours=48)
    try:
        return timedelta(days=float(os.environ.get("DETOUR_PLACES_FOOD_DAYS", "21")))
    except ValueError:
        return timedelta(days=21)


def _kept(conn, key, kind, now):
    row = conn.execute("SELECT payload, fetched_at FROM place_cache WHERE key = ?", (key,)).fetchone()
    if not row:
        return None
    try:
        fetched = datetime.fromisoformat(row["fetched_at"])
        payload = json.loads(row["payload"])
    except ValueError:
        return None
    if now - fetched >= _ttl(kind) or not isinstance(payload, dict):
        return None
    return {**payload, "cached": True}


def _keep(conn, key, payload, now):
    conn.execute("INSERT INTO place_cache (key, payload, fetched_at) VALUES (?, ?, ?) "
                 "ON CONFLICT (key) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at",
                 (key, json.dumps(payload, separators=(",", ":")), now.isoformat()))
    conn.commit()


def _ask(conn, params, key, kind, parse, allow, now, fetcher):
    """The cached answer, or one search (if the budget and `allow` say so), parsed, counted and kept."""
    remembered = _kept(conn, key, kind, now)
    if remembered:
        return remembered
    if not live.configured() and fetcher is None:
        raise NotConfigured("Place search is not set up on this server yet.")
    if spent_this_month(conn) >= monthly_limit() or live.spent_this_month(conn) >= live.monthly_limit():
        raise OverBudget("Place search is paused until next month to stay inside the search budget.")
    if allow is not None and not allow():
        raise Refused()
    payload = (fetcher or live.fetch)(params)
    problem = payload.get("error") if isinstance(payload, dict) else None
    if problem and not re.search(r"hasn't returned any results|no results", str(problem), re.I):
        key_text = os.environ.get("SERPAPI_KEY", "")
        message = _text(str(problem), 160)
        raise Upstream(f"SerpApi said: {message.replace(key_text, '***') if key_text else message}")
    result = {**parse(payload), "fetched_at": now.replace(microsecond=0).isoformat(), "source": "Google, through SerpApi"}
    _record(conn)
    _keep(conn, key, result, now)
    return {**result, "cached": False}


# ---- reading answers ----

def _text(value, limit):
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", re.sub(r"[<>]", "", re.sub(r"[\x00-\x1f\x7f]", " ", value))).strip()[:limit]


def _number(value):
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        found = re.search(r"\d[\d,]*\.?\d*", value)
        if found:
            try:
                return float(found.group(0).replace(",", ""))
            except ValueError:
                return None
    return None


def _point(raw):
    gps = raw.get("gps_coordinates") if isinstance(raw, dict) else None
    if not isinstance(gps, dict):
        return None
    lat, lon = _number(gps.get("latitude")), _number(gps.get("longitude"))
    if lat is None or lon is None or not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return None
    return round(lat, 5), round(lon, 5)


def maps_link(name, address, place_id=None, point=None):
    """Google Maps' own address for a place: by its place id when Google gave one, else by name and address, else by position."""
    query = ", ".join(x for x in (name, address) if x) or (f"{point[0]},{point[1]}" if point else "")
    url = f"https://www.google.com/maps/search/?api=1&query={quote(query, safe='')}"
    if place_id and re.fullmatch(r"[A-Za-z0-9_-]{10,200}", place_id):
        url += f"&query_place_id={place_id}"
    return url


def parse_restaurants(payload, centre):
    """Google Maps results (SerpApi's local_results, or the single place_results) as a short list. Leaves out
    places that are closed for good or far from the city, and ones with no name."""
    found = payload.get("local_results") if isinstance(payload, dict) else None
    if not isinstance(found, list):
        single = payload.get("place_results") if isinstance(payload, dict) else None
        found = [single] if isinstance(single, dict) else []
    out, seen = [], set()
    for raw in found:
        if not isinstance(raw, dict):
            continue
        name = _text(raw.get("title"), 80)
        point = _point(raw)
        address = _text(raw.get("address"), 120)
        if not name or raw.get("permanently_closed") is True or (name.lower(), address.lower()) in seen:
            continue
        if centre and point and km_between(centre, point) > NEAR_KM:
            continue
        seen.add((name.lower(), address.lower()))
        kind = raw.get("type")
        kinds = raw.get("types") if isinstance(raw.get("types"), list) else []
        category = _text(kind if isinstance(kind, str) else (kinds[0] if kinds and isinstance(kinds[0], str) else ""), 40)
        rating = _number(raw.get("rating"))
        reviews = _number(raw.get("reviews"))
        place_id = raw.get("place_id") if isinstance(raw.get("place_id"), str) else None
        out.append({
            "name": name, "category": category, "address": address,
            "rating": round(rating, 1) if rating is not None and 0 < rating <= 5 else None,
            "reviews": int(reviews) if reviews is not None and reviews >= 0 else None,
            "price": _text(raw.get("price"), 20),
            "snippet": _text(raw.get("description"), 160),
            "photo": clean_photo(raw.get("thumbnail")),      # Google's own thumbnail, in the same answer
            "lat": point[0] if point else None, "lon": point[1] if point else None,
            "maps_url": maps_link(name, address, place_id, point),
            "place_id": place_id if place_id and re.fullmatch(r"[A-Za-z0-9_-]{10,200}", place_id) else "",
        })
        if len(out) >= MAX_RESULTS:
            break
    return {"results": out}


DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


def _link(value):
    return value if isinstance(value, str) and re.fullmatch(r"https?://[^\s\"'<>]{4,400}", value) else ""


def _hours(raw):
    """Opening hours as [[day, "12–4 PM, 8–11:30 PM"]], Monday first, from operating_hours {day: text} or hours [{day: text}]."""
    got = {}
    table = raw.get("operating_hours")
    if isinstance(table, dict):
        got.update(table)
    for row in raw.get("hours") if isinstance(raw.get("hours"), list) else []:
        if isinstance(row, dict):
            got.update(row)
    out = []
    for day in DAYS:
        text = got.get(day) or got.get(day.title())
        if isinstance(text, str) and text.strip():
            out.append([day.title(), _text(text.replace("\u202f", " "), 60)])
    return out


def _reviews(raw):
    """A few of the reviews on the listing: [{name, rating, text, when}], the longest-written first."""
    box = raw.get("user_reviews") if isinstance(raw.get("user_reviews"), dict) else {}
    rows = box.get("most_relevant") if isinstance(box.get("most_relevant"), list) else []
    if not rows and isinstance(raw.get("reviews_list"), list):
        rows = raw["reviews_list"]
    out = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        text = _text(r.get("description") or r.get("snippet") or r.get("text"), 600)
        if len(text) < 20:
            continue
        user = r.get("user") if isinstance(r.get("user"), dict) else {}
        rating = _number(r.get("rating"))
        out.append({"name": _text(r.get("username") or user.get("name"), 40), "rating": int(rating) if rating and 1 <= rating <= 5 else None,
                    "text": text, "when": _text(r.get("date"), 30)})
    said = [_text(x.get("snippet"), 200) for x in box.get("summary") or [] if isinstance(x, dict) and _text(x.get("snippet"), 200)]
    return sorted(out, key=lambda r: -len(r["text"]))[:6], said[:4]


def _tags(raw):
    """What the listing says it is good for ("Great cocktails", "Outdoor seating", "Reservations required"), at most 12."""
    out = []
    for group in raw.get("extensions") if isinstance(raw.get("extensions"), list) else []:
        for values in group.values() if isinstance(group, dict) else []:
            for v in values if isinstance(values, list) else []:
                v = _text(v, 40)
                if v and v not in out:
                    out.append(v)
    return out[:12]


def parse_place(payload, centre=None):
    """One Google Maps listing, in full: {found, name, address, phone, website, menu, hours, rating, reviews, price, tags,
    review_list, said, place_id}. A search that gave a list takes its first entry near the centre."""
    raw = payload.get("place_results") if isinstance(payload, dict) else None
    if not isinstance(raw, dict):
        rows = payload.get("local_results") if isinstance(payload, dict) and isinstance(payload.get("local_results"), list) else []
        rows = [r for r in rows if isinstance(r, dict) and not (centre and _point(r) and km_between(centre, _point(r)) > NEAR_KM)]
        raw = rows[0] if rows else None
    if not isinstance(raw, dict) or not _text(raw.get("title"), 80):
        return {"found": False}
    rating, count = _number(raw.get("rating")), _number(raw.get("reviews"))
    menu = raw.get("menu")
    review_list, said = _reviews(raw)
    place_id = raw.get("place_id") if isinstance(raw.get("place_id"), str) else ""
    return {
        "found": True, "name": _text(raw.get("title"), 80), "address": _text(raw.get("address"), 140), "phone": _text(raw.get("phone"), 30),
        "website": _link(raw.get("website")), "menu": _link(menu.get("link") if isinstance(menu, dict) else menu),
        "hours": _hours(raw), "rating": round(rating, 1) if rating is not None and 0 < rating <= 5 else None,
        "reviews": int(count) if count is not None and count >= 0 else None, "price": _text(raw.get("price"), 20),
        "category": _text(raw.get("type") if isinstance(raw.get("type"), str) else "", 40), "tags": _tags(raw),
        "review_list": review_list, "said": said, "place_id": place_id if re.fullmatch(r"[A-Za-z0-9_-]{10,200}", place_id or "") else "",
    }


def place(conn, name, city, centre=None, place_id="", allow=None, now=None, fetcher=None):
    """Google Maps' listing for one place: by its place id when there is one, else by its name and city. Kept like restaurants.
    Raises NotConfigured, OverBudget, Upstream or Refused."""
    now = now or datetime.now(timezone.utc)
    place_id = place_id if isinstance(place_id, str) and re.fullmatch(r"[A-Za-z0-9_-]{10,200}", place_id) else ""
    if place_id:
        params, key = {"engine": "google_maps", "place_id": place_id, "hl": "en"}, f"place|{place_id}"
    else:
        wanted = f"{_text(name, 80)} {_text(city, 80)}".strip()
        params = {"engine": "google_maps", "type": "search", "q": wanted, "hl": "en"}
        if centre:
            params["ll"] = f"@{centre[0]:.5f},{centre[1]:.5f},14z"
        key = f"place|{wanted.lower()}"
    return _ask(conn, params, key, "food", lambda payload: parse_place(payload, centre), allow, now, fetcher)


def _images(raw):
    """Up to five small pictures (Google's thumbnails: they come with the search and cost nothing more). Only Google's image servers."""
    out = []
    for x in raw.get("images") if isinstance(raw.get("images"), list) else []:
        url = clean_photo(x.get("thumbnail") if isinstance(x, dict) else None)
        if url and url not in out:
            out.append(url)
        if len(out) >= 5:
            break
    return out


def _aspects(raw):
    """What guests mention most, with how many of those mentions were good (Google's review summary: "Service 92% good")."""
    out = []
    for x in raw.get("reviews_breakdown") if isinstance(raw.get("reviews_breakdown"), list) else []:
        if not isinstance(x, dict):
            continue
        name, mentioned, good = _text(x.get("name"), 30), _number(x.get("total_mentioned")), _number(x.get("positive"))
        if name and mentioned and mentioned >= 10 and good is not None and 0 <= good <= mentioned:
            out.append({"name": name, "mentioned": int(mentioned), "good": round(100 * good / mentioned)})
    return sorted(out, key=lambda a: -a["mentioned"])[:3]


def _amenities(raw):
    found = raw.get("amenities") if isinstance(raw.get("amenities"), list) else []
    return [t for t in (_text(x, 30) for x in found[:12]) if t][:6]


def _nearby(raw):
    out = []
    for x in raw.get("nearby_places") if isinstance(raw.get("nearby_places"), list) else []:
        if not isinstance(x, dict) or not _text(x.get("name"), 40):
            continue
        way = next((t for t in (x.get("transportations") or []) if isinstance(t, dict) and _text(t.get("duration"), 20)), None)
        out.append({"name": _text(x.get("name"), 40), "trip": f"{_text(way.get('duration'), 20)} {_text(way.get('type'), 15).lower()}".strip() if way else ""})
        if len(out) >= 3:
            break
    return out


def _website(raw):
    link = raw.get("link")
    return link.strip() if isinstance(link, str) and len(link.strip()) <= 300 and re.match(r"^https://[^\s<>\"']+$", link.strip()) else None


def parse_hotels(payload, centre, currency):
    found = payload.get("properties") if isinstance(payload, dict) else None
    out, seen = [], set()
    for raw in found if isinstance(found, list) else []:
        if not isinstance(raw, dict):
            continue
        name = _text(raw.get("name"), 80)
        point = _point(raw)
        if not name or name.lower() in seen:
            continue
        if point and km_between(centre, point) > NEAR_KM:
            continue
        seen.add(name.lower())
        night = raw.get("rate_per_night") if isinstance(raw.get("rate_per_night"), dict) else {}
        total = raw.get("total_rate") if isinstance(raw.get("total_rate"), dict) else {}
        per_night = _number(night.get("extracted_lowest", night.get("lowest")))
        stay = _number(total.get("extracted_lowest", total.get("lowest")))
        rating = _number(raw.get("overall_rating"))
        reviews = _number(raw.get("reviews"))
        stars = raw.get("extracted_hotel_class")
        location = _number(raw.get("location_rating"))
        out.append({
            "name": name, "type": _text(raw.get("type"), 30),
            "stars": int(stars) if isinstance(stars, (int, float)) and not isinstance(stars, bool) and 1 <= stars <= 5 else None,
            "rating": round(rating, 1) if rating is not None and 0 < rating <= 5 else None,
            "reviews": int(reviews) if reviews is not None and reviews >= 0 else None,
            "per_night": round(per_night) if per_night is not None and per_night > 0 else None,
            "total": round(stay) if stay is not None and stay > 0 else None,
            "currency": currency,
            "lat": point[0] if point else None, "lon": point[1] if point else None,
            "maps_url": maps_link(name, "", None, point),
            "images": _images(raw), "location_rating": round(location, 1) if location is not None and 0 < location <= 5 else None,
            "aspects": _aspects(raw), "amenities": _amenities(raw), "nearby": _nearby(raw), "website": _website(raw),
        })
        if len(out) >= MAX_RESULTS:
            break
    link = (payload.get("search_metadata") or {}).get("google_hotels_url") if isinstance(payload, dict) else None
    return {"results": out, "google_url": link if isinstance(link, str) and link.startswith("https://www.google.com/") else None}


# ---- the two searches ----

def restaurants(conn, city, centre, query="", allow=None, now=None, fetcher=None, food=True):
    """Restaurants and the like near `centre` (lat, lon) in `city`, for what the person typed (or just restaurants).
    Returns {results, fetched_at, source, cached}. Raises NotConfigured, OverBudget, Upstream or Refused."""
    now = now or datetime.now(timezone.utc)
    query = _text(query, 80)
    if food:
        wanted = query if query and FOOD_WORDS.search(query) else f"{query} restaurant".strip() if query else "restaurants"
    else:
        wanted = query or "tourist attractions"      # sights: "tourist attractions", "museums", "beaches", as asked
    if centre:
        params = {"engine": "google_maps", "type": "search", "q": wanted, "ll": f"@{centre[0]:.5f},{centre[1]:.5f},14z", "hl": "en"}
        key = f"food|{wanted.lower()}|{centre[0]:.2f},{centre[1]:.2f}"
    else:
        # no centre known: Google finds the town from its name ("restaurants in Betanzos")
        wanted = f"{wanted} in {_text(city, 80)}"
        params = {"engine": "google_maps", "type": "search", "q": wanted, "hl": "en"}
        key = f"food|{wanted.lower()}"
    answer = _ask(conn, params, key, "food", lambda payload: parse_restaurants(payload, centre), allow, now, fetcher)
    return {**answer, "city": _text(city, 80), "query": query}


def hotels(conn, city, centre, check_in, check_out, adults=2, query="", currency="EUR", allow=None, now=None, fetcher=None):
    """Hotels in `city` for these dates (dates, not text) and this many adults, priced in `currency`.
    Returns {results, google_url, fetched_at, source, cached, check_in, check_out, adults, currency}."""
    now = now or datetime.now(timezone.utc)
    if check_in < now.date() or check_out <= check_in or (check_out - check_in).days > 30:
        raise ValueError("Pick dates in the future, with at least one night and at most thirty.")
    adults = max(1, min(9, int(adults)))
    currency = currency.upper() if isinstance(currency, str) and re.fullmatch(r"[A-Za-z]{3}", currency) else "EUR"
    query = _text(query, 80)
    town = _text(city, 80)
    wanted = f"{query} {town}".strip() if query else f"hotels {town}"
    params = {"engine": "google_hotels", "q": wanted, "check_in_date": check_in.isoformat(), "check_out_date": check_out.isoformat(),
              "adults": adults, "currency": currency, "hl": "en"}
    key = f"hotels2|{wanted.lower()}|{centre[0]:.2f},{centre[1]:.2f}|{check_in.isoformat()}|{check_out.isoformat()}|{adults}|{currency}"
    answer = _ask(conn, params, key, "hotels", lambda payload: parse_hotels(payload, centre, currency), allow, now, fetcher)
    return {**answer, "city": town, "query": query, "check_in": check_in.isoformat(), "check_out": check_out.isoformat(),
            "adults": adults, "currency": currency}


# ---- the photo of one place (a restaurant, a bar, a shop someone saved) ----

def photo_limit():
    try:
        return max(0, int(os.environ.get("DETOUR_PLACE_PHOTOS_MONTHLY_LIMIT", "40")))
    except ValueError:
        return 40


def photos_this_month(conn, today=None):
    month = (today or date.today()).strftime("%Y-%m")
    row = conn.execute("SELECT COUNT(*) AS n FROM place_cache WHERE key LIKE 'photo|%' AND fetched_at LIKE ?", (month + "-%",)).fetchone()
    return int(row["n"])


# Words that say what a place is, not which one it is: a result must share another word with the name asked for
COMMON = set("""the a an and of de del la el los las le les di da do dos das restaurant restaurante bar cafe café coffee bakery tapas
tavern taberna bodega casa house hotel market mercado plaza square street calle shop store tour museum museo church park garden""".split())


def _words(text):
    return {w for w in re.findall(r"[a-z0-9à-ÿ]+", (text or "").lower()) if len(w) > 2}


def parse_photo(payload, name, centre):
    """The photo of the place named: Google's single answer for it, or the first result whose name shares a real word with it,
    near the city. {photo, name, maps_url, lat, lon} with photo "" when nothing fits (lat and lon are None when Google gave no point)."""
    want = _words(name) - COMMON or _words(name)
    single = payload.get("place_results") if isinstance(payload, dict) else None
    found = [single] if isinstance(single, dict) else (payload.get("local_results") if isinstance(payload, dict) else None) or []
    for raw in found[:6] if isinstance(found, list) else []:
        if not isinstance(raw, dict):
            continue
        title = _text(raw.get("title"), 80)
        point = _point(raw)
        if not title or (want and not want & _words(title)) or (centre and point and km_between(centre, point) > NEAR_KM):
            continue
        url = clean_photo(raw.get("thumbnail"))
        if not url:
            continue
        place_id = raw.get("place_id") if isinstance(raw.get("place_id"), str) else None
        return {"photo": url, "name": title, "maps_url": maps_link(title, _text(raw.get("address"), 120), place_id, point),
                "lat": point[0] if point else None, "lon": point[1] if point else None}
    return {"photo": "", "name": "", "maps_url": "", "lat": None, "lon": None}


def photo(conn, name, city, centre=None, allow=None, now=None, fetcher=None):
    """The Google Maps photo of a place someone saved (`name` in `city`, near `centre` when given). Kept 90 days, and at most
    DETOUR_PLACE_PHOTOS_MONTHLY_LIMIT new ones a month. {photo, name, maps_url, fetched_at, source, cached}."""
    now = now or datetime.now(timezone.utc)
    name, city = _text(name, 100), _text(city, 80)
    key = f"photo|{name.lower()}|{city.lower()}"
    kept = _kept(conn, key, "photo", now)
    if kept:
        return kept
    if photos_this_month(conn, now.date()) >= photo_limit():
        raise OverBudget("Place photos are paused until next month to stay inside the search budget.")
    params = {"engine": "google_maps", "type": "search", "q": f"{name}, {city}".strip(", "), "hl": "en"}
    if centre:
        params["ll"] = f"@{centre[0]:.5f},{centre[1]:.5f},13z"
    return _ask(conn, params, key, "photo", lambda payload: parse_photo(payload, name, centre), allow, now, fetcher)
