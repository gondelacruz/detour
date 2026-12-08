"""The saved itinerary of a trip: a document the person keeps and edits.

Until now an itinerary was worked out on the fly every time the pop-up opened and was never saved. This module is the saved
version. One document per trip, kept with the rest of the person's things (the `itineraries` item of /api/me/data for a
signed-in visitor, or this browser alone for a visitor who is not signed in).

A document is plain JSON:

  {v, id (the trip's id), title, depart (YYYY-MM-DD or null), people, stops [{name, nights}], created, updated, rev,
   days  [{id, stop, title, items [item]}],
   pool  {place: [guide place]}      every place in that city's guide: what the + button offers without asking a model
   stay  [{stop, area, why}]         where to stay, from the guides (areas, never a hotel name)
   tips  [{stop, text, ai}],
   hotels  [{stop, name, address, note, photo?}]   where the person is staying, as they typed it or chose it from a search (one per place);
                                                    photo is a picture address from Google's image servers, only when it came from a search
   flights [{id, mode, code, from, to, date, dep, arr, arr_days, note}]   how the person gets between places: a plane, train, boat,
                                                                  bus, car or other, added by hand (the key keeps its first name). mode is one of
                                                                  plane, train, boat, bus, car, other (older entries have none: a plane). For a plane,
                                                                  code is the flight code and from/to are airport codes; for the others, code is the
                                                                  train number or the boat's name (optional) and from/to are place names as typed.
                                                                  Nothing is looked up, so the route and times are what they typed
   guide {ai, curated, none, model, generated_at}   where the places came from, so the page can say so
   shared? {id, role, version, dirty}  only in the browser: this itinerary is shared with other people (see shared.py)
   note}

  stop: {name, nights, lat?, lon?}   the position (both or neither) is the place's own, from Detour's places, so the page can tell
                                    a looked-up pin that is in the right city from one that is not

  item: {id, when, time?, meal?, url?, kind, name, area, hours, note, source, ai, lat, lon}
    when     Morning, Afternoon, Late afternoon, Evening or All day
    time     optional exact time the person fixed (a reservation), "HH:MM" on 24 hours; `when` is then the part of the day it falls in
    meal     optional: breakfast, lunch or dinner (a place to eat, added as that meal)
    url      optional link the person pasted for the place: only a Google Maps address (https, google.com/maps, maps.google.com,
             maps.app.goo.gl or goo.gl/maps), no angle brackets, at most 300 characters
    kind     a guide kind (walk, sight, view, market, museum, food, trip) or travel, free, stay, flight, note, relax
             (relax: rest, a pool, a slow lunch; a place the person can look for in Maps, but with no pin of its own)
    source   guide (the day planner chose it from the city's guide), ai (the person accepted a model's suggestion) or manual
    ai       true when an AI model wrote the words (a guide written by one, or a suggestion)
    lat, lon optional, both or neither; only ever set after being checked against a place lookup, never taken from a model

What is cleaned, and why: this is text a person or a model wrote, and later it is drawn on the page, put in a map file or
printed. So every text is shortened to its limit and loses angle brackets and control characters, every number is range
checked, kinds are from the lists above, unknown keys are dropped, and the size is bounded. Nothing here fetches anything.
"""
import re
import secrets
from datetime import date, datetime, timezone

from . import deck_kinds

VERSION = 1
KINDS = deck_kinds.KINDS + ("travel", "free", "stay", "flight", "note", "relax")
WHENS = ("Morning", "Afternoon", "Late afternoon", "Evening", "All day")
SOURCES = ("guide", "ai", "manual")
MEALS = ("breakfast", "lunch", "dinner")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
MAPS_LINK_RE = re.compile(r"^https://(www\.google\.[a-z.]+/maps(/|\?)|maps\.google\.[a-z.]+/|maps\.app\.goo\.gl/|goo\.gl/maps/)[^\s<>\"']*$")


