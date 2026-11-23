#!/usr/bin/env python3
"""Tests the Aviasales Data API (Travelpayouts) for Detour: for each origin, how many of our destination cities
come back with a real cached one-way price, and how those prices compare with our estimates.

Run from the repo root (needs only Python 3, no installs):
    python3 tools/check_fares.py
    python3 tools/check_fares.py --origins DXB,SHJ,AUH,MAD --month 2026-12
Reads TRAVELPAYOUTS_TOKEN from the environment, or from .env. The token is never printed.
"""
import argparse
import json
import os
import sqlite3
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))

# Our destination cities -> the city code the API uses.
CITY_CODES = {
    "Dubai": "DXB", "Abu Dhabi": "AUH", "Istanbul": "IST", "Tbilisi": "TBS", "Yerevan": "EVN", "Baku": "BAK",
    "Cairo": "CAI", "Amman": "AMM", "Athens": "ATH", "Rome": "ROM", "Barcelona": "BCN", "Madrid": "MAD",
    "Lisbon": "LIS", "Porto": "OPO", "Paris": "PAR", "London": "LON", "Berlin": "BER", "Vienna": "VIE",
    "Prague": "PRG", "Budapest": "BUD", "Kraków": "KRK", "Tirana": "TIA", "Sarajevo": "SJJ", "Belgrade": "BEG",
    "Amsterdam": "AMS", "Copenhagen": "CPH", "Bangkok": "BKK", "Tokyo": "TYO", "Kuala Lumpur": "KUL",
    "Almaty": "ALA", "Marrakech": "RAK", "Nairobi": "NBO",
}
CODE_CITIES = {code: city for city, code in CITY_CODES.items()}
# The origin airports and the place in our database whose estimates we compare with (None: no equivalent).
ORIGIN_PLACE = {"DXB": "Dubai", "SHJ": None, "AUH": "Abu Dhabi", "MAD": "Madrid"}
API = "https://api.travelpayouts.com"


def ssl_context():
    """Uses the certifi certificate list when it is installed. Python from python.org on macOS has no list of its own
    until 'Install Certificates.command' is run, which makes every https request fail with CERTIFICATE_VERIFY_FAILED."""
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def read_token():
    if os.environ.get("TRAVELPAYOUTS_TOKEN"):
        return os.environ["TRAVELPAYOUTS_TOKEN"]
    env = REPO / ".env"
    if env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("TRAVELPAYOUTS_TOKEN="):
                return line.split("=", 1)[1].strip()
    return ""


def get_json(base, path, params, token):
    """One GET. The token goes in a header; if the API refuses that, it is sent as a parameter instead."""
    for use_header in (True, False):
        query = dict(params) if use_header else {**params, "token": token}
        request = urllib.request.Request(f"{base}{path}?{urllib.parse.urlencode(query)}")
        if use_header:
            request.add_header("X-Access-Token", token)
        try:
            with urllib.request.urlopen(request, timeout=30, context=ssl_context()) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            if err.code in (401, 403) and use_header:
                continue
            body = err.read().decode("utf-8", "replace")[:300].replace(token, "***")
            raise RuntimeError(f"HTTP {err.code}: {body}")
        except urllib.error.URLError as err:
            hint = ""
            if "CERTIFICATE_VERIFY_FAILED" in str(err.reason):
                hint = (" Fix: run 'python3 -m pip install certifi', or double-click 'Install Certificates.command'"
                        " in Applications > Python 3.x. Do not turn certificate checking off.")
            raise RuntimeError(f"Could not reach the API: {err.reason}.{hint}")
    raise RuntimeError("The API refused the token (401/403). Check the token and that the Aviasales program is connected.")


def offers(payload):
    """The list of price entries, whether the API sends a list or a dict keyed by destination."""
    data = payload.get("data", payload) if isinstance(payload, dict) else payload
    if isinstance(data, dict):
        return [{"destination": key, **value} if isinstance(value, dict) else {"destination": key} for key, value in data.items()]
    return data if isinstance(data, list) else []


