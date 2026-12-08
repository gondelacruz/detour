"""The group destination finder. No web code in here, so it can be tested on its own.

For every destination it prices each traveller from their own origin, checks each traveller's visa,
and takes the strictest visa answer as the group's. Meet-halfway is the same call with different origins.
"""
import re
from datetime import date, datetime, timedelta, timezone

from . import costs, stopovers
from .airports import POOL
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
    if row and row["airport_type"] is not None and not conn.execute(
            "SELECT 1 FROM airports WHERE place_id = ?", (row["id"],)).fetchone():
        row = None      # the old place of a city's second airport: the city is what is meant
    if not row:
        # An older name of an airport ("Beijing (PKX)", kept in saved trips) is the city that airport belongs to now
        match = re.fullmatch(r"\s*(.*?)\s*\(([A-Za-z]{3})\)\s*", name or "")
        if match:
            row = conn.execute("SELECT p.* FROM airports a JOIN places p ON p.id = a.place_id WHERE a.iata = ?",
                               (match.group(2).upper(),)).fetchone()
    if not row and name and name.strip():
        row = _place_by_other_name(conn, name.strip())
    if not row:
        raise ValueError(f"Unknown origin: {name}")
    return row


# Other names people use for a city: its own language's name, an older name or a common spelling
CITY_ALIASES = {
    "sevilla": "Seville", "lisboa": "Lisbon", "münchen": "Munich", "muenchen": "Munich", "roma": "Rome", "firenze": "Florence",
    "venezia": "Venice", "napoli": "Naples", "milano": "Milan", "torino": "Turin", "praha": "Prague", "wien": "Vienna",
    "köln": "Cologne", "koeln": "Cologne", "bruxelles": "Brussels", "brussel": "Brussels", "moskva": "Moscow", "kiev": "Kyiv",
    "bombay": "Mumbai", "calcutta": "Kolkata", "madras": "Chennai", "peking": "Beijing", "saigon": "Ho Chi Minh City",
    "den haag": "The Hague", "genève": "Geneva", "geneve": "Geneva", "athina": "Athens", "warszawa": "Warsaw",
    "kraków": "Krakow", "göteborg": "Gothenburg", "goteborg": "Gothenburg", "københavn": "Copenhagen", "kobenhavn": "Copenhagen",
    "zürich": "Zurich", "porto": "Porto", "oporto": "Porto", "istanbul": "Istanbul", "constantinople": "Istanbul",
    "new york city": "New York", "nyc": "New York", "la": "Los Angeles", "sf": "San Francisco", "dubrovnik": "Dubrovnik",
    "bangkok": "Bangkok", "krung thep": "Bangkok", "rangoon": "Yangon", "mexico df": "Mexico City", "ciudad de mexico": "Mexico City",
}


def _place_by_other_name(conn, name):
    """A city asked for by another name: a known alias, then the best search match whose name starts with what was asked
    ("Valencia" is "Valencia, Spain", "Malaga" is "Málaga")."""
    from . import airports
    alias = CITY_ALIASES.get(name.lower())
    if alias and alias.lower() != name.lower():
        row = conn.execute("SELECT * FROM places WHERE lower(name) = lower(?)", (alias,)).fetchone()
        if row:
            return row
    fold = lambda t: re.sub(r"[^a-z0-9 ]", "", airports.fold(t) if hasattr(airports, "fold") else t.lower()).strip()
    asked = fold(alias or name)
    if len(asked) < 3:
        return None
    for hit in airports.search(conn, alias or name, 3):
        if hit.get("kind") not in (None, "city"):
            continue
        town = fold(hit["name"].split(",")[0])
        if town == asked:
            return conn.execute("SELECT * FROM places WHERE lower(name) = lower(?)", (hit["name"],)).fetchone()
    return None


def _rules(conn, passports):
    if not passports:
        return {}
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


def _model_fare(origin, dest, now):
    """A fare row for a route nobody stored a price for: the distance model, worked out now (see seed.model_flight_eur)."""
    from .seed import FARE_SOURCE, model_flight_eur
    flight = model_flight_eur(origin, dest)
    if flight is None:
        return None
    return {"origin_id": origin["id"], "destination_id": dest["id"], "travel_date": None, "flight_eur": flight,
            "stay_nightly_eur": costs.daily_costs(dest["country_code"])["stay"], "source": FARE_SOURCE,
            "is_estimate": 1, "snapshot_at": now, "departs_on": None, "transfers": None, "stay_is_estimate": 1}


