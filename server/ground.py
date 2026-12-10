"""Going by land: high-speed trains, ordinary trains and buses between two places, as estimates. No web code in here.

Detour cannot look train or bus fares up (nothing here books them), so every figure is a model, said so wherever it is shown:

  route km    the straight line times 1.2 (rails and roads bend)
  time        route km at the mode's average speed, plus the time to get on (stations are in town, unlike airports)
  price       route km times a price per km: for high-speed trains a figure per country (typical saver fares, read from the
              operators' published fares in 2025-26: Renfe/Ouigo/Iryo, SNCF, Trenitalia/Italo, DB, China Railway, JR, Korail,
              THSR...); for ordinary trains and buses a world figure scaled by the country's price level (costs.price_level)

Where it can go: high-speed trains only inside a country with a network (or across the few borders they cross); ordinary
trains in countries with a usable passenger network; buses on land anywhere. Islands are the weak spot of a model with no map:
a list of island airports and island countries keeps Madrid from a bus to Mallorca, but it is not complete, so the page calls
every figure an estimate.

`options(a, b)`  the ways to go from place a to place b (dicts with name, country code, lat, lon), the best first.
`flying_hours(km)` door to door by plane, for the comparison.
`nearby(conn, place)`  places close enough by land for a day trip or a second stop, each with its best way there.
"""
import math

from . import costs

ROUTE_FACTOR = 1.2

# countries with high-speed lines between their main cities, and the saver fare per km on them (euros)
HSR_EUR_KM = {
    "ES": 0.075, "FR": 0.11, "IT": 0.095, "DE": 0.12, "BE": 0.14, "NL": 0.14, "AT": 0.10, "CH": 0.20, "GB": 0.20,
    "CN": 0.065, "HK": 0.16, "JP": 0.17, "KR": 0.085, "TW": 0.095, "TR": 0.04, "MA": 0.05, "SA": 0.09, "UZ": 0.03,
    "SE": 0.10, "PT": 0.06, "PL": 0.06, "CZ": 0.05, "RU": 0.05, "ID": 0.05, "IN": 0.03,
}
# the borders high-speed trains cross (both ways)
HSR_LINKS = {frozenset(p) for p in [
    ("FR", "ES"), ("FR", "BE"), ("FR", "DE"), ("FR", "IT"), ("FR", "CH"), ("FR", "GB"), ("BE", "NL"), ("BE", "DE"), ("BE", "GB"),
    ("NL", "DE"), ("DE", "AT"), ("DE", "CH"), ("CH", "IT"), ("AT", "IT"), ("CN", "HK"),
]}
# countries with ordinary passenger trains worth suggesting between cities (most of Europe and a few more)
RAIL = set(HSR_EUR_KM) | {
    "IE", "DK", "NO", "FI", "HU", "SK", "SI", "HR", "RO", "BG", "RS", "BA", "ME", "MK", "AL", "GR", "LU", "EE", "LV", "LT",
    "UA", "BY", "MD", "GE", "AM", "AZ", "KZ", "VN", "TH", "MY", "SG", "LK", "EG", "TN", "DZ", "US", "CA", "AU", "NZ", "MX",
    "AR", "CL", "PE", "BO", "MN", "KH", "LA", "PK", "BD", "IR", "JO", "IL", "KE", "TZ", "ZA", "MO",
}
# ordinary trains across a border (Europe's network, and a few more)
EUROPE_RAIL = {
    "ES", "PT", "FR", "BE", "NL", "LU", "DE", "AT", "CH", "IT", "DK", "SE", "NO", "FI", "PL", "CZ", "SK", "HU", "SI", "HR",
    "RO", "BG", "RS", "BA", "ME", "MK", "GR", "EE", "LV", "LT", "UA", "MD", "TR",
}
OTHER_RAIL_LINKS = {frozenset(p) for p in [("CN", "HK"), ("CN", "VN"), ("MY", "SG"), ("TH", "MY"), ("TH", "LA"), ("CN", "LA"), ("US", "CA")]}
# places on islands (by airport code) and island countries: no train, and no bus to the mainland
ISLAND_AIRPORTS = {
    "PMI", "IBZ", "MAH", "LPA", "TFS", "TFN", "ACE", "FUE", "SPC", "GMZ", "VDE", "FNC", "PDL", "TER", "HOR", "AJA", "BIA", "CLY",
    "FSC", "CAG", "OLB", "AHO", "PMO", "CTA", "TPS", "MLA", "HER", "CHQ", "JTR", "JMK", "RHO", "KGS", "CFU", "ZTH", "EFL",
    "SMI", "JSI", "LCA", "PFO", "ECN", "KEF", "TOS", "LYR", "JER", "GCI", "IOM", "SYY", "KOI", "LSI", "BFS", "BHD", "DUB",
    "ORK", "SNN", "OKA", "ISG", "MMY", "CTS", "FUK", "KOJ", "HAK", "SYX", "HNL", "OGG", "KOA", "LIH", "SJU", "DPS", "LOP",
    "TPE", "KHH", "RMQ", "CEB", "MNL", "CMB", "MLE", "MRU", "RUN", "SEZ", "ZNZ", "TNR", "CUN", "KIN", "PUJ", "SDQ", "HAV",
}
# airports in a high-speed country that its fast lines do not reach (Shikoku in Japan)
NO_HSR_AIRPORTS = {"TKS", "TAK", "MYJ", "KCZ"}
ISLAND_COUNTRIES = {"IS", "IE", "MT", "CY", "JP", "LK", "MV", "PH", "NZ", "TW", "CU", "JM", "MU", "SC", "MG", "FJ", "BS", "BB"}
BUS_MAX_KM = 900
TRAIN_MAX_KM = 1300
SPEED = {"hsr": 210, "train": 85, "bus": 65}
BOARD = {"hsr": 0.5, "train": 0.4, "bus": 0.3}
NAME = {"hsr": "High-speed train", "train": "Train", "bus": "Bus"}
# networks whose fast trains average well under the 210 km/h of Spain, France or China (tilting trains, mixed lines)
HSR_SPEED = {"PT": 120, "PL": 130, "CZ": 110, "SE": 140, "RU": 160, "IN": 110, "UZ": 150, "TR": 160, "GB": 170, "CH": 130,
             "AT": 150, "NL": 160, "SA": 200, "MA": 190, "ID": 230}


