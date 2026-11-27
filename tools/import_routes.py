#!/usr/bin/env python3
"""Builds server/seed/international.json: which airports have scheduled flights to another country, and to how many.

The data is Jonty's airline-route-data (https://github.com/Jonty/airline-route-data), one JSON file of every passenger airport and
its outbound airline routes, rebuilt weekly from flightsfrom.com. An airport is "international" when at least one of its routes
ends in a different country; the file keeps, for each such airport, the number of different countries it flies to.

    python3 tools/import_routes.py                  downloads the file and writes server/seed/international.json
    python3 tools/import_routes.py --from routes.json   uses a copy you already have

Run it again whenever you want the list refreshed (a few times a year is plenty), then `python -m server.seed` or just restart the
server: the places table picks it up on start (see server/airports.py). Standard library only.
"""
import argparse
import json
import sys
import urllib.request
from datetime import date
from pathlib import Path

URL = "https://raw.githubusercontent.com/Jonty/airline-route-data/main/airline_routes.json"
OUT = Path(__file__).resolve().parent.parent / "server" / "seed" / "international.json"


def international(routes):
    """{iata: number of other countries it has routes to}, for airports with at least one."""
    country = {code: a.get("country_code") for code, a in routes.items()}
    found = {}
    for code, airport in routes.items():
        mine = country.get(code)
        if not mine:
            continue
        others = {country[r["iata"]] for r in airport.get("routes", []) if country.get(r.get("iata")) and country[r["iata"]] != mine}
        if others:
            found[code] = len(others)
    return found


def main():
    parser = argparse.ArgumentParser(description="Which airports fly to another country")
    parser.add_argument("--from", dest="source", help="a local copy of airline_routes.json")
    parser.add_argument("--out", default=str(OUT))
    args = parser.parse_args()
    if args.source:
        routes = json.loads(Path(args.source).read_text(encoding="utf-8"))
    else:
        request = urllib.request.Request(URL, headers={"User-Agent": "detour-import/1.0"})
        with urllib.request.urlopen(request, timeout=120) as response:
            routes = json.loads(response.read())
    found = international(routes)
    if len(found) < 500:
        sys.exit(f"Only {len(found)} international airports found: the file does not look right, nothing written.")
    data = {"source": "Jonty/airline-route-data (flightsfrom.com), https://github.com/Jonty/airline-route-data",
            "downloaded": date.today().isoformat(),
            "meaning": "airports with at least one scheduled route to another country, and how many countries they fly to",
            "airports": dict(sorted(found.items()))}
    Path(args.out).write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(found)} international airports written to {args.out}")


if __name__ == "__main__":
    main()