def _latest_fares(conn, origin_ids, depart=None, flex=3, also_to=(), pool=True):
    """One fare per route from each origin, in this order of preference:
    a real price for the departure window (when a date is given); the cheapest real price found for any date;
    a price built from two real legs through a hub city (labelled 'via <hub>'); the estimate.
    Rows carry on_dates: True only when the price is for a day inside the window.
    Routes go to every destination in the pool (the curated cities and every airport that flies to another country; with
    pool=False only the curated cities, which Find me a layover needs for its hubs), and to the places in also_to (any
    place, an airport for example). A route with no stored price gets the model's estimate, so any airport works as an
    origin. Real fares, and so the two-ticket hub trick, exist only between curated cities."""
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

    columns = "id, name, country_code, lat, lon, is_destination"
    where = POOL if pool else "is_destination = 1"
    places = {p["id"]: p for p in conn.execute(f"SELECT {columns} FROM places WHERE {where}")}
    dests = list(places)
    hubs = [i for i in dests if places[i]["is_destination"]]     # curated cities: the only ones with real fares to chain
    wanted = [i for i in dict.fromkeys(list(origin_ids) + list(also_to)) if i not in places]
    if wanted:
        for p in conn.execute(f"SELECT {columns} FROM places WHERE id IN ({','.join('?' for _ in wanted)})", wanted):
            places[p["id"]] = p
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    for origin_id in origin_ids:
        for dest_id in dict.fromkeys(dests + list(also_to)):
            if dest_id != origin_id and (origin_id, dest_id) not in best and origin_id in places and dest_id in places:
                row = _model_fare(places[origin_id], places[dest_id], now)
                if row:
                    best[(origin_id, dest_id)] = row
    curated = set(hubs)
    missing_real = {key for key, f in best.items() if f["is_estimate"] and key[0] in places and key[1] in curated}
    if not missing_real:
        return best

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


def fares_from(conn, origin_name, nights=0, depart=None, flex=3, pool=True):
    """Flight and nightly stay price for every destination from one origin, for screens that rank by price.

    flight is per person (round trip when nights > 0, one way otherwise); stay is per person per night; food and
    transport are per person per day. All three are estimates (see costs.py).
    """
    origin = _place(conn, origin_name)
    latest = _latest_fares(conn, [origin["id"]], depart, flex, pool=pool)
    dest_ids = sorted({dest_id for (_, dest_id) in latest})
    wanted_ids = set(dest_ids)
    named = [r for r in conn.execute("SELECT id, name, country_code FROM places") if r["id"] in wanted_ids]   # one scan, not a 1,300-item IN list
    names = {r["id"]: r["name"] for r in named}
    country_of = {r["id"]: r["country_code"] for r in named}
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
           depart=None, flex=3, only=None, passports_optional=False):
    if not travellers:
        raise ValueError("Add at least one traveller")
    if max_friction not in GROUP_ORDER:
        raise ValueError(f"max_friction must be one of {GROUP_ORDER}")

    people = []
    known_codes = {r["code"] for r in conn.execute("SELECT code FROM countries")}
    for t in travellers:
        passports = [p.upper() for p in t["passports"]]
        if not passports and not passports_optional:
            raise ValueError("Every traveller needs a passport")           # (the AI planner prices without passports: visas are then not checked)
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
    wanted = {n.lower() for n in only} if only else None      # only these places (to compare what the person is choosing between)
    for dest in conn.execute(f"SELECT * FROM places WHERE {POOL}"):
        if dest["name"].lower() in origin_names:
            continue  # someone in the group already lives there
        if wanted is not None and dest["name"].lower() not in wanted:
            continue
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
    elif sort == "fair":
        results.sort(key=lambda r: (r["group"]["worst_total_pp_eur"], r["group"]["avg_total_pp_eur"], friction_rank(r)))
    else:
        results.sort(key=lambda r: (r["group"]["avg_total_pp_eur"], friction_rank(r)))
    if limit:
        results = results[:limit]
    return {"results": results,
            "meta": {"nights": nights, "travellers": len(people), "count": len(results), "disclaimer": DISCLAIMER}}


