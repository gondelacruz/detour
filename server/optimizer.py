"""The group destination finder. No web code in here, so it can be tested on its own.

For every destination it prices each traveller from their own origin, checks each traveller's visa,
and takes the strictest visa answer as the group's. Meet-halfway is the same call with different origins.
"""
from datetime import date, timedelta

from . import costs
from .codes import PLACE_CODES, search_link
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


DETOUR_LIMIT = 1.6   # a hub is only used when the two legs together are at most this much longer than the direct line
DERIVED_MARK = " via "


def _best_by_route(rows):
    """One fare per route. A real price always beats an estimate; among equals the newest snapshot wins."""
    best = {}
    for r in rows:
        key = (r["origin_id"], r["destination_id"])
        rank = (0 if r["is_estimate"] else 1, r["snapshot_at"])
        if key not in best or rank > best[key][0]:
            best[key] = (rank, r)
    return {key: row for key, (_, row) in best.items()}


def _km(a, b):
    from .seed import km_between
    return km_between(a, b)


def _window(depart, flex):
    """The first and last departure day to look at, as ISO dates, or None without a date."""
    if not depart:
        return None
    day = date.fromisoformat(depart)
    return (day - timedelta(days=flex)).isoformat(), (day + timedelta(days=flex)).isoformat()


def _latest_fares(conn, origin_ids, depart=None, flex=3):
    """One fare per route from each origin, in this order of preference:
    a real price for the departure window (when a date is given); the cheapest real price found for any date;
    a price built from two real legs through a hub city (labelled 'via <hub>'); the estimate.
    Rows carry on_dates: True only when the price is for a day inside the window."""
    marks = ",".join("?" for _ in origin_ids)
    best = _best_by_route(conn.execute(
        f"SELECT * FROM fares WHERE travel_date IS NULL AND origin_id IN ({marks})", list(origin_ids)))
    window = _window(depart, flex)
    if window:
        dated = {}
        for r in conn.execute(
                f"SELECT * FROM fares WHERE is_estimate = 0 AND travel_date BETWEEN ? AND ? AND origin_id IN ({marks})",
                [window[0], window[1]] + list(origin_ids)):
            key = (r["origin_id"], r["destination_id"])
            if key not in dated or r["flight_eur"] < dated[key]["flight_eur"]:
                dated[key] = r
        for key, r in dated.items():
            best[key] = {**dict(r), "on_dates": True}
    missing_real = {key for key, f in best.items() if f["is_estimate"]}
    if not missing_real:
        return best

    places = {p["id"]: p for p in conn.execute("SELECT * FROM places")}
    hubs = [p["id"] for p in places.values() if p["is_destination"]]
    # Real fares the hub trick can use: from the same origins to hubs, and from hubs to everywhere.
    real = _best_by_route(conn.execute(
        "SELECT * FROM fares WHERE travel_date IS NULL AND is_estimate = 0 AND (origin_id IN (%s) OR origin_id IN (%s))"
        % (marks, ",".join(str(h) for h in hubs)), list(origin_ids)))
    for key in sorted(missing_real):
        origin_id, dest_id = key
        direct = _km(places[origin_id], places[dest_id])
        options = []
        for hub in hubs:
            first, second = real.get((origin_id, hub)), real.get((hub, dest_id))
            if hub in key or not first or not second:
                continue
            if _km(places[origin_id], places[hub]) + _km(places[hub], places[dest_id]) > DETOUR_LIMIT * direct:
                continue
            options.append((first["flight_eur"] + second["flight_eur"], hub, first, second))
        if options:
            total, hub, first, second = min(options, key=lambda x: x[0])
            base = best[key]
            best[key] = {
                "origin_id": origin_id, "destination_id": dest_id, "flight_eur": total,
                "stay_nightly_eur": base["stay_nightly_eur"], "is_estimate": 0,
                "source": f"{first['source']}{DERIVED_MARK}{places[hub]['name']}",
                "snapshot_at": min(first["snapshot_at"], second["snapshot_at"]),
                "departs_on": None, "transfers": None,
            }
    return best


