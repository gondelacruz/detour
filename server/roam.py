"""Roam in the v2 app: the world map of visas and prices for a group (the v1 "Explore the map" tool).

world() answers, for every country, what the group needs to get in (each person's best passport, the strictest across the
group, as in visa.py) and what it costs to fly there (the average round trip per person to the country's cities, and its
cheapest city), for the people and dates in Roam's search bar:

  {"people": n, "priced": n, "countries": {"ES": {"name": "Spain", "visa": {"group", "label"} | None,
                                                  "price": 140 | None, "city": "Málaga", "city_price": 96}}}
"""

from datetime import date, timedelta

from . import airports, ground, optimizer
from .visa import GROUP_ORDER, STATUS_LABEL, group_group, traveller_check

GROUP_LABEL = {"free": "Visa free", "electronic": "e-Visa or ETA", "visa": "Visa needed", "banned": "Not allowed"}


def _passport_codes(conn, names):
    """Country codes for passports given by name or code; unknown ones are left out."""
    out = []
    for n in names or []:
        n = str(n or "").strip()
        if not n:
            continue
        row = conn.execute("SELECT code FROM countries WHERE upper(code) = upper(?) OR lower(name) = lower(?)", (n, n)).fetchone()
        if row and row["code"].upper() not in out:
            out.append(row["code"].upper())
    return out


def _visa_zones(conn, visas):
    """Held visas as visa.held_visa takes them: the zone as SCHENGEN or a country code; unknown places are left out."""
    out = []
    for v in (visas or [])[:8]:
        zone = str((v or {}).get("zone") or "").strip()
        if zone.lower() == "schengen":
            code = "SCHENGEN"
        else:
            codes = _passport_codes(conn, [zone])
            code = codes[0] if codes else None
        if code:
            out.append({"zone": code, "until": (v or {}).get("until") or None})
    return out


def _people(conn, travellers):
    people = []
    for t in travellers[:12]:
        origin = None
        if t.get("from"):
            try:
                origin = optimizer._place(conn, t["from"])
            except ValueError:
                origin = None
        people.append({"name": t.get("name") or "", "origin": origin, "passports": _passport_codes(conn, t.get("passports")),
                       "visas": _visa_zones(conn, t.get("visas"))})
    return people


def world(conn, travellers, depart=None, nights=0):
    people = _people(conn, travellers)

    countries = {r["code"].upper(): {"name": r["name"], "visa": None, "price": None} for r in conn.execute("SELECT code, name FROM countries")}

    # Visas: each person's best passport, the strictest across the group
    with_passports = [p for p in people if p["passports"] or p["visas"]]
    if with_passports:
        rules = optimizer._rules(conn, sorted({c for p in with_passports for c in p["passports"]}))
        for code in countries:
            checks = []
            for p in with_passports:
                residence = p["origin"]["country_code"].upper() if p["origin"] and p["origin"]["country_code"] else None
                checks.append(traveller_check(rules, p["passports"], code, residence, p["visas"], depart))
            group = group_group(checks)
            if group:
                label = GROUP_LABEL[group]
                if len(with_passports) == 1 and checks[0]:
                    label = STATUS_LABEL[checks[0]["status"]]
                    if checks[0].get("days"):
                        label += f" · {checks[0]['days']} days"
                countries[code]["visa"] = {"group": group, "label": label}

    # Prices: every person with a home city flies to each city of the country; a country costs its cities' average per person
    flying = [p for p in people if p["origin"]]
    if flying:
        ids = sorted({p["origin"]["id"] for p in flying})
        fares = optimizer._latest_fares(conn, ids, depart, 3)
        factor = optimizer.ROUND_TRIP_FACTOR if nights > 0 or not depart else 1
        dests = {}
        for (_, dest_id) in fares:
            dests.setdefault(dest_id, None)
        rows = {r["id"]: r for r in conn.execute("SELECT id, name, country_code, lat, lon FROM places") if r["id"] in dests}
        totals = {}
        for dest_id, row in rows.items():
            per = []
            for p in flying:
                if p["origin"]["id"] == dest_id:
                    per.append(0)
                    continue
                f = fares.get((p["origin"]["id"], dest_id))
                if not f:
                    per = None
                    break
                per.append(f["flight_eur"] * factor)
            if per is None or not row["country_code"]:
                continue
            totals.setdefault(row["country_code"].upper(), []).append((sum(per) / len(per), row["name"], row["lat"], row["lon"]))
        for code, got in totals.items():
            if code not in countries:
                continue
            cheapest = min(got)
            countries[code]["price"] = round(sum(g[0] for g in got) / len(got))
            countries[code]["city"] = cheapest[1]
            countries[code]["city_price"] = round(cheapest[0])
            if cheapest[2] is not None and cheapest[3] is not None:
                countries[code]["city_lat"], countries[code]["city_lon"] = cheapest[2], cheapest[3]

    return {"people": len(people), "priced": len(flying), "with_passports": len(with_passports), "countries": countries,
            "groups": GROUP_ORDER, "disclaimer": optimizer.DISCLAIMER}



