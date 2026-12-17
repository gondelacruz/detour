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
import math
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
    """The town of a place name: "Katowice (KTW)" (an older name) is "Katowice"; a city's name is already its town."""
    return re.sub(r"\s*\([A-Z]{3}\)$", "", name or "")


def place_airports(conn, place):
    """The airport codes a flight search should use for a place, comma separated: every airport of the city
    (Beijing is "PEK,PKX", Dubai "DXB,DWC"), the biggest first, or None when the place has no code."""
    from .codes import place_code
    code = place_code(place)
    if not code:
        return None
    first = airport_ids(code).split(",")
    try:
        place_id = place["id"]
    except (KeyError, IndexError):
        return ",".join(first)
    rows = conn.execute("SELECT iata, size FROM airports WHERE place_id = ?", (place_id,)).fetchall()
    # Only airports with airline flights: a seaplane base or an airstrip in the list ("SYD,WSI,LBH", "JFK,LGA,NYS") makes
    # Google Flights answer with no flights at all
    rest = [r["iata"] for r in sorted(rows, key=lambda r: (SIZE_RANK.get(r["size"], 9), r["iata"]))
            if r["iata"] not in first and r["size"] in ("L", "M")]
    return ",".join((first + rest)[:7])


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
    """Marks the airport places (cities) with an airport that flies to another country (places.intl), and unmarks the rest.
    Cheap when nothing changed, so it runs on every start: a database made before this existed (or with an older list) is
    brought up to date. Returns how many are marked."""
    codes = international_codes() if codes is None else set(codes)
    have = {r["id"] for r in conn.execute("SELECT id FROM places WHERE airport_type IS NOT NULL AND intl = 1")}
    want = {r["place_id"] for r in conn.execute(
        "SELECT a.place_id, a.iata FROM airports a JOIN places p ON p.id = a.place_id WHERE p.airport_type IS NOT NULL")
        if r["iata"] in codes}
    if have != want:
        conn.execute("UPDATE places SET intl = 0 WHERE intl = 1")
        ordered = sorted(want)
        for start in range(0, len(ordered), 200):       # in batches: one statement with 1,200 parameters is too much for some servers
            batch = ordered[start:start + 200]
            marks = ",".join("?" for _ in batch)
            conn.execute(f"UPDATE places SET intl = 1 WHERE id IN ({marks})", batch)
        conn.commit()
    return len(want)


CITY_RADIUS_KM = 90   # airports of one town further apart than this are different towns of the same name

# The city an airport serves, where the airport list names the small town it stands in ("Marignane" for Marseille's airport,
# "Caselle Torinese" for Turin's): people travel to the city, not to the airport's town.
SERVED_CITY = {
    "ACE": "Lanzarote", "ADB": "Izmir", "ANU": "St. John's", "ATH": "Athens", "BEM": "Beni Mellal", "BGY": "Bergamo",
    "BJX": "León", "BNX": "Banja Luka", "BRU": "Brussels", "BSL": "Basel", "BVC": "Boa Vista, Cape Verde", "CAY": "Cayenne",
    "CEB": "Cebu", "CFU": "Corfu", "CGN": "Cologne", "CHQ": "Chania", "COV": "Adana", "CRK": "Clark", "CXR": "Nha Trang",
    "DJE": "Djerba", "DPS": "Bali", "DSY": "Dongguan", "EDI": "Edinburgh", "EDO": "Edremit", "EFL": "Kefalonia",
    "EIS": "Tortola", "EMA": "East Midlands", "FKB": "Baden-Baden", "FLR": "Florence", "FMO": "Münster", "FUE": "Fuerteventura",
    "GOA": "Genoa", "GOI": "Goa", "GOX": "North Goa", "GRZ": "Graz", "HHN": "Hahn", "ILO": "Iloilo", "ISB": "Islamabad",
    "JTR": "Santorini", "KGS": "Kos", "KNO": "Medan", "KOS": "Sihanoukville", "KRK": "Kraków", "KSF": "Kassel", "KUL": "Kuala Lumpur",
    "KUO": "Kuopio", "KUT": "Kutaisi", "LEJ": "Leipzig", "LIL": "Lille", "LIN": "Milan", "LJU": "Ljubljana", "LLW": "Lilongwe",
    "LPA": "Gran Canaria", "LYS": "Lyon", "MAH": "Menorca", "MCT": "Muscat", "MFM": "Macau", "MRS": "Marseille", "MRU": "Mauritius",
    "MVD": "Montevideo", "MXP": "Milan", "NAP": "Naples", "NGO": "Nagoya", "OSR": "Ostrava", "OTP": "Bucharest", "OUD": "Oujda",
    "OUL": "Oulu", "OVD": "Asturias", "PAD": "Paderborn", "PIE": "St. Petersburg-Clearwater", "PMV": "Margarita Island",
    "PQC": "Phu Quoc", "RMU": "Murcia", "SAW": "Istanbul", "SDJ": "Sendai", "SFS": "Subic Bay", "SID": "Sal", "SKP": "Skopje",
    "SPX": "Giza", "SZB": "Subang", "TIA": "Tirana", "TRN": "Turin", "TRS": "Trieste", "TZL": "Tuzla", "USM": "Koh Samui",
    "VCE": "Venice", "VRN": "Verona", "VVO": "Vladivostok", "WMI": "Warsaw", "ZAG": "Zagreb", "BVA": "Beauvais", "ESM": "Esmeraldas",
    "AVV": "Avalon", "CVG": "Cincinnati", "PVD": "Providence", "TYS": "Knoxville", "LPB": "La Paz", "NTL": "Newcastle, Australia",
}


