"""Every airport with scheduled passenger service, as places a traveller can start from or fly to.

The data is server/seed/airports.json, built from OurAirports by tools/import_airports.py (public domain).
An airport becomes a place named "<town> (<code>)", for example "Pyrzowice (KTW)": the code makes the name unique and
stable, and the airport's own name is searched too, so "Katowice" finds it. The 32 curated cities keep their names
and claim their airports (London covers LHR, LGW, STN, LTN and LCY). Airport places are not in the ranked pool of
destinations (is_destination stays 0); their fares come from the distance model on request, see optimizer.py.

The destination pool, which Find destinations and the AI planner rank, is the curated cities (is_destination = 1) plus every airport
place with scheduled flights to another country (intl = 1, from server/seed/international.json, see tools/import_routes.py).
Everything that must stay small (the hubs of Find me a layover, the weekly price job, the weather warm-up) keeps using
is_destination = 1 alone. POOL is the SQL for the whole pool.
"""
import json
import re
import unicodedata

from .codes import PLACE_CODES, airport_ids
from .db import HERE

DATA = HERE / "seed" / "airports.json"
INTERNATIONAL = HERE / "seed" / "international.json"
MIN_COUNTRIES = 1    # an airport is international when it flies to at least this many other countries


def pool_where(alias=""):
    """The SQL condition for the destination pool, for a places table with that alias (none by default)."""
    prefix = f"{alias}." if alias else ""
    return f"({prefix}is_destination = 1 OR {prefix}intl = 1)"


POOL = pool_where()   # the places Find destinations and the AI planner choose between

SIZE_RANK = {"L": 1, "M": 2, "S": 3, "W": 4}   # a place that is not an airport (a curated city) ranks 0
MIDDLE_EAST = {"AE", "SA", "QA", "KW", "BH", "OM", "JO", "IL", "PS", "LB", "IQ", "IR", "SY", "YE", "GE", "AM", "AZ"}
CONTINENT_REGION = {"EU": "Europe", "AS": "Asia", "AF": "Africa", "NA": "North America", "SA": "South America",
                    "OC": "Oceania", "AN": "Antarctica"}
REGION_OVERRIDE = {"TR": "Europe", "CY": "Europe"}   # the same choice the curated cities make
MIN_QUERY = 2

_FOLD = str.maketrans({"ł": "l", "Ł": "l", "ø": "o", "Ø": "o", "đ": "d", "Đ": "d", "ß": "ss", "æ": "ae", "Æ": "ae",
                       "œ": "oe", "Œ": "oe", "ı": "i", "ð": "d", "þ": "th"})
_TAIL = re.compile(r"\s+(international|intl\.?|regional|municipal|domestic|airport|airfield|aerodrome|air base|"
                   r"airstrip|aeroporto|aeropuerto|aeroport|flughafen)\b.*$", re.I)


def fold(text):
    """Lower case, no accents, only letters and digits separated by single spaces: how names are compared."""
    text = unicodedata.normalize("NFKD", (text or "").translate(_FOLD))
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def short_name(airport_name):
    return _TAIL.sub("", airport_name or "").strip(" -/,")


def place_name(city, airport_name, iata):
    """"Sydney (SYD)": the town without a note in brackets ("Sydney (Mascot)"), then the airport code."""
    town = re.sub(r"\s+", " ", re.sub(r"\s*\([^)]*\)", "", city or "")).strip()
    return f"{town or short_name(airport_name) or iata} ({iata})"


def town(name):
    """The town of a place name: "Katowice (KTW)" is "Katowice"; a curated city's name is already its town."""
    return re.sub(r"\s*\([A-Z]{3}\)$", "", name or "")


def stay_search_text(conn, place):
    """What to type into a hotel search for a place: an airport place is its town and country ("Katowice, Poland"),
    a curated city is its name."""
    if place["airport_type"] is None:
        return place["name"]
    country = conn.execute("SELECT name FROM countries WHERE code = ?", (place["country_code"],)).fetchone()
    return f"{town(place['name'])}, {country['name']}" if country else town(place["name"])


def region_of(country, continent):
    if country in REGION_OVERRIDE:
        return REGION_OVERRIDE[country]
    return "Middle East" if country in MIDDLE_EAST else CONTINENT_REGION.get(continent, "Other")