def fare_kind(f):
    if f["is_estimate"]:
        return "estimate"
    return "via_hub" if DERIVED_MARK in f["source"] else "real"


def _price_info(used):
    """Where a set of fares came from: the oldest snapshot, whether any is an estimate, and the sources."""
    if not used:
        return {"snapshot_at": None, "is_estimate": True, "real_fares": 0, "via_hub_fares": 0, "total_fares": 0, "on_dates_fares": 0, "sources": []}
    return {
        "snapshot_at": min(f["snapshot_at"] for f in used),
        "is_estimate": any(f["is_estimate"] for f in used),
        "real_fares": sum(1 for f in used if fare_kind(f) == "real"),
        "via_hub_fares": sum(1 for f in used if fare_kind(f) == "via_hub"),
        "total_fares": len(used),
        "on_dates_fares": sum(1 for f in used if isinstance(f, dict) and f.get("on_dates")),
        "sources": sorted({f["source"] for f in used}),
    }


def _fare_entry(f, origin_name, dest_name, trip_factor):
    kind = fare_kind(f)
    entry = {"flight": round(f["flight_eur"] * trip_factor), "stay": f["stay_nightly_eur"], "kind": kind,
             "snapshot_at": f["snapshot_at"], "on_dates": bool(f.get("on_dates") if isinstance(f, dict) else False)}
    if kind == "via_hub":
        entry["via"] = f["source"].split(DERIVED_MARK, 1)[1]
    if kind == "real" and PLACE_CODES.get(origin_name) and PLACE_CODES.get(dest_name):
        link = search_link(PLACE_CODES[origin_name], PLACE_CODES[dest_name], f["departs_on"])
        if link:
            entry["link"] = link
            entry["departs_on"] = f["departs_on"]
    if kind == "real" and f["transfers"] is not None:
        entry["transfers"] = f["transfers"]   # 0 = direct, as the cheapest cached ticket was found
    return entry


def fares_from(conn, origin_name, nights=0, depart=None, flex=3):
    """Flight and nightly stay price for every destination from one origin, for screens that rank by price.

    flight is per person (round trip when nights > 0, one way otherwise); stay is per person per night; food and
    transport are per person per day. All three are estimates (see costs.py).
    """
    origin = _place(conn, origin_name)
    names = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM places")}
    country_of = {r["id"]: r["country_code"] for r in conn.execute("SELECT id, country_code FROM places")}
    latest = _latest_fares(conn, [origin["id"]], depart, flex)
    trip_factor = ROUND_TRIP_FACTOR if nights > 0 else 1
    fares = {}
    for (_, dest_id), f in latest.items():
        entry = _fare_entry(f, origin["name"], names[dest_id], trip_factor)
        daily = costs.daily_costs(country_of[dest_id])   # the stored stay is ignored: one model for every screen
        entry.update(stay=daily["stay"], food=daily["food"], transport=daily["transport"])
        fares[names[dest_id]] = entry
    return {"origin": origin["name"], "nights": nights, "depart": depart, "flex_days": flex if depart else None,
            "fares": fares, "prices": _price_info(list(latest.values())),
            "costs": {"basis": "estimate", "per": "person", "note": costs.MODEL_NOTE, "source": costs.PRICE_LEVEL_SOURCE}}