# ---------- The rest of v1's map: prices for a country's cities, meeting in the middle, and a second city ----------

CITY_COLUMNS = "p.id, p.name, p.lat, p.lon, p.country_code, p.is_destination, c.name AS country"


def _factor(depart, nights):
    return optimizer.ROUND_TRIP_FACTOR if nights > 0 or not depart else 1


def _parts(flying, fares, dest_id, factor):
    """What each person pays to fly to one place, or None when one of them has no fare."""
    parts = []
    for p in flying:
        if p["origin"]["id"] == dest_id:
            parts.append(0)
            continue
        f = fares.get((p["origin"]["id"], dest_id))
        if not f:
            return None
        parts.append(round(f["flight_eur"] * factor))
    return parts


def place_prices(conn, travellers, names, depart=None, nights=0):
    """What flying to each of these places costs the group: {name: {each, total, people: [{name, from, eur}]}} (each is the average
    per person; people is each one's own round trip)."""
    flying = [p for p in _people(conn, travellers) if p["origin"]]
    if not flying or not names:
        return {"priced": len(flying), "places": {}}
    rows = []
    for n in names[:40]:
        try:
            rows.append((n, optimizer._place(conn, n)))
        except ValueError:
            continue
    fares = optimizer._latest_fares(conn, sorted({p["origin"]["id"] for p in flying}), depart, 3, also_to=[r["id"] for _, r in rows])
    factor = _factor(depart, nights)
    out = {}
    for name, row in rows:
        parts = _parts(flying, fares, row["id"], factor)
        if parts is not None:
            out[name] = {"each": round(sum(parts) / len(parts)), "total": sum(parts),
                         "people": [{"name": p.get("name") or "", "from": p["origin"]["name"], "eur": e} for p, e in zip(flying, parts)]}
    return {"priced": len(flying), "places": out}