def part_of_day(time):
    """The part of the day an exact time falls in (what `when` says for an item that has a time)."""
    return "Morning" if time < "12:00" else "Afternoon" if time < "16:00" else "Late afternoon" if time < "19:00" else "Evening"


def clean_url(value):
    """A Google Maps link the person pasted, or "" when it is anything else."""
    if not isinstance(value, str):
        return ""
    value = value.strip()
    return value if len(value) <= 300 and MAPS_LINK_RE.match(value) else ""

PHOTO_RE = re.compile(r"^https://[a-z0-9-]+\.(googleusercontent\.com|ggpht\.com|gstatic\.com)/[^\s<>\"']+$")


def clean_photo(value):
    """A picture address from Google's own image servers (what Google Hotels gives), or "" when it is anything else."""
    if not isinstance(value, str):
        return ""
    value = value.strip()
    return value if len(value) <= 500 and PHOTO_RE.match(value) else ""


MAX_DOCS = 30           # itineraries one person keeps
MAX_STOPS = 8
MAX_DAYS = 30
MAX_ITEMS_PER_DAY = 12
MAX_POOL_PER_STOP = 30
MAX_STAY = 12
MAX_TIPS = 24
MAX_HOTELS = 8
MAX_FLIGHTS = 24                       # transport legs (the key keeps its first name, `flights`, so saved itineraries still read)
TRANSPORT_MODES = ("plane", "train", "boat", "bus", "car", "other")

ID_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,120}$")
ITEM_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,24}$")
CTRL = re.compile(r"[\x00-\x1f\x7f]")
FLIGHT_RE = re.compile(r"^([A-Z0-9]{2})0*([0-9]{1,4})([A-Z]?)$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
AIRPORT_RE = re.compile(r"^[A-Z]{3}$")


def new_id(prefix="i"):
    return f"{prefix}_{secrets.token_hex(4)}"


def _now():
    return datetime.now(timezone.utc).isoformat()


def plain(value, limit):
    """A text a person or a model wrote, made safe to keep: one line, no control characters or angle brackets, at most `limit` long."""
    if not isinstance(value, str):
        return ""
    value = re.sub(r"[<>]", "", CTRL.sub(" ", value))
    return re.sub(r"\s+", " ", value).strip()[:limit]


def _whole(value, low, high, default):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value:
        return default
    return max(low, min(high, int(round(value))))


def _coordinate(value, limit):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value or abs(value) > limit:
        return None
    return round(float(value), 5)


def _iso_day(value):
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value[:10]).isoformat()
    except ValueError:
        return None


def clean_item(raw):
    """One item, cleaned. Raises ValueError when it has no name or is not an object."""
    if not isinstance(raw, dict):
        raise ValueError("An item must be an object.")
    name = plain(raw.get("name"), 80)
    if not name:
        raise ValueError("An item needs a name.")
    item_id = raw.get("id") if isinstance(raw.get("id"), str) and ITEM_ID_RE.match(raw["id"]) else new_id()
    item = {"id": item_id, "when": raw.get("when") if raw.get("when") in WHENS else "Afternoon",
            "kind": raw.get("kind") if raw.get("kind") in KINDS else "sight", "name": name,
            "area": plain(raw.get("area"), 60), "hours": _whole(raw.get("hours"), 0, 12, 0), "note": plain(raw.get("note"), 240),
            "source": raw.get("source") if raw.get("source") in SOURCES else "manual", "ai": raw.get("ai") is True}
    if isinstance(raw.get("time"), str) and TIME_RE.match(raw["time"].strip()):
        item["time"] = raw["time"].strip()
        item["when"] = part_of_day(item["time"])
    if raw.get("meal") in MEALS:
        item["meal"] = raw["meal"]
    url = clean_url(raw.get("url"))
    if url:
        item["url"] = url
    photo = clean_photo(raw.get("photo"))
    if photo:
        item["photo"] = photo
    lat, lon = _coordinate(raw.get("lat"), 90), _coordinate(raw.get("lon"), 180)
    if lat is not None and lon is not None:
        item["lat"], item["lon"] = lat, lon
    return item