def cheapest(base, origin, code, month, currency, token):
    """The cheapest one-way price other users recently found for one route, as (price, entry, response currency)."""
    payload = get_json(base, "/aviasales/v3/prices_for_dates", {
        "origin": origin, "destination": code, "departure_at": month, "one_way": "true", "unique": "false",
        "sorting": "price", "direct": "false", "limit": "1", "page": "1",
        # The API's own example uses cy, other methods use currency, so both are sent. The answer says which it used.
        "cy": currency, "currency": currency,
    }, token)
    rows = [r for r in offers(payload) if isinstance(r.get("price", r.get("value")), (int, float))]
    if not rows:
        return None
    best = min(rows, key=lambda r: r.get("price", r.get("value")))
    return best.get("price", best.get("value")), best, str(payload.get("currency", currency)).lower()


def estimates():
    """Our modelled one-way fares, from an in-memory copy of the seeded database."""
    from server import optimizer, seed
    from server.db import create_schema
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    create_schema(conn)
    seed.seed(conn)
    return conn, optimizer


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--origins", default="DXB,SHJ,AUH,MAD")
    parser.add_argument("--month", default=None, help="departure month, YYYY-MM (default: next month)")
    parser.add_argument("--currency", default="eur")
    parser.add_argument("--pause", type=float, default=0.2, help="seconds between requests")
    parser.add_argument("--base-url", default=API, help="for testing against a fake server")
    args = parser.parse_args()

    token = read_token()
    if not token:
        sys.exit("No token found. Put TRAVELPAYOUTS_TOKEN=... in the .env file in the repo root.")
    today = date.today()
    month = args.month or f"{today.year + (today.month == 12)}-{(today.month % 12) + 1:02d}"
    conn, optimizer = estimates()
    total_cities = len(CITY_CODES)
    wrong_currency = set()

    print(f"Cheapest one-way price per route found by users recently, departing {month}, in {args.currency.upper()}.")
    print(f"{total_cities} destination cities per origin, one request per route, so this takes about a minute.\n")
    summary = []
    for origin in (o.strip().upper() for o in args.origins.split(",") if o.strip()):
        place = ORIGIN_PLACE.get(origin)
        ours = optimizer.fares_from(conn, place, nights=0)["fares"] if place else {}
        found, errors = {}, []
        for city, code in CITY_CODES.items():
            if code == origin or city == place:
                continue
            try:
                hit = cheapest(args.base_url, origin, code, month, args.currency, token)
            except RuntimeError as err:
                errors.append(str(err))
                if not found and len(errors) >= 3:
                    break  # the same failure again and again: stop early and report it
                time.sleep(args.pause)
                continue
            if hit:
                price, entry, currency = hit
                found[city] = (price, entry)
                if currency != args.currency.lower():
                    wrong_currency.add(currency)
            time.sleep(args.pause)

        if errors and not found:
            print(f"{origin}: FAILED. {errors[0]}\n")
            summary.append((origin, None, None))
            continue
        print(f"{origin}: {len(found)} of {total_cities - (1 if place else 0)} routes have a price"
              + ("" if place else "   (no matching origin in our estimates, so no comparison)")
              + (f"   [{len(errors)} requests failed: {errors[0]}]" if errors else ""))
        ratios = []
        for city in sorted(found, key=lambda c: found[c][0]):
            price, entry = found[city]
            est = ours.get(city, {}).get("flight")
            if est:
                ratios.append(price / est)
            stops = entry.get("transfers")
            when = str(entry.get("departure_at", ""))[:10]
            extra = f"   our estimate {est}" if est else ""
            print(f"  {city:13} {price:>7.0f}  ({'direct' if stops == 0 else f'{stops} stop(s)' if stops is not None else 'stops unknown'}, departs {when}){extra}")
        missing = [c for c in CITY_CODES if c not in found and c != place and CITY_CODES[c] != origin]
        if missing:
            print(f"  no price: {', '.join(missing)}")
        print()
        ratios.sort()
        summary.append((origin, len(found), ratios[len(ratios) // 2] if ratios else None))

    print("Summary")
    for origin, count, ratio in summary:
        if count is None:
            print(f"  {origin}: failed")
        else:
            note = f", real prices are typically {ratio:.2f}x our estimates (median)" if ratio and not wrong_currency else ""
            print(f"  {origin}: {count} routes priced{note}")
    if wrong_currency:
        print(f"\nWARNING: the API answered in {', '.join(sorted(wrong_currency))}, not {args.currency.upper()}. "
              "Those prices are NOT euros, so do not compare them with our estimates.")


if __name__ == "__main__":
    main()
