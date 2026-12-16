"""Roam in the v2 app: the world map of visas and prices for a group (the v1 "Explore the map" tool).

world() answers, for every country, what the group needs to get in (each person's best passport, the strictest across the
group, as in visa.py) and what it costs to fly there (the average round trip per person to the country's cities, and its
cheapest city), for the people and dates in Roam's search bar:

  {"people": n, "priced": n, "countries": {"ES": {"name": "Spain", "visa": {"group", "label"} | None,
                                                  "price": 140 | None, "city": "Málaga", "city_price": 96}}}
"""

from . import optimizer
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


def world(conn, travellers, depart=None, nights=0):
    people = []
    for t in travellers[:12]:
        origin = None
        if t.get("from"):
            try:
                origin = optimizer._place(conn, t["from"])
            except ValueError:
                origin = None
        people.append({"origin": origin, "passports": _passport_codes(conn, t.get("passports"))})

    countries = {r["code"].upper(): {"name": r["name"], "visa": None, "price": None} for r in conn.execute("SELECT code, name FROM countries")}

    # Visas: each person's best passport, the strictest across the group
    with_passports = [p for p in people if p["passports"]]
    if with_passports:
        rules = optimizer._rules(conn, sorted({c for p in with_passports for c in p["passports"]}))
        for code in countries:
            checks = []
            for p in with_passports:
                residence = p["origin"]["country_code"].upper() if p["origin"] and p["origin"]["country_code"] else None
                checks.append(traveller_check(rules, p["passports"], code, residence))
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
        rows = {r["id"]: r for r in conn.execute("SELECT id, name, country_code FROM places") if r["id"] in dests}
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
            totals.setdefault(row["country_code"].upper(), []).append((sum(per) / len(per), row["name"]))
        for code, got in totals.items():
            if code not in countries:
                continue
            cheapest = min(got)
            countries[code]["price"] = round(sum(x for x, _ in got) / len(got))
            countries[code]["city"] = cheapest[1]
            countries[code]["city_price"] = round(cheapest[0])

    return {"people": len(people), "priced": len(flying), "with_passports": len(with_passports), "countries": countries,
            "groups": GROUP_ORDER, "disclaimer": optimizer.DISCLAIMER}