def load():
    return json.loads(DATA.read_text(encoding="utf-8"))


def load_international():
    """{iata: number of other countries it flies to}, from the seed file; {} when the file is missing."""
    try:
        return json.loads(INTERNATIONAL.read_text(encoding="utf-8"))["airports"]
    except (OSError, ValueError, KeyError):
        return {}


_REACH = None


def reach_by_iata():
    """{iata: how many other countries the airport flies to}, read once (the seed file does not change while the server runs)."""
    global _REACH
    if _REACH is None:
        _REACH = {str(code): int(n) for code, n in load_international().items()}
    return _REACH


def international_codes(routes=None):
    routes = load_international() if routes is None else routes
    return {code for code, n in routes.items() if n >= MIN_COUNTRIES}


def ensure_international(conn, codes=None):
    """Marks the airport places that fly to another country (places.intl), and unmarks the rest. Cheap when nothing changed, so it
    runs on every start: a database made before this existed (or with an older list) is brought up to date. Returns how many are marked."""
    codes = international_codes() if codes is None else set(codes)
    have = {r["iata"] for r in conn.execute("SELECT iata FROM places WHERE airport_type IS NOT NULL AND intl = 1")}
    airport_codes = {r["iata"] for r in conn.execute("SELECT iata FROM places WHERE airport_type IS NOT NULL")}
    want = airport_codes & codes
    if have != want:
        conn.execute("UPDATE places SET intl = 0 WHERE intl = 1")
        ordered = sorted(want)
        for start in range(0, len(ordered), 200):       # in batches: one statement with 1,200 parameters is too much for some servers
            batch = ordered[start:start + 200]
            marks = ",".join("?" for _ in batch)
            conn.execute(f"UPDATE places SET intl = 1 WHERE airport_type IS NOT NULL AND iata IN ({marks})", batch)
        conn.commit()
    return len(want)


def import_airports(conn, data=None):
    """Adds every airport as a place (or as part of the curated city that covers it) and fills the search columns of
    every place. Safe to run again: places and airports are updated in place. Returns counts."""
    data = data or load()
    airports = [dict(zip(data["fields"], row)) for row in data["airports"]]

    have = {r["code"] for r in conn.execute("SELECT code FROM countries")}
    taken = {r["name"] for r in conn.execute("SELECT name FROM countries")}
    missing = []
    for code, name in data["countries"].items():
        if code not in have:
            missing.append((code, f"{name} ({code})" if name in taken else name))
    if missing:
        conn.executemany("INSERT INTO countries (code, name) VALUES (?, ?) ON CONFLICT DO NOTHING", missing)
    country_name = {r["code"]: r["name"] for r in conn.execute("SELECT code, name FROM countries")}

    # Curated cities claim the airports their flight-search code stands for.
    curated = conn.execute("SELECT id, name, kind, country_code FROM places WHERE airport_type IS NULL").fetchall()
    owner = {}
    for place in curated:
        code = PLACE_CODES.get(place["name"])
        if code and place["kind"] == "city":
            for iata in airport_ids(code).split(","):
                owner.setdefault(iata, place["id"])

    rows = []
    for a in airports:
        if a["iata"] in owner:
            continue
        name = place_name(a["city"], a["name"], a["iata"])
        text = fold(f"{name} {a['city']} {a['name']} {a['iata']} {country_name.get(a['country'], '')}")
        rows.append((name, "city", a["country"], a["lat"], a["lon"], region_of(a["country"], a["continent"]), None,
                     "[]", 0, a["iata"], a["size"], fold(name), text))
    conn.executemany(
        "INSERT INTO places (name, kind, country_code, lat, lon, region, wiki, highlights, is_destination, iata, "
        "airport_type, norm, search) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT (name) DO UPDATE SET country_code = excluded.country_code, lat = excluded.lat, "
        "lon = excluded.lon, region = excluded.region, iata = excluded.iata, airport_type = excluded.airport_type, "
        "norm = excluded.norm, search = excluded.search", rows)

    ids = {r["name"]: r["id"] for r in conn.execute("SELECT id, name FROM places WHERE airport_type IS NOT NULL")}
    conn.executemany(
        "INSERT INTO airports (iata, name, city, country_code, lat, lon, size, place_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT (iata) DO UPDATE SET name = excluded.name, city = excluded.city, "
        "country_code = excluded.country_code, lat = excluded.lat, lon = excluded.lon, size = excluded.size, "
        "place_id = excluded.place_id",
        [(a["iata"], a["name"], a["city"], a["country"], a["lat"], a["lon"], a["size"],
          owner.get(a["iata"]) or ids[place_name(a["city"], a["name"], a["iata"])]) for a in airports])

    # The curated places: their code, and the words a search matches (their airports' names and codes too).
    covered = {}
    for a in airports:
        if a["iata"] in owner:
            covered.setdefault(owner[a["iata"]], []).append(f"{a['iata']} {a['name']}")
    updates = []
    for place in curated:
        code = PLACE_CODES.get(place["name"])
        text = fold(" ".join([place["name"], country_name.get(place["country_code"], ""), code or ""]
                             + covered.get(place["id"], [])))
        updates.append((code, fold(place["name"]), text, place["id"]))
    conn.executemany("UPDATE places SET iata = ?, norm = ?, search = ? WHERE id = ?", updates)
    conn.commit()
    international = ensure_international(conn)
    return {"airports": len(airports), "airport_places": len(rows), "curated_places": len(curated),
            "countries_added": len(missing), "international": international}