def served_town(a):
    """The town an airport is for: the city it serves where SERVED_CITY knows it, else the town in the list, without brackets."""
    return SERVED_CITY.get(a["iata"]) or re.sub(r"\s+", " ", re.sub(r"\s*\([^)]*\)", "", a.get("city") or "")).strip()


def _km(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def city_groups(airports):
    """The airports as cities: lists of airports, the biggest first. Airports with the same town and country that are
    within CITY_RADIUS_KM of that town's biggest airport are one city; an airport with no town is a city of its own."""
    by_town = {}
    for a in airports:
        town_name = served_town(a)
        key = (fold(town_name), a["country"]) if town_name else ("#" + a["iata"], a["country"])
        by_town.setdefault(key, []).append(a)
    groups = []
    for members in by_town.values():
        members = sorted(members, key=lambda a: (SIZE_RANK.get(a["size"], 9), a["iata"]))
        while members:
            main = members[0]
            near = [a for a in members if a is main or _km(main, a) <= CITY_RADIUS_KM]
            groups.append(near)
            members = [a for a in members if all(a is not n for n in near)]
    groups.sort(key=lambda g: g[0]["iata"])
    return groups


def group_names(groups, country_name, reserved=()):
    """A name for each city: the town alone ("Beijing"). When two cities share a town name, the country is added
    ("San Jose, Costa Rica"); when that is not enough either, the main airport's code ("Columbus (CMH)")."""
    towns = []
    for g in groups:
        main = g[0]
        town_name = served_town(main)
        towns.append(town_name or short_name(main["name"]) or main["iata"])
    count = {}
    for t, g in zip(towns, groups):
        count.setdefault(fold(t), set()).add(g[0]["country"])
    taken = set(reserved)
    names = [None] * len(groups)
    # the biggest airport keeps the plain name when two cities in the same country share it
    order = sorted(range(len(groups)), key=lambda i: (SIZE_RANK.get(groups[i][0]["size"], 9), groups[i][0]["iata"]))
    for i in order:
        t, main = towns[i], groups[i][0]
        country = country_name.get(main["country"], main["country"])
        tries = [t] if len(count[fold(t)]) == 1 else [f"{t}, {country}"]
        tries += [f"{t}, {country}", f"{t} ({main['iata']})"]
        name = next((n for n in tries if fold(n) not in taken), f"{t} ({main['iata']})")
        taken.add(fold(name))
        names[i] = name
    return names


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
    # ...and every other airport of their town (Dubai also covers DWC): a city is one place
    curated_by_town = {(fold(p["name"]), p["country_code"]): p for p in curated if p["kind"] == "city"}
    main_of = {a["iata"]: a for a in airports}
    for a in airports:
        if a["iata"] in owner:
            continue
        place = curated_by_town.get((fold(served_town(a)), a["country"]))
        if not place:
            continue
        mains = [main_of[i] for i in airport_ids(PLACE_CODES.get(place["name"]) or "").split(",") if i in main_of]
        if not mains or any(_km(m, a) <= CITY_RADIUS_KM for m in mains):
            owner[a["iata"]] = place["id"]

    # A city is one place, whatever number of airports it has: Beijing covers PEK and PKX, and is called "Beijing".
    # Airports are grouped by town and country, and only when they are close together (two Columbus in the US stay apart).
    groups = city_groups([a for a in airports if a["iata"] not in owner])
    reserved = {fold(p["name"]) for p in curated}
    names = group_names(groups, country_name, reserved)

    # A database made before this has one place per airport, called "Town (IATA)". That row is kept and renamed (fares
    # and tracked routes point at it), so the main airport's place becomes the city's place.
    existing = {r["iata"]: r for r in conn.execute(
        "SELECT id, name, iata FROM places WHERE airport_type IS NOT NULL")}
    rows, renames = [], []
    for group, name in zip(groups, names):
        main = group[0]
        old = existing.get(main["iata"])
        if old and old["name"] != name:
            renames.append((name, old["id"]))
        words = " ".join(f"{a['city']} {a['name']} {a['iata']}" for a in group)
        text = fold(f"{name} {words} {country_name.get(main['country'], '')}")
        rows.append((name, "city", main["country"], main["lat"], main["lon"], region_of(main["country"], main["continent"]),
                     None, "[]", 0, main["iata"], main["size"], fold(name), text))
    for name, place_id in renames:
        clash = conn.execute("SELECT id FROM places WHERE name = ? AND id <> ?", (name, place_id)).fetchone()
        if clash is None:
            conn.execute("UPDATE places SET name = ? WHERE id = ?", (name, place_id))
    conn.executemany(
        "INSERT INTO places (name, kind, country_code, lat, lon, region, wiki, highlights, is_destination, iata, "
        "airport_type, norm, search) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT (name) DO UPDATE SET country_code = excluded.country_code, lat = excluded.lat, "
        "lon = excluded.lon, region = excluded.region, iata = excluded.iata, airport_type = excluded.airport_type, "
        "norm = excluded.norm, search = excluded.search", rows)

    ids = {r["name"]: r["id"] for r in conn.execute("SELECT id, name FROM places WHERE airport_type IS NOT NULL")}
    place_of = {}
    for group, name in zip(groups, names):
        for a in group:
            place_of[a["iata"]] = ids[name]
    conn.executemany(
        "INSERT INTO airports (iata, name, city, country_code, lat, lon, size, place_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT (iata) DO UPDATE SET name = excluded.name, city = excluded.city, "
        "country_code = excluded.country_code, lat = excluded.lat, lon = excluded.lon, size = excluded.size, "
        "place_id = excluded.place_id",
        [(a["iata"], a["name"], a["city"], a["country"], a["lat"], a["lon"], a["size"],
          owner.get(a["iata"]) or place_of[a["iata"]]) for a in airports])
    # The old place of a second airport (the "Beijing (PKX)" of an older database) owns no airport now: it is kept for the
    # rows that point at it, but no search or ranking finds it any more.
    conn.execute("UPDATE places SET search = '', intl = 0 WHERE airport_type IS NOT NULL AND "
                 "NOT EXISTS (SELECT 1 FROM airports a WHERE a.place_id = places.id)")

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
    # A database made before places were cities ("Brazzaville (BZV)", one place per airport): grouped into cities now, once
    # (the sign: Beijing's second airport, PKX, still has a place of its own instead of belonging to Beijing)
    if conn.execute("SELECT 1 FROM airports a JOIN places p ON p.id = a.place_id WHERE a.iata = ? AND p.name LIKE ? LIMIT 1", ("PKX", "%(PKX)%")).fetchone():
        return import_airports(conn)
    # ...or before airports were named for the city they serve (Turin's airport was "Caselle Torinese")
    if conn.execute("SELECT 1 FROM airports a JOIN places p ON p.id = a.place_id WHERE a.iata = ? AND p.name LIKE ? LIMIT 1", ("TRN", "Caselle%")).fetchone():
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