def search(conn, travellers, nights=0, budget_per_person=None, max_friction="visa", sort="cost", limit=None,
           depart=None, flex=3):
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
    fares = _latest_fares(conn, sorted({person["origin"]["id"] for person in people}), depart, flex)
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
            daily = costs.daily_costs(dest["country_code"])
            stay, food, transport = (daily[k] * nights for k in ("stay", "food", "transport"))
            visa = None
            if check:
                visa = {**check, "label": STATUS_LABEL[check["status"]], "group": STATUS_GROUP[check["status"]]}
            fee = costs.visa_fee(dest["country_code"], check["status"] if check else None)
            fee_eur = None if fee["eur"] is None else round(fee["eur"])
            per_person.append({
                "name": person["name"], "origin": person["origin"]["name"], "passports": person["passports"],
                "visa": visa, "flight_eur": flight, "stay_eur": stay, "food_eur": food, "transport_eur": transport,
                "visa_fee_eur": fee_eur,   # None: the fee is not priced, and the total leaves it out
                "total_eur": flight + stay + food + transport + (fee_eur or 0),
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


def layover_options(conn, origin_name, dest_name):
    """Prices for a trip from origin to dest, direct and with a stop in each hub city.

    Each hub gets the fare in and the fare out (one way, per person). Hubs without both fares are left out.
    Returns {"direct": entry | None, "hubs": {city: {"inbound": entry, "outbound": entry}}, "prices": ...}.
    """
    origin, dest = _place(conn, origin_name), _place(conn, dest_name)
    hubs = [p for p in conn.execute("SELECT * FROM places WHERE is_destination = 1")
            if p["id"] not in (origin["id"], dest["id"])]
    latest = _latest_fares(conn, [origin["id"]] + [h["id"] for h in hubs])
    one_way = 1
    direct = latest.get((origin["id"], dest["id"]))
    out = {}
    for hub in hubs:
        inbound, outbound = latest.get((origin["id"], hub["id"])), latest.get((hub["id"], dest["id"]))
        if inbound and outbound:
            out[hub["name"]] = {"inbound": _fare_entry(inbound, origin["name"], hub["name"], one_way),
                                "outbound": _fare_entry(outbound, hub["name"], dest["name"], one_way)}
    used = [f for f in [direct] + [latest[(origin["id"], h["id"])] for h in hubs if h["name"] in out] if f]
    return {"origin": origin["name"], "destination": dest["name"],
            "direct": _fare_entry(direct, origin["name"], dest["name"], one_way) if direct else None,
            "hubs": out, "prices": _price_info(used)}


def trip_cost(conn, stops, flight=None, travellers=None):
    """What a trip costs one person, line by line (see costs.py).

    stops: [{"name": place, "nights": n}] in trip order. flight: {"eur", "basis", ...} per person, as the screen
    already priced it, or None. travellers: [{"name", "passports" (codes or country names), "origin"}] for the visa
    fees; a traveller with no passport is left out of them.
    """
    resolved = []
    for s in stops:
        row = conn.execute("SELECT * FROM places WHERE lower(name) = lower(?)", (s["name"],)).fetchone()
        if not row:
            raise ValueError(f"Unknown place: {s['name']}")
        resolved.append({"country": row["country_code"], "name": row["name"], "nights": s["nights"]})

    countries = {r["code"]: r["name"] for r in conn.execute("SELECT code, name FROM countries")}
    by_name = {name.lower(): code for code, name in countries.items()}
    prepared = []
    for t in travellers or []:
        if not t.get("passports"):
            continue
        codes = []
        for p in t["passports"]:
            code = p.upper() if p.upper() in countries else by_name.get(p.lower())
            if not code:
                raise ValueError(f"Unknown passport country: {p}")
            codes.append(code)
        prepared.append({"name": t.get("name"), "passports": codes, "origin": _place(conn, t["origin"])})

    people = None
    if prepared:
        rules = _rules(conn, sorted({p for person in prepared for p in person["passports"]}))
        people = []
        for person in prepared:
            statuses = {}
            for s in resolved:
                check = traveller_check(rules, person["passports"], s["country"], person["origin"]["country_code"])
                statuses[s["country"]] = check["status"] if check else None
            people.append({"name": person["name"], "statuses": statuses})
    return costs.breakdown(resolved, flight, people)
