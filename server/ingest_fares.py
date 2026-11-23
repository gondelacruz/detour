"""Pulls real cached flight prices from the Aviasales Data API (Travelpayouts) into the fares table.

Run from the repo root:   python -m server.ingest_fares            (uses DATABASE_URL if set, else the SQLite file)
                          python -m server.ingest_fares --month 2027-01 --origins Spain,Dubai --dry-run
Needs TRAVELPAYOUTS_TOKEN in the environment (or .env). The token is never printed.

For every route (origin place -> destination city) it stores the cheapest one-way price other users recently found,
with is_estimate = 0. The optimizer prefers these over the distance-model estimates. A route with no cached price keeps
whatever it had before. Stays are still modelled: the nightly stay is copied from the route's estimate row.
"""
import argparse
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone, date

from .db import connect, create_schema
from .seed import REPO

API = "https://api.travelpayouts.com"
SOURCE = "aviasales-cache"

# Aviasales city/airport code for every place we have. Countries use their main hub.
PLACE_CODES = {
    "Dubai": "DXB", "Abu Dhabi": "AUH", "Istanbul": "IST", "Tbilisi": "TBS", "Yerevan": "EVN", "Baku": "BAK",
    "Cairo": "CAI", "Amman": "AMM", "Athens": "ATH", "Rome": "ROM", "Barcelona": "BCN", "Madrid": "MAD",
    "Lisbon": "LIS", "Porto": "OPO", "Paris": "PAR", "London": "LON", "Berlin": "BER", "Vienna": "VIE",
    "Prague": "PRG", "Budapest": "BUD", "Kraków": "KRK", "Tirana": "TIA", "Sarajevo": "SJJ", "Belgrade": "BEG",
    "Amsterdam": "AMS", "Copenhagen": "CPH", "Bangkok": "BKK", "Tokyo": "TYO", "Kuala Lumpur": "KUL",
    "Almaty": "ALA", "Marrakech": "RAK", "Nairobi": "NBO",
    # Countries as origins: the biggest airport.
    "Spain": "MAD", "United Kingdom": "LON", "Egypt": "CAI", "Turkey": "IST", "Italy": "ROM", "Germany": "BER",
    "France": "PAR", "Jordan": "AMM", "India": "DEL", "Japan": "TYO", "Saudi Arabia": "RUH",
    "United Arab Emirates": "DXB",
}


def _ssl_context():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def read_token():
    if os.environ.get("TRAVELPAYOUTS_TOKEN"):
        return os.environ["TRAVELPAYOUTS_TOKEN"].strip()
    env = REPO / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("TRAVELPAYOUTS_TOKEN="):
                return line.split("=", 1)[1].strip()
    return ""


class RateLimited(Exception):
    pass


def aviasales_cheapest(token, origin, destination, month):
    """The cheapest cached one-way price for a route in a month: a dict with price, currency, departs_on, transfers,
    or None when nothing is cached. Raises RuntimeError on a real failure, RateLimited on HTTP 429."""
    params = {"origin": origin, "destination": destination, "departure_at": month, "one_way": "true",
              "unique": "false", "sorting": "price", "direct": "false", "limit": "1", "page": "1",
              "cy": "eur", "currency": "eur"}
    request = urllib.request.Request(f"{API}/aviasales/v3/prices_for_dates?{urllib.parse.urlencode(params)}")
    request.add_header("X-Access-Token", token)
    try:
        with urllib.request.urlopen(request, timeout=30, context=_ssl_context()) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        if err.code == 429:
            raise RateLimited()
        body = err.read().decode("utf-8", "replace")[:200].replace(token, "***")
        raise RuntimeError(f"HTTP {err.code}: {body}")
    except urllib.error.URLError as err:
        raise RuntimeError(f"Could not reach the API: {err.reason}")
    data = payload.get("data") if isinstance(payload, dict) else None
    rows = [r for r in (data if isinstance(data, list) else []) if isinstance(r.get("price"), (int, float))]
    if not rows:
        return None
    best = min(rows, key=lambda r: r["price"])
    return {"price": best["price"], "currency": str(payload.get("currency", "eur")).lower(),
            "departs_on": str(best.get("departure_at", ""))[:10] or None, "transfers": best.get("transfers")}


