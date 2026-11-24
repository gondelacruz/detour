"""Pulls real cached flight prices from the Aviasales Data API (Travelpayouts) into the fares table.

Run from the repo root:   python -m server.ingest_fares            (uses DATABASE_URL if set, else the SQLite file)
                          python -m server.ingest_fares --month 2027-01 --origins Spain,Dubai --dry-run
Needs TRAVELPAYOUTS_TOKEN in the environment (or .env). The token is never printed.

For every route (origin place -> destination city) it stores the cheapest one-way price other users recently found,
with is_estimate = 0, one row for the cheapest ticket and one per departure day. The optimizer prefers these over the distance-model estimates. A route with no cached price keeps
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

from .codes import PLACE_CODES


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
    """The cheapest cached one-way prices for a route in a month, cheapest first, up to 30 tickets: a list of dicts
    with price, currency, departs_on, transfers (empty when nothing is cached).
    Raises RuntimeError on a real failure, RateLimited on HTTP 429."""
    params = {"origin": origin, "destination": destination, "departure_at": month, "one_way": "true",
              "unique": "false", "sorting": "price", "direct": "false", "limit": "30", "page": "1",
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
    currency = str(payload.get("currency", "eur")).lower()
    return [{"price": r["price"], "currency": currency, "departs_on": str(r.get("departure_at", ""))[:10] or None,
             "transfers": r.get("transfers")} for r in sorted(rows, key=lambda r: r["price"])]


def months_from(start, count=1):
    """['2026-12', '2027-01'] for months_from('2026-12', 2)."""
    year, month = int(start[:4]), int(start[5:7])
    out = []
    for _ in range(count):
        out.append(f"{year:04d}-{month:02d}")
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return out


def next_month(today=None):
    today = today or date.today()
    return months_from(f"{today.year:04d}-{today.month:02d}", 2)[1]


def ingest(conn, fetch, month, origins=None, pause=0.12, log=print, now=None, months=1):
    """Fetches the cheapest cached tickets of every route for `months` months from `month`, and stores them.
    `fetch(origin_code, destination_code, month)` returns a list of offers (or one offer, or None).
    Per route it keeps the cheapest overall (travel_date NULL) and the cheapest per departure day (travel_date set),
    so a search for particular dates can use the price for those days. Returns counts."""
    now = now or datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    places = list(conn.execute("SELECT id, name, is_destination FROM places ORDER BY id"))
    wanted = {o.lower() for o in origins} if origins else None
    counts = {"routes": 0, "stored": 0, "dated_rows": 0, "no_price": 0, "errors": 0, "wrong_currency": 0}
    for origin in places:
        code = PLACE_CODES.get(origin["name"])
        if not code or (wanted and origin["name"].lower() not in wanted):
            continue
        for dest in places:
            dest_code = PLACE_CODES.get(dest["name"])
            if not dest["is_destination"] or dest["id"] == origin["id"] or not dest_code or dest_code == code:
                continue
            counts["routes"] += 1
            offers, failed = [], False
            for one_month in months_from(month, months):
                result = None
                for attempt in range(4):
                    try:
                        result = fetch(code, dest_code, one_month)
                        break
                    except RateLimited:
                        time.sleep(2 ** attempt * 5 if pause else 0)
                    except RuntimeError as err:
                        counts["errors"] += 1
                        failed = True
                        log(f"  {origin['name']} -> {dest['name']}: {err}")
                        break
                time.sleep(pause)
                if isinstance(result, dict):
                    result = [result]
                offers.extend(result or [])
            if not offers:
                if not failed:
                    counts["no_price"] += 1
                continue
            offers = [o for o in offers if o["currency"] == "eur"]
            if not offers:
                counts["wrong_currency"] += 1
                continue
            stay = conn.execute("SELECT stay_nightly_eur FROM fares WHERE origin_id = ? AND destination_id = ? "
                                "AND is_estimate = 1 ORDER BY snapshot_at DESC LIMIT 1",
                                (origin["id"], dest["id"])).fetchone()
            if not stay:  # no modelled stay for this route: use the destination's, from any other origin
                stay = conn.execute("SELECT stay_nightly_eur FROM fares WHERE destination_id = ? LIMIT 1",
                                    (dest["id"],)).fetchone()
            nightly = stay["stay_nightly_eur"] if stay else 60
            cheapest = min(offers, key=lambda o: o["price"])
            per_day = {}
            for o in offers:
                if o["departs_on"] and (o["departs_on"] not in per_day or o["price"] < per_day[o["departs_on"]]["price"]):
                    per_day[o["departs_on"]] = o
            conn.execute("DELETE FROM fares WHERE origin_id = ? AND destination_id = ? AND source = ?",
                         (origin["id"], dest["id"], SOURCE))
            rows = [(None, cheapest)] + [(day, o) for day, o in sorted(per_day.items())]
            conn.executemany(
                "INSERT INTO fares (origin_id, destination_id, travel_date, flight_eur, stay_nightly_eur, source, "
                "is_estimate, snapshot_at, departs_on, transfers, stay_is_estimate) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1)",
                [(origin["id"], dest["id"], day, round(o["price"]), nightly, SOURCE, now, o["departs_on"], o["transfers"])
                 for day, o in rows])
            conn.commit()
            counts["stored"] += 1
            counts["dated_rows"] += len(per_day)
        log(f"{origin['name']}: done ({counts['stored']} routes stored so far)")
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--month", default=next_month(), help="departure month, YYYY-MM (default: next month)")
    parser.add_argument("--months", type=int, default=2, help="how many months from --month to fetch (default 2)")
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
                    args.origins.split(",") if args.origins else None, months=args.months)
    print(counts)
    if counts["routes"] and counts["errors"] > counts["routes"] / 2:
        sys.exit("More than half of the requests failed. Check the token and the network.")


if __name__ == "__main__":
    main()