def meet(conn, travellers, depart=None, nights=0, country=None, limit=10):
    """Meet in the middle: the cities where the whole group can get together for the least, each person's fare, and how far apart
    the fares are (a fair place has them close). Only cities Detour knows, or every airport city of one country."""
    people = _people(conn, travellers)
    flying = [p for p in people if p["origin"]]
    if len(flying) < 2:
        raise ValueError("Add at least two people with the city they fly from.")
    if country:
        row = conn.execute("SELECT code FROM countries WHERE lower(name) = lower(?) OR upper(code) = upper(?)", (country, country)).fetchone()
        if not row:
            raise ValueError("Unknown country.")
        cands = conn.execute(f"SELECT {CITY_COLUMNS} FROM places p JOIN countries c ON c.code = p.country_code "
                             f"WHERE p.country_code = ? AND {airports.pool_where('p')} AND p.lat IS NOT NULL", (row["code"],)).fetchall()
    else:
        cands = conn.execute(f"SELECT {CITY_COLUMNS} FROM places p JOIN countries c ON c.code = p.country_code "
                             "WHERE p.is_destination = 1 AND p.lat IS NOT NULL").fetchall()
    fares = optimizer._latest_fares(conn, sorted({p["origin"]["id"] for p in flying}), depart, 3, also_to=[c["id"] for c in cands])
    factor = _factor(depart, nights)
    homes = {p["origin"]["id"] for p in flying}
    found = []
    for c in cands:
        if c["id"] in homes:
            continue   # the middle is somewhere everyone flies to
        parts = _parts(flying, fares, c["id"], factor)
        if parts is None:
            continue
        found.append({"name": c["name"], "country": c["country"], "lat": c["lat"], "lon": c["lon"], "total": sum(parts),
                      "each": round(sum(parts) / len(parts)), "spread": max(parts) - min(parts),
                      "parts": [{"name": p["name"] or f"Passenger {i + 1}", "from": p["origin"]["name"], "eur": e}
                                for i, (p, e) in enumerate(zip(flying, parts))]})
    found.sort(key=lambda x: (x["total"] + x["spread"] * 0.25, x["name"]))
    return {"people": len(flying), "cities": found[:limit], "disclaimer": optimizer.DISCLAIMER}


def pair(conn, travellers, first, depart=None, nights=0, limit=12):
    """A second city to go with a first one: fly into one and home from the other (open jaw), with the leg between them by land
    when that works or a flight. For each candidate: what it adds per person over a return trip to the first city alone."""
    people = _people(conn, travellers)
    flying = [p for p in people if p["origin"]]
    if not flying:
        raise ValueError("Add the city you fly from.")
    one = optimizer._place(conn, first)
    cands = [c for c in conn.execute(f"SELECT {CITY_COLUMNS} FROM places p JOIN countries c ON c.code = p.country_code "
                                     "WHERE p.is_destination = 1 AND p.lat IS NOT NULL").fetchall()
             if c["id"] != one["id"] and c["id"] not in {p["origin"]["id"] for p in flying} and optimizer._km(one, c) <= 2500]
    ids = [c["id"] for c in cands]
    home = optimizer._latest_fares(conn, sorted({p["origin"]["id"] for p in flying}), depart, 3, also_to=[one["id"]] + ids)
    half = max(1, nights // 2) if nights else 3
    middle = (date.fromisoformat(depart) + timedelta(days=half)).isoformat() if depart else None
    across = optimizer._latest_fares(conn, [one["id"]], middle, 3, also_to=ids)
    base = _parts(flying, home, one["id"], optimizer.ROUND_TRIP_FACTOR)
    if base is None:
        raise ValueError(f"No fares to {one['name']} yet.")
    found = []
    for c in cands:
        out_parts = _parts(flying, home, one["id"], 1)
        back = _parts(flying, home, c["id"], 1)          # home from the second city: priced as the same route the other way
        if out_parts is None or back is None:
            continue
        land = ground.options(dict(one), dict(c))
        land = land[0] if land and land[0]["hours"] <= 8 else None
        fly = across.get((one["id"], c["id"]))
        if not land and not fly:
            continue
        between = round((land["price"]["low"] + land["price"]["high"]) / 2) if land else round(fly["flight_eur"])
        each = sum(o + b for o, b in zip(out_parts, back)) / len(flying) + between
        found.append({"name": c["name"], "country": c["country"], "lat": c["lat"], "lon": c["lon"],
                      "km": int(round(optimizer._km(one, c))), "each": round(each),
                      "extra_each": round(each - sum(base) / len(base)),
                      "between": ({"by": land["name"], "hours": land["hours"], "eur": between} if land
                                  else {"by": "Flight", "hours": None, "eur": between})})
    found.sort(key=lambda x: (x["extra_each"] + x["km"] * 0.05, x["name"]))
    return {"first": one["name"], "base_each": round(sum(base) / len(base)), "cities": found[:limit], "disclaimer": optimizer.DISCLAIMER}