def next_month(today=None):
    today = today or date.today()
    year, month = (today.year + 1, 1) if today.month == 12 else (today.year, today.month + 1)
    return f"{year:04d}-{month:02d}"


def ingest(conn, fetch, month, origins=None, pause=0.12, log=print, now=None):
    """Fetches one price per route and stores it. `fetch(origin_code, destination_code, month)` returns what
    aviasales_cheapest returns. Returns counts."""
    now = now or datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    places = list(conn.execute("SELECT id, name, is_destination FROM places ORDER BY id"))
    wanted = {o.lower() for o in origins} if origins else None
    counts = {"routes": 0, "stored": 0, "no_price": 0, "errors": 0, "wrong_currency": 0}
    for origin in places:
        code = PLACE_CODES.get(origin["name"])
        if not code or (wanted and origin["name"].lower() not in wanted):
            continue
        for dest in places:
            dest_code = PLACE_CODES.get(dest["name"])
            if not dest["is_destination"] or dest["id"] == origin["id"] or not dest_code or dest_code == code:
                continue
            counts["routes"] += 1
            result = None
            for attempt in range(4):
                try:
                    result = fetch(code, dest_code, month)
                    break
                except RateLimited:
                    time.sleep(2 ** attempt * 5 if pause else 0)
                except RuntimeError as err:
                    counts["errors"] += 1
                    log(f"  {origin['name']} -> {dest['name']}: {err}")
                    break
            time.sleep(pause)
            if result is None:
                counts["no_price"] += 1
                continue
            if result["currency"] != "eur":
                counts["wrong_currency"] += 1
                continue
            stay = conn.execute("SELECT stay_nightly_eur FROM fares WHERE origin_id = ? AND destination_id = ? "
                                "AND is_estimate = 1 ORDER BY snapshot_at DESC LIMIT 1",
                                (origin["id"], dest["id"])).fetchone()
            if not stay:  # no modelled stay for this route: use the destination's, from any other origin
                stay = conn.execute("SELECT stay_nightly_eur FROM fares WHERE destination_id = ? LIMIT 1",
                                    (dest["id"],)).fetchone()
            nightly = stay["stay_nightly_eur"] if stay else 60
            conn.execute("DELETE FROM fares WHERE origin_id = ? AND destination_id = ? AND source = ?",
                         (origin["id"], dest["id"], SOURCE))
            conn.execute("INSERT INTO fares (origin_id, destination_id, travel_date, flight_eur, stay_nightly_eur, "
                         "source, is_estimate, snapshot_at, departs_on, transfers, stay_is_estimate) "
                         "VALUES (?, ?, NULL, ?, ?, ?, 0, ?, ?, ?, 1)",
                         (origin["id"], dest["id"], round(result["price"]), nightly, SOURCE, now,
                          result["departs_on"], result["transfers"]))
            conn.commit()
            counts["stored"] += 1
        log(f"{origin['name']}: done ({counts['stored']} stored so far)")
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--month", default=next_month(), help="departure month, YYYY-MM (default: next month)")
    parser.add_argument("--origins", help="comma-separated place names to fetch from (default: all)")
    parser.add_argument("--dry-run", action="store_true", help="fetch and count, but store nothing")
    args = parser.parse_args()
    token = read_token()
    if not token:
        sys.exit("TRAVELPAYOUTS_TOKEN is not set (environment variable or .env).")
    conn = connect()
    create_schema(conn)
    if not conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"]:
        sys.exit("The database is empty. Run: python -m server.seed")
    if args.dry_run:
        conn.commit = lambda: conn.rollback()  # nothing is kept
    print(f"Fetching {args.month} prices into {'Postgres' if conn.kind == 'postgres' else 'SQLite'}"
          f"{' (dry run)' if args.dry_run else ''}")
    counts = ingest(conn, lambda o, d, m: aviasales_cheapest(token, o, d, m), args.month,
                    args.origins.split(",") if args.origins else None)
    print(counts)
    if counts["routes"] and counts["errors"] > counts["routes"] / 2:
        sys.exit("More than half of the requests failed. Check the token and the network.")


if __name__ == "__main__":
    main()