def layover_options(conn, origin_name, dest_name, nights=1, depart=None, passports=None, flex=3):
    """The direct fare, and every stop city worth stopping in, each labelled and costed (see stopovers.py).

    nights: nights spent in the stop (0 = a same-day change). depart: first flight date; the second flight is priced
    for depart + nights. passports: one per traveller (codes or country names), to check entry to each stop.
    Returns {"direct", "hubs": {city: {inbound, outbound, ticket, risks, ...}}, "skipped", "notes", "prices", ...}.
    Stops with no fare on either flight are left out; stops too far out of the way, or that a traveller cannot enter,
    are listed in "skipped" with the reason.
    """
    origin, dest = _place(conn, origin_name), _place(conn, dest_name)
    hubs = [p for p in conn.execute("SELECT * FROM places WHERE is_destination = 1")
            if p["id"] not in (origin["id"], dest["id"])]
    second_depart = (date.fromisoformat(depart) + timedelta(days=nights)).isoformat() if depart else None

    codes, countries = _passport_codes(conn, passports or [])
    rules = _rules(conn, sorted(set(codes))) if codes else {}

    leg_in = _latest_fares(conn, [origin["id"]], depart, flex, also_to=[dest["id"]], pool=False)
    leg_out = _latest_fares(conn, [h["id"] for h in hubs], second_depart, flex, also_to=[dest["id"]], pool=False)
    direct = leg_in.get((origin["id"], dest["id"]))
    direct_entry = _fare_entry(direct, origin["name"], dest["name"], 1) if direct else None
    if direct_entry:
        direct_entry["ticket"], direct_entry["ticket_label"] = "single", stopovers.TICKET_LABEL["single"]
    direct_km = _km(origin, dest)

    out, skipped, shown_fares, no_fare = {}, [], [], 0
    for hub in hubs:
        inbound, outbound = leg_in.get((origin["id"], hub["id"])), leg_out.get((hub["id"], dest["id"]))
        if not inbound or not outbound:
            no_fare += 1
            continue
        if stopovers.is_detour(direct_km, _km(origin, hub) + _km(hub, dest)):
            skipped.append({"hub": hub["name"], "reason": "detour", "text": f"{hub['name']}: too far out of the way"})
            continue
        if fare_kind(inbound) == "via_hub" or fare_kind(outbound) == "via_hub":
            skipped.append({"hub": hub["name"], "reason": "chained",
                            "text": f"{hub['name']}: one flight is already two tickets, which would make three"})
            continue

        entry = None
        if codes:
            people = []
            for code in codes:
                check = traveller_check(rules, [code], hub["country_code"], origin["country_code"])
                people.append({"name": f"{countries[code]} passport", "status": check["status"] if check else None})
            entry = stopovers.hub_entry(hub["name"], hub["country_code"], people)
            if entry["blocked"]:
                skipped.append({"hub": hub["name"], "reason": "visa", "text": "; ".join(entry["blocked"])})
                continue

        first = _fare_entry(inbound, origin["name"], hub["name"], 1)
        second = _fare_entry(outbound, hub["name"], dest["name"], 1)
        flights = first["flight"] + second["flight"]
        vs_direct = flights - direct_entry["flight"] if direct_entry else None
        time_there = stopovers.time_in_stop(hub["country_code"], nights)
        found, level = stopovers.risks(hub["name"], nights, entry)
        extra = None if vs_direct is None else vs_direct + time_there["eur"] + ((entry or {}).get("fee_eur") or 0)
        out[hub["name"]] = {
            "inbound": first, "outbound": second,
            "ticket": "self_transfer", "ticket_label": stopovers.TICKET_LABEL["self_transfer"],
            "flights_eur": flights, "vs_direct_eur": vs_direct,
            "detour": round((_km(origin, hub) + _km(hub, dest)) / direct_km, 2) if direct_km > 0 else None,
            "nights": nights, "time_there": time_there,
            "visa": entry, "extra_eur": None if extra is None else round(extra),
            "priced_on": "real" if first["kind"] == "real" and second["kind"] == "real" else "estimate",
            "risks": found, "risk": level,
        }
        shown_fares += [inbound, outbound]
    out = dict(sorted(out.items(), key=lambda kv: (kv[1]["vs_direct_eur"] is None, kv[1]["vs_direct_eur"] or 0)))

    notes = list(stopovers.NOTES)
    if not codes:
        notes.append("Add each traveller's passport to check whether they can enter the stops.")
    used = ([direct] if direct else []) + shown_fares
    return {"origin": origin["name"], "destination": dest["name"], "nights": nights,
            "depart": depart, "second_depart": second_depart, "travellers_checked": len(codes),
            "direct": direct_entry, "hubs": out, "skipped": skipped, "no_fare": no_fare,
            "notes": notes, "prices": _price_info(used)}


def _passport_codes(conn, passports):
    """Country codes for passports given as codes or country names; ValueError for one we do not know."""
    countries = {r["code"]: r["name"] for r in conn.execute("SELECT code, name FROM countries")}
    by_name = {name.lower(): code for code, name in countries.items()}
    codes = []
    for p in passports:
        code = p.upper() if p.upper() in countries else by_name.get(p.lower())
        if not code:
            raise ValueError(f"Unknown passport country: {p}")
        codes.append(code)
    return codes, countries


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

    prepared = []
    for t in travellers or []:
        if not t.get("passports"):
            continue
        codes, _ = _passport_codes(conn, t["passports"])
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
