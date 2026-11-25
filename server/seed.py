"""Fills the database from the front-end data files.  Run from the repo root:  python -m server.seed

Safe to run again, also on a database that already holds real prices: countries, places and visa rules are
refreshed in place, and only the ESTIMATED fares (a distance model) are rebuilt. Real fares are never touched.
"""
import hashlib
import json
import math
import subprocess
from datetime import datetime, timezone

from . import airports
from .costs import daily_costs
from .db import DB_PATH, HERE, connect, create_schema

REPO = HERE.parent
SEED_DIR = HERE / "seed"

VISA_SOURCE = "Passport Index (imorte/passport-index-data, MIT licence)"
VISA_VERIFIED = "2026-02-17"  # the date in the header of visa-data.js
FARE_SOURCE = "estimate-distance-model"

# Passport codes the visa data has but the front-end country list does not.
EXTRA_COUNTRY_NAMES = {"HK": "Hong Kong", "MO": "Macao", "PS": "Palestine", "XK": "Kosovo", "TW": "Taiwan"}


def load(name):
    path = SEED_DIR / name
    if not path.exists():
        subprocess.run(["node", str(REPO / "tools" / "export_data.js")], check=True, cwd=REPO)
    return json.loads(path.read_text())


def unit(*parts):
    """A stable number in [0, 1) from some text, so seeded prices do not change between runs."""
    digest = hashlib.sha256("|".join(parts).encode()).digest()
    return int.from_bytes(digest[:8], "big") / 2**64


def km_between(a, b):
    rad = math.radians
    d_lat, d_lon = rad(b["lat"] - a["lat"]), rad(b["lon"] - a["lon"])
    h = math.sin(d_lat / 2) ** 2 + math.cos(rad(a["lat"])) * math.cos(rad(b["lat"])) * math.sin(d_lon / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def model_flight_eur(origin, dest):
    """The modelled one-way fare between two places (rows or dicts with name, lat, lon), or None when they are under
    50 km apart. The same number every time, so the seeded prices and the ones worked out on request agree."""
    km = km_between(origin, dest)
    if km < 50:
        return None
    base = 70 + km * 0.09
    return round(base * (0.85 + unit(origin["name"], dest["name"]) * 0.4) / 5) * 5


def seed(conn):
    countries = load("countries.json")
    cities = load("cities.json")
    origin_countries = load("origin_countries.json")
    visa = load("visa.json")

    create_schema(conn)

    code_of = {c["name"]: c["code"].upper() for c in countries}
    rows = {c["code"].upper(): c["name"] for c in countries}
    for passport in visa["matrix"]:
        rows.setdefault(passport, EXTRA_COUNTRY_NAMES.get(passport, passport))
    conn.executemany("INSERT INTO countries (code, name) VALUES (?, ?) "
                     "ON CONFLICT (code) DO UPDATE SET name = excluded.name", sorted(rows.items()))

    places = []
    for c in cities:
        places.append((c["name"], "city", code_of[c["country"]], c["lat"], c["lon"], c.get("region"),
                       c.get("wiki"), json.dumps(c.get("highlights", [])), 1))
    for c in origin_countries:
        places.append((c["name"], "country", code_of[c["name"]], c["lat"], c["lon"], None, None, "[]", 0))
    conn.executemany("INSERT INTO places (name, kind, country_code, lat, lon, region, wiki, highlights, is_destination) "
                     "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
                     "ON CONFLICT (name) DO UPDATE SET kind = excluded.kind, country_code = excluded.country_code, "
                     "lat = excluded.lat, lon = excluded.lon, region = excluded.region, wiki = excluded.wiki, "
                     "highlights = excluded.highlights, is_destination = excluded.is_destination", places)

    order, matrix, days = visa["order"], visa["matrix"], visa["days"]
    rules = []
    for passport, letters in matrix.items():
        for i, dest in enumerate(order):
            day = (days.get(passport) or {}).get(dest)
            rules.append((passport, dest, letters[i], day, VISA_SOURCE, VISA_VERIFIED))
    conn.execute("DELETE FROM visa_rules")
    conn.executemany("INSERT INTO visa_rules (passport, destination, status, days, source, verified_date) "
                     "VALUES (?, ?, ?, ?, ?, ?)", rules)

    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    airport_summary = airports.import_airports(conn)
    place_rows = conn.execute("SELECT * FROM places WHERE airport_type IS NULL").fetchall()
    conn.execute("DELETE FROM fares WHERE is_estimate = 1")
    fares = []
    for origin in place_rows:
        for dest in place_rows:
            if not dest["is_destination"] or dest["id"] == origin["id"]:
                continue
            flight = model_flight_eur(origin, dest)
            if flight is None:
                continue
            nightly = daily_costs(dest["country_code"])["stay"]
            fares.append((origin["id"], dest["id"], None, flight, nightly, FARE_SOURCE, 1, now))
    conn.executemany("INSERT INTO fares (origin_id, destination_id, travel_date, flight_eur, stay_nightly_eur, "
                     "source, is_estimate, snapshot_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", fares)
    real = conn.execute("SELECT COUNT(*) AS n FROM fares WHERE is_estimate = 0").fetchone()["n"]
    conn.commit()
    return {"countries": len(rows), "places": len(places), "visa_rules": len(rules), "estimated_fares": len(fares),
            "real_fares_kept": real, "airports": airport_summary["airports"]}


if __name__ == "__main__":
    conn = connect()
    print("Seeding", "the Postgres database" if conn.kind == "postgres" else DB_PATH)
    print(seed(conn))