def clean_flight(raw):
    """A leg of transport the person added: a flight by its code, or a train, boat, bus, car or other by hand. Raises ValueError
    saying what is wrong. Nothing is looked up: the places and the times are what they typed (and may be left out), so a leg is
    never shown as checked."""
    if not isinstance(raw, dict):
        raise ValueError("A flight or other transport must be an object.")
    mode = raw.get("mode") if isinstance(raw.get("mode"), str) and raw.get("mode") in TRANSPORT_MODES else "plane"
    day = _iso_day(raw.get("date"))
    if mode == "plane":
        typed = re.sub(r"[\s-]+", "", plain(raw.get("code"), 12)).upper()
        found = FLIGHT_RE.match(typed)
        if not found or not found.group(2).strip("0"):
            raise ValueError("A flight code is the airline's two letters and the number, for example EK 924.")
        code = f"{found.group(1)} {found.group(2).lstrip('0')}{found.group(3)}"
    else:
        code = plain(raw.get("code"), 30)         # a train number, a boat's name: free text, and optional
    if day is None:
        raise ValueError("Transport needs its date.")
    places = {}
    for key in ("from", "to"):
        if mode == "plane":
            text = plain(raw.get(key), 12).upper()     # longer than a code is not a code (not cut down to one)
            places[key] = text if AIRPORT_RE.match(text) else ""
        else:
            places[key] = plain(raw.get(key), 40)
    if mode != "plane" and not (code or places["from"] or places["to"]):
        raise ValueError("Say what it is (a train number, a boat's name) or where it goes from and to.")
    times = {}
    for key in ("dep", "arr"):
        text = plain(raw.get(key), 5)
        times[key] = text if TIME_RE.match(text) else ""
    flight_id = raw.get("id") if isinstance(raw.get("id"), str) and ITEM_ID_RE.match(raw["id"]) else new_id("f")
    return {"id": flight_id, "mode": mode, "code": code, "from": places["from"], "to": places["to"], "date": day,
            "dep": times["dep"], "arr": times["arr"], "arr_days": _whole(raw.get("arr_days"), 0, 2, 0),
            "note": plain(raw.get("note"), 120), **({"who": who} if (who := clean_who(raw.get("who"))) else {})}


def clean_who(raw):
    """Who takes a leg, by name, when not everyone does: unique names, at most 30. An empty list is everyone."""
    out = []
    for name in raw if isinstance(raw, list) else []:
        name = plain(name, 40)
        if name and name not in out:
            out.append(name)
    return out[:30]


def clean_pool_item(raw):
    """A guide place in the pool: an item without its position in a day."""
    item = clean_item(raw)
    return {k: item[k] for k in ("name", "area", "kind", "hours", "note")}


def _fresh(wanted, seen, prefix):
    """`wanted` if nobody has used it in this document yet, else a new id."""
    value = wanted
    while value in seen:
        value = new_id(prefix)
    seen.add(value)
    return value


STAY_KINDS = ("hotel", "rental", "friend", "home", "other")     # where someone sleeps: a hotel, an Airbnb, friends, their own place


def clean_link(value):
    """A link a person typed for a stay (an Airbnb listing, a booking), kept only as a plain https address, else ""."""
    text = value.strip() if isinstance(value, str) else ""
    return text if len(text) <= 400 and re.fullmatch(r"https://[^\s<>\"']+", text) else ""