def km(a, b):
    lat1, lon1, lat2, lon2 = map(math.radians, (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(min(1.0, h)))


def flying_hours(distance_km):
    """Door to door by plane: to the airport and through it, the flight, and into town."""
    return round(2.5 + distance_km / 750 + 0.5, 1)


def _code(p):
    return (p.get("country_code") or p.get("country") or "").upper()[:2]


def _island(p):
    return (p.get("iata") or "").upper() in ISLAND_AIRPORTS


def _scale(code):
    index, known = costs.price_level(code)
    return min(1.6, max(0.35, (index if known else 100) / 100))


def _same_land(a, b):
    ca, cb = _code(a), _code(b)
    if _island(a) or _island(b):
        return False
    if ca == cb:
        return True
    return ca not in ISLAND_COUNTRIES and cb not in ISLAND_COUNTRIES


def _price(mode, ca, cb, route):
    if mode == "hsr":
        per = (HSR_EUR_KM.get(ca, 0.1) + HSR_EUR_KM.get(cb, 0.1)) / 2
        base = max(8, route * per)
    elif mode == "train":
        base = max(5, route * 0.07 * (_scale(ca) + _scale(cb)) / 2)
    else:
        base = max(4, route * 0.045 * (_scale(ca) + _scale(cb)) / 2)
    return {"low": int(round(base * 0.8)), "high": int(round(base * 1.3))}


def options(a, b):
    """The ways by land from a to b, the quickest first: [{mode, name, hours, km, price: {low, high}}]. [] when there is none
    (water between them, or too far)."""
    distance = km(a, b)
    if distance < 15:
        return []
    route = distance * ROUTE_FACTOR
    ca, cb = _code(a), _code(b)
    if not _same_land(a, b):
        # Britain and the Channel tunnel: London to Paris or Brussels is a train, not a ferry
        if not ({ca, cb} in ({"GB", "FR"}, {"GB", "BE"}) and not _island(a) and not _island(b)):
            return []
    modes = []
    pair = frozenset((ca, cb))
    hsr_ok = not ({(a.get("iata") or "").upper(), (b.get("iata") or "").upper()} & NO_HSR_AIRPORTS) and (ca in HSR_EUR_KM and cb in HSR_EUR_KM and (ca == cb or pair in HSR_LINKS)) and 60 <= distance <= TRAIN_MAX_KM
    if hsr_ok:
        modes.append("hsr")
    train_ok = ca in RAIL and cb in RAIL and (ca == cb or (ca in EUROPE_RAIL and cb in EUROPE_RAIL) or pair in OTHER_RAIL_LINKS)
    if train_ok and not hsr_ok and distance <= TRAIN_MAX_KM:
        modes.append("train")
    if distance <= BUS_MAX_KM and pair != frozenset(("GB", "FR")) and pair != frozenset(("GB", "BE")):
        modes.append("bus")
    out = []
    for mode in modes:
        speed = SPEED[mode]
        if mode == "hsr":
            speed = min(HSR_SPEED.get(ca, speed), HSR_SPEED.get(cb, speed))
        hours = BOARD[mode] + route / speed
        out.append({"mode": mode, "name": NAME[mode], "hours": round(hours, 1), "km": int(round(route)), "price": _price(mode, ca, cb, route)})
    out.sort(key=lambda o: o["hours"])
    return out


def compare(a, b, flight_eur=None):
    """The ways by land and whether one beats flying: {options, flying_hours, best, better_than_flying, why}."""
    found = options(a, b)
    distance = km(a, b)
    fly = flying_hours(distance)
    best = found[0] if found else None
    better = False
    why = ""
    if best:
        cheaper = flight_eur is not None and best["price"]["high"] < flight_eur
        if best["hours"] <= fly + 0.3:
            better = True
            why = f"{best['name']} is about as quick as flying once airports are counted"
        elif best["hours"] <= 4 and (cheaper or flight_eur is None):
            better = True
            why = f"{best['name']} takes {hours_text(best['hours'])}, city centre to city centre"
        elif cheaper and best["hours"] <= 6:
            better = True
            why = f"{best['name']} is cheaper and takes {hours_text(best['hours'])}"
    return {"options": found, "flying_hours": fly, "km": int(round(distance)), "best": best, "better_than_flying": better, "why": why}


def hours_text(hours):
    whole = int(hours)
    minutes = int(round((hours - whole) * 60 / 5) * 5)
    if minutes == 60:
        whole, minutes = whole + 1, 0
    if not whole:
        return f"{minutes} min"
    return f"{whole} h" + (f" {minutes:02d}" if minutes else "")


# Famous places that have no airport of their own, so the places table does not hold them: the classic day trips by train
EXTRA_PLACES = [
    ("Toledo", "ES", 39.8628, -4.0273), ("Segovia", "ES", 40.9429, -4.1088), ("Córdoba", "ES", 37.8882, -4.7794),
    ("Cádiz", "ES", 36.5271, -6.2886), ("Granada", "ES", 37.1773, -3.5986), ("San Sebastián", "ES", 43.3183, -1.9812),
    ("Kyoto", "JP", 35.0116, 135.7681), ("Nara", "JP", 34.6851, 135.8048), ("Kamakura", "JP", 35.3192, 139.5467),
    ("Nikko", "JP", 36.7199, 139.6982), ("Hiroshima", "JP", 34.3853, 132.4553), ("Florence", "IT", 43.7696, 11.2558),
    ("Siena", "IT", 43.3188, 11.3308), ("Verona", "IT", 45.4384, 10.9916), ("Bruges", "BE", 51.2093, 3.2247),
    ("Ghent", "BE", 51.0543, 3.7174), ("Oxford", "GB", 51.752, -1.2577), ("Bath", "GB", 51.3811, -2.359),
    ("Cambridge", "GB", 52.2053, 0.1218), ("Sintra", "PT", 38.8029, -9.3817), ("Suzhou", "CN", 31.2989, 120.5853),
    ("Hangzhou", "CN", 30.2741, 120.1551), ("Salzburg", "AT", 47.8095, 13.055), ("Versailles", "FR", 48.8049, 2.1204),
    ("Avignon", "FR", 43.9493, 4.8055), ("Gyeongju", "KR", 35.8562, 129.2247), ("Kraków", "PL", 50.0647, 19.945),
    ("Agra", "IN", 27.1767, 78.0081), ("Ayutthaya", "TH", 14.3532, 100.5689), ("Malacca", "MY", 2.1896, 102.2501),
]


# Well-known cities that the places table holds only as an airport town (no guide), worth a day or a few nights by land: with
# the destinations and the classic day trips above, the only places a long stay's day trip goes to (not "Omitama" for Tokyo)
KNOWN_CITIES = {
    "shenzhen", "hong kong", "macau", "guilin", "xiamen", "zhuhai", "foshan", "hangzhou", "suzhou", "nanjing", "shanghai", "beijing",
    "tianjin", "xi'an", "chengdu", "chongqing", "wuhan", "changsha", "guangzhou", "qingdao", "harbin", "kunming", "fuzhou",
    "zaragoza", "bilbao", "valencia", "seville", "malaga", "alicante", "girona", "barcelona", "madrid", "granada", "salamanca",
    "porto", "lisbon", "faro", "coimbra", "bordeaux", "lyon", "marseille", "nice", "strasbourg", "lille", "nantes", "toulouse",
    "montpellier", "avignon", "milan", "turin", "venice", "bologna", "naples", "pisa", "genoa", "verona", "trieste", "bari",
    "munich", "hamburg", "frankfurt", "cologne", "dresden", "leipzig", "nuremberg", "stuttgart", "salzburg", "innsbruck", "graz",
    "zurich", "geneva", "basel", "bern", "lucerne", "brussels", "antwerp", "rotterdam", "amsterdam", "the hague", "utrecht",
    "edinburgh", "glasgow", "manchester", "liverpool", "york", "cardiff", "bristol", "brno", "bratislava", "vienna", "budapest",
    "krakow", "kraków", "warsaw", "gdansk", "wroclaw", "ljubljana", "zagreb", "split", "copenhagen", "malmo", "gothenburg",
    "stockholm", "oslo", "helsinki", "tallinn", "riga", "vilnius", "kyoto", "nara", "osaka", "kobe", "nagoya", "hiroshima",
    "fukuoka", "kanazawa", "sendai", "yokohama", "busan", "seoul", "gyeongju", "taipei", "taichung", "tainan", "kaohsiung",
    "chiang mai", "ayutthaya", "hua hin", "pattaya", "kuala lumpur", "malacca", "penang", "singapore", "hanoi", "hue", "da nang",
    "hoi an", "ho chi minh city", "agra", "jaipur", "delhi", "new delhi", "samarkand", "bukhara", "tashkent", "ankara", "izmir",
    "istanbul", "fez", "rabat", "casablanca", "marrakech", "tangier", "boston", "philadelphia", "washington", "new york",
    "montreal", "toronto", "ottawa", "quebec city", "batumi", "kutaisi", "yerevan", "tbilisi", "thessaloniki", "plovdiv",
}


def nearby(conn, place, max_hours=3.5, limit=6):
    """Places to reach by land from a place (a dict with name, lat, lon, country_code): [{name, country, lat, lon, km, best,
    options, day_trip, known}] (known: a destination Detour knows or a classic day trip, not just a town with an airport), the best known and quickest first. A day trip is two hours or less each way."""
    lat, lon = place["lat"], place["lon"]
    box = 4.5   # degrees: about 450 km north and south, wider than any trip under the time limit
    rows = conn.execute(
        "SELECT p.name, p.lat, p.lon, p.iata, p.country_code, p.is_destination, p.airport_type, c.name AS country "
        "FROM places p JOIN countries c ON c.code = p.country_code "
        "WHERE (p.is_destination = 1 OR p.intl = 1) AND p.lat BETWEEN ? AND ? AND p.lon BETWEEN ? AND ?",
        (lat - box, lat + box, lon - box * 1.6, lon + box * 1.6)).fetchall()
    names = {r["code"]: r["name"] for r in conn.execute("SELECT code, name FROM countries").fetchall()}
    candidates = [dict(r) for r in rows]
    for name, code, plat, plon in EXTRA_PLACES:
        if abs(plat - lat) <= box and abs(plon - lon) <= box * 1.6:
            candidates.append({"name": name, "lat": plat, "lon": plon, "iata": "", "country_code": code, "is_destination": 1,
                               "airport_type": "", "country": names.get(code, code), "classic": True})
    home = place["name"].split(",")[0].strip().lower()
    seen = {home}
    out = []
    for c in candidates:
        short = c["name"].split(",")[0].strip()
        # under 25 km is the city's own airport or a suburb, but a classic day trip (Sintra from Lisbon) can be that close
        if short.lower() in seen or km(place, c) < (15 if c.get("classic") else 25):
            continue
        found = options(place, c)
        if not found:
            continue
        best = min(found, key=lambda o: o["hours"])
        if best["hours"] > max_hours:
            continue
        seen.add(short.lower())
        known = bool(c.get("classic") or c.get("is_destination") or short.lower() in KNOWN_CITIES)
        size = {"L": 0, "M": 1, "S": 2}.get(c.get("airport_type") or "", 0 if c.get("is_destination") else 2)
        out.append({"name": short, "country": c["country"], "lat": c["lat"], "lon": c["lon"], "km": int(round(km(place, c))),
                    "best": best, "options": found, "day_trip": best["hours"] <= 2.0,
                    "known": known, "_rank": (not known, size, best["hours"])})
    out.sort(key=lambda o: o["_rank"])
    for o in out:
        del o["_rank"]
    return out[:limit]
