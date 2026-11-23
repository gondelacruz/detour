"""The group destination finder. No web code in here, so it can be tested on its own.

For every destination it prices each traveller from their own origin, checks each traveller's visa,
and takes the strictest visa answer as the group's. Meet-halfway is the same call with different origins.
"""
from .visa import GROUP_ORDER, GROUP_RANK, STATUS_GROUP, STATUS_LABEL, group_group, traveller_check

ROUND_TRIP_FACTOR = 1.7  # same factor the app's mock flights use; fares are stored one way
FRICTION_LABEL = {
    "free": "Visa free for everyone",
    "electronic": "e-Visa or ETA needed",
    "visa": "Visa needed",
    "banned": "Not allowed for someone in the group",
    "unknown": "No visa data for someone in the group",
}
DISCLAIMER = ("Visa information is a guide, not legal advice. Check with the embassy before you book. "
              "Prices marked as estimates are modelled, not live fares.")


def _place(conn, name):
    row = conn.execute("SELECT * FROM places WHERE lower(name) = lower(?)", (name,)).fetchone()
    if not row:
        raise ValueError(f"Unknown origin: {name}")
    return row


def _rules(conn, passports):
    marks = ",".join("?" for _ in passports)
    rules = {p: {} for p in passports}
    for r in conn.execute(f"SELECT passport, destination, status, days FROM visa_rules WHERE passport IN ({marks})",
                          list(passports)):
        rules[r["passport"]][r["destination"]] = (r["status"], r["days"])
    return rules


def _latest_fares(conn, origin_ids):
    """One fare per route. A real price always beats an estimate; among equals the newest snapshot wins."""
    marks = ",".join("?" for _ in origin_ids)
    sql = f"SELECT * FROM fares WHERE travel_date IS NULL AND origin_id IN ({marks})"
    best = {}
    for r in conn.execute(sql, list(origin_ids)):
        key = (r["origin_id"], r["destination_id"])
        rank = (0 if r["is_estimate"] else 1, r["snapshot_at"])
        if key not in best or rank > best[key][0]:
            best[key] = (rank, r)
    return {key: row for key, (_, row) in best.items()}


def _price_info(used):
    """Where a set of fares came from: the oldest snapshot, whether any is an estimate, and the sources."""
    if not used:
        return {"snapshot_at": None, "is_estimate": True, "real_fares": 0, "total_fares": 0, "sources": []}
    return {
        "snapshot_at": min(f["snapshot_at"] for f in used),
        "is_estimate": any(f["is_estimate"] for f in used),
        "real_fares": sum(1 for f in used if not f["is_estimate"]),
        "total_fares": len(used),
        "sources": sorted({f["source"] for f in used}),
    }


def fares_from(conn, origin_name, nights=0):
    """Flight and nightly stay price for every destination from one origin, for screens that rank by price.

    flight is per person (round trip when nights > 0, one way otherwise); stay is per person per night.
    """
    origin = _place(conn, origin_name)
    names = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM places")}
    latest = _latest_fares(conn, [origin["id"]])
    trip_factor = ROUND_TRIP_FACTOR if nights > 0 else 1
    fares = {
        names[dest_id]: {"flight": round(f["flight_eur"] * trip_factor), "stay": f["stay_nightly_eur"]}
        for (_, dest_id), f in latest.items()
    }
    return {"origin": origin["name"], "nights": nights, "fares": fares, "prices": _price_info(list(latest.values()))}


def search(conn, travellers, nights=0, budget_per_person=None, max_friction="visa", sort="cost", limit=None):
    if not travellers:
        raise ValueError("Add at least one traveller")
    if max_friction not in GROUP_ORDER:
        raise ValueError(f"max_friction must be one of {GROUP_ORDER}")

    people = []
    known_codes = {r["code"] for r in conn.execute("SELECT code FROM countries")}
    for t in travellers:
        passports = [p.upper() for p in t["passports"]]
        if not passports:
            raise ValueError("Every traveller needs a passport")
        for p in passports:
            if p not in known_codes:
                raise ValueError(f"Unknown passport country: {p}")
        origin = _place(conn, t["origin"])
        people.append({"name": t.get("name"), "passports": passports, "origin": origin})

    rules = _rules(conn, sorted({p for person in people for p in person["passports"]}))
    fares = _latest_fares(conn, sorted({person["origin"]["id"] for person in people}))
    origin_names = {person["origin"]["name"].lower() for person in people}
    max_rank = GROUP_RANK[max_friction]
    trip_factor = ROUND_TRIP_FACTOR if nights > 0 else 1

    results = []
    for dest in conn.execute("SELECT * FROM places WHERE is_destination = 1"):
        if dest["name"].lower() in origin_names:
            continue  # someone in the group already lives there
        per_person, used, checks = [], [], []
        for person in people:
            fare = fares.get((person["origin"]["id"], dest["id"]))
            if not fare:
                break
            residence = person["origin"]["country_code"]
            check = traveller_check(rules, person["passports"], dest["country_code"], residence)
            checks.append(check)
            flight = round(fare["flight_eur"] * trip_factor)
            stay = round(fare["stay_nightly_eur"] * nights)
            visa = None
            if check:
                visa = {**check, "label": STATUS_LABEL[check["status"]], "group": STATUS_GROUP[check["status"]]}
            per_person.append({
                "name": person["name"], "origin": person["origin"]["name"], "passports": person["passports"],
                "visa": visa, "flight_eur": flight, "stay_eur": stay, "total_eur": flight + stay,
            })
            used.append(fare)
        else:
            friction = group_group(checks)
            if friction is None or any(c is None for c in checks):
                friction = friction if friction == "banned" else "unknown"
            if friction != "unknown" and GROUP_RANK[friction] > max_rank:
                continue
            totals = [p["total_eur"] for p in per_person]
            if budget_per_person is not None and max(totals) > budget_per_person:
                continue
            results.append({
                "destination": {"name": dest["name"], "country_code": dest["country_code"], "region": dest["region"],
                                "lat": dest["lat"], "lon": dest["lon"], "wiki": dest["wiki"]},
                "travellers": per_person,
                "group": {
                    "friction": friction, "friction_label": FRICTION_LABEL[friction],
                    "avg_total_pp_eur": round(sum(totals) / len(totals)),
                    "worst_total_pp_eur": max(totals), "group_total_eur": sum(totals),
                },
                "prices": _price_info(used),
            })

    def friction_rank(r):
        f = r["group"]["friction"]
        return GROUP_RANK.get(f, 4)

    if sort == "friction":
        results.sort(key=lambda r: (friction_rank(r), r["group"]["avg_total_pp_eur"]))
    else:
        results.sort(key=lambda r: (r["group"]["avg_total_pp_eur"], friction_rank(r)))
    if limit:
        results = results[:limit]
    return {"results": results,
            "meta": {"nights": nights, "travellers": len(people), "count": len(results), "disclaimer": DISCLAIMER}}