def clean_document(raw, key=None):
    """A whole itinerary, cleaned. Raises ValueError saying what is wrong. `key` is the id it is kept under (it must match)."""
    if not isinstance(raw, dict):
        raise ValueError("An itinerary must be an object.")
    doc_id = raw.get("id")
    if not isinstance(doc_id, str) or not ID_RE.match(doc_id):
        raise ValueError("An itinerary needs an id.")
    if key is not None and key != doc_id:
        raise ValueError("An itinerary's id must match the name it is kept under.")

    stops = []
    for s in (raw.get("stops") if isinstance(raw.get("stops"), list) else [])[:MAX_STOPS]:
        if isinstance(s, dict) and plain(s.get("name"), 80):
            stop = {"name": plain(s.get("name"), 80), "nights": _whole(s.get("nights"), 0, 60, 0)}
            lat, lon = _coordinate(s.get("lat"), 90), _coordinate(s.get("lon"), 180)
            if lat is not None and lon is not None:
                stop["lat"], stop["lon"] = lat, lon
            stops.append(stop)
    if not stops:
        raise ValueError("An itinerary needs at least one place.")

    raw_days = raw.get("days") if isinstance(raw.get("days"), list) else []
    if len(raw_days) > MAX_DAYS:
        raise ValueError(f"An itinerary can have at most {MAX_DAYS} days.")
    days, item_ids, day_ids = [], set(), set()
    for k, d in enumerate(raw_days, 1):
        if not isinstance(d, dict):
            raise ValueError(f"Day {k} must be an object.")
        raw_items = d.get("items") if isinstance(d.get("items"), list) else []
        if len(raw_items) > MAX_ITEMS_PER_DAY:
            raise ValueError(f"Day {k} can have at most {MAX_ITEMS_PER_DAY} things in it.")
        items = [clean_item(i) for i in raw_items]
        for item in items:
            item["id"] = _fresh(item["id"], item_ids, "i")
        wanted = d.get("id") if isinstance(d.get("id"), str) and ITEM_ID_RE.match(d["id"]) else new_id("d")
        days.append({"id": _fresh(wanted, day_ids, "d"), "stop": plain(d.get("stop"), 80), "title": plain(d.get("title"), 120),
                     "items": items})

    pool = {}
    if isinstance(raw.get("pool"), dict):
        for name, items in list(raw["pool"].items())[:MAX_STOPS]:
            if isinstance(items, list) and plain(name, 80):
                cleaned = []
                for i in items[:MAX_POOL_PER_STOP]:
                    try:
                        cleaned.append(clean_pool_item(i))
                    except ValueError:
                        continue
                pool[plain(name, 80)] = cleaned

    stay = []
    for x in (raw.get("stay") if isinstance(raw.get("stay"), list) else [])[:MAX_STAY]:
        if isinstance(x, dict) and plain(x.get("area"), 60):
            stay.append({"stop": plain(x.get("stop"), 80), "area": plain(x.get("area"), 60), "why": plain(x.get("why"), 240)})

    tips = []
    for x in (raw.get("tips") if isinstance(raw.get("tips"), list) else [])[:MAX_TIPS]:
        if isinstance(x, dict) and plain(x.get("text"), 260):
            tips.append({"stop": plain(x.get("stop"), 80), "text": plain(x.get("text"), 260), "ai": x.get("ai") is True})

    hotels, hotel_stops = [], set()
    for x in (raw.get("hotels") if isinstance(raw.get("hotels"), list) else [])[:MAX_HOTELS]:
        if isinstance(x, dict) and plain(x.get("name"), 80) and plain(x.get("stop"), 80) and plain(x.get("stop"), 80) not in hotel_stops:
            hotel_stops.add(plain(x.get("stop"), 80))
            kind = x.get("kind") if x.get("kind") in STAY_KINDS else "hotel"
            link = clean_link(x.get("link"))
            hotels.append({"stop": plain(x.get("stop"), 80), "name": plain(x.get("name"), 80), "address": plain(x.get("address"), 120),
                           "note": plain(x.get("note"), 160), **({"kind": kind} if kind != "hotel" else {}), **({"link": link} if link else {}),
                           **({"photo": clean_photo(x.get("photo"))} if clean_photo(x.get("photo")) else {})})

    flights, flight_ids = [], set()
    raw_flights = raw.get("flights") if isinstance(raw.get("flights"), list) else []
    if len(raw_flights) > MAX_FLIGHTS:
        raise ValueError(f"An itinerary can have at most {MAX_FLIGHTS} flights and other transport.")
    for k, f in enumerate(raw_flights, 1):
        try:
            flight = clean_flight(f)
        except ValueError as err:
            raise ValueError(f"Transport {k}: {err}")
        flight["id"] = _fresh(flight["id"], flight_ids, "f")
        flights.append(flight)
    flights.sort(key=lambda f: (f["date"], f["dep"]))

    source = raw.get("guide") if isinstance(raw.get("guide"), dict) else {}

    def names(value):
        return [n for n in (plain(n, 80) for n in (value if isinstance(value, list) else [])[:MAX_STOPS]) if n]

    guide = {"ai": names(source.get("ai")), "curated": names(source.get("curated")), "none": names(source.get("none")),
             "model": plain(source.get("model"), 60) or None, "generated_at": _iso_day(source.get("generated_at"))}

    stamp = _now()
    return {"v": VERSION, "id": doc_id, "title": plain(raw.get("title"), 120) or " → ".join(s["name"] for s in stops),
            "depart": _iso_day(raw.get("depart")), "people": _whole(raw.get("people"), 1, 30, 1), "stops": stops,
            "created": plain(raw.get("created"), 40) or stamp, "updated": plain(raw.get("updated"), 40) or stamp,
            "rev": _whole(raw.get("rev"), 0, 10_000_000, 0), "days": days, "pool": pool, "stay": stay, "tips": tips,
            "hotels": hotels, "flights": flights, "guide": guide, "note": plain(raw.get("note"), 700), **_shared_marker(raw.get("shared"))}


