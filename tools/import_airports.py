"""Builds server/seed/airports.json from the OurAirports open data (public domain, https://ourairports.com/data/).

Run from the repo root:   python -m tools.import_airports              (downloads the two CSV files)
                          python -m tools.import_airports --airports a.csv --countries c.csv   (files you already have)

Kept: every airport that has an IATA code and scheduled passenger service, in OurAirports' own flag (large, medium and
small airports, and seaplane bases). Heliports and airfields without scheduled service are left out, and so are
airports that have closed, because OurAirports does not give them a code. The file is committed, so the server never
needs the internet to start; run this again to refresh it.
"""
import argparse
import csv
import io
import json
import sys
import urllib.request
from datetime import date
from pathlib import Path

BASE = "https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/"
OUT = Path(__file__).resolve().parent.parent / "server" / "seed" / "airports.json"
SIZE = {"large_airport": "L", "medium_airport": "M", "small_airport": "S", "seaplane_base": "W"}
FIELDS = ["iata", "name", "city", "country", "lat", "lon", "size", "continent"]


def read(path, url):
    if path:
        return Path(path).read_text(encoding="utf-8")
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Detour/1.0"}), timeout=120) as r:
        return r.read().decode("utf-8")


def build(airports_csv, countries_csv, today=None):
    names = {r["code"]: r["name"] for r in csv.DictReader(io.StringIO(countries_csv))}
    rows, seen = [], set()
    for r in csv.DictReader(io.StringIO(airports_csv)):
        code = (r["iata_code"] or "").strip().upper()
        if (len(code) != 3 or not code.isalpha() or r["scheduled_service"] != "yes" or r["type"] not in SIZE
                or not r["latitude_deg"] or not r["longitude_deg"] or code in seen):
            continue
        seen.add(code)
        rows.append([code, r["name"].strip(), r["municipality"].strip(), r["iso_country"], round(float(r["latitude_deg"]), 4),
                     round(float(r["longitude_deg"]), 4), SIZE[r["type"]], r["continent"]])
    rows.sort(key=lambda x: x[0])
    used = {r[3] for r in rows}
    return {"source": "OurAirports, public domain (https://ourairports.com/data/)",
            "downloaded": (today or date.today()).isoformat(),
            "fields": FIELDS,
            "countries": {c: names.get(c, c) for c in sorted(used)},
            "airports": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--airports", help="a local copy of airports.csv")
    parser.add_argument("--countries", help="a local copy of countries.csv")
    args = parser.parse_args()
    data = build(read(args.airports, BASE + "airports.csv"), read(args.countries, BASE + "countries.csv"))
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(data['airports'])} airports in {len(data['countries'])} countries -> {OUT}")


if __name__ == "__main__":
    sys.exit(main())