def ensure(conn):
    """Loads the airports into a database that has none yet (a database made before airports existed)."""
    if conn.execute("SELECT COUNT(*) AS n FROM airports").fetchone()["n"] == 0 and \
            conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"] > 0:
        return import_airports(conn)
    ensure_international(conn)
    return None


def search(conn, query, limit=8):
    """Places that match what someone typed: a name, an airport's name, an airport code or a country.
    Best first: the exact name, the airport code, a name that starts with the text, a word that starts with it, then
    anything that contains it; among equals the curated cities, then the biggest airports. [] under 2 characters."""
    q = fold(query)
    if len(q) < MIN_QUERY:
        return []
    limit = max(1, min(int(limit), 25))
    code = q.replace(" ", "")
    rows = conn.execute(
        "SELECT p.id, p.name, p.kind, p.country_code, c.name AS country, p.lat, p.lon, p.region, p.iata, "
        "p.airport_type, p.is_destination, p.intl, "
        "CASE WHEN p.norm = ? THEN 0 "
        "WHEN lower(p.iata) = ? OR EXISTS (SELECT 1 FROM airports a WHERE a.place_id = p.id AND lower(a.iata) = ?) THEN 1 "
        "WHEN p.norm LIKE ? THEN 2 WHEN p.search LIKE ? THEN 3 ELSE 4 END AS rank "
        "FROM places p JOIN countries c ON c.code = p.country_code "
        "WHERE p.search LIKE ? "
        "ORDER BY rank, p.is_destination DESC, p.intl DESC, "
        "CASE p.airport_type WHEN 'L' THEN 1 WHEN 'M' THEN 2 WHEN 'S' THEN 3 WHEN 'W' THEN 4 ELSE 0 END, p.name "
        "LIMIT ?",
        (q, code, code, f"{q}%", f"% {q}%", f"%{q}%", limit)).fetchall()
    found = [dict(r) for r in rows]
    by_place = {}
    if found:
        marks = ",".join("?" for _ in found)
        for a in conn.execute(f"SELECT iata, name, size, place_id FROM airports WHERE place_id IN ({marks})",
                              [r["id"] for r in found]):
            by_place.setdefault(a["place_id"], []).append(a)
    out = []
    for r in found:
        listed = sorted(by_place.get(r["id"], []), key=lambda a: (SIZE_RANK[a["size"]], a["iata"]))
        out.append({"name": r["name"], "kind": r["kind"], "country": r["country"], "country_code": r["country_code"],
                    "lat": r["lat"], "lon": r["lon"], "region": r["region"], "iata": r["iata"],
                    "is_airport": r["airport_type"] is not None, "in_pool": bool(r["is_destination"] or r["intl"]),
                    "airports": [{"iata": a["iata"], "name": a["name"]} for a in listed]})
    return out