SHARED_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,40}$")


def _shared_marker(value):
    """The browser's note on an itinerary that is shared with other people: which shared trip it is, whether this person started
    it, and the version of the shared copy this one last matched. Kept so another device knows the trip is shared. The server's own
    copy never has it."""
    if not isinstance(value, dict) or not isinstance(value.get("id"), str) or not SHARED_ID_RE.match(value["id"]):
        return {}
    return {"shared": {"id": value["id"], "role": "owner" if value.get("role") == "owner" else "editor",
                       "version": _whole(value.get("version"), 0, 10_000_000, 0), "dirty": value.get("dirty") is True}}


def clean_store(value):
    """The `itineraries` item as kept for one person: {trip id: itinerary}. Raises ValueError saying what is wrong."""
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError("The itineraries must be an object.")
    if len(value) > MAX_DOCS:
        raise ValueError(f"You can keep at most {MAX_DOCS} itineraries.")
    out = {}
    for key, raw in value.items():
        try:
            out[key] = clean_document(raw, key)
        except ValueError as err:
            raise ValueError(f"Itinerary {str(key)[:40]}: {err}")
    return out


def document_from_plan(plan, trip_id, stops, title=None, people=1, depart=None):
    """A new itinerary from deck.build_itinerary's plan: the same days the trip deck shows, with the places' guides kept with it
    (pool, stay, tips) so the page can offer more without asking a model. `stops` is [{name, nights}] as sent."""
    written_by_model = set(plan["guide"]["ai"])
    days = []
    for d in plan["days"]:
        items = [{"when": slot["when"], "kind": slot["kind"], "name": slot["name"], "area": slot["area"], "hours": slot["hours"],
                  "note": slot["note"], "source": "guide", "ai": d["stop"] in written_by_model and slot["kind"] not in ("travel", "free", "relax")}
                 for slot in d["slots"]]
        days.append({"stop": d["stop"], "title": d["title"], "items": items})
    return clean_document({
        "id": trip_id, "title": title or plan["title"], "depart": depart, "people": people, "stops": stops, "days": days,
        "pool": plan["pool"], "stay": plan["stay"], "tips": [{"stop": n, "text": t["text"], "ai": t["ai"]} for n, t in plan["tips"].items()],
        "guide": plan["guide"], "note": plan["note"]})
