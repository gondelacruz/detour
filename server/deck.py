"""Trip decks: the slides of one trip, built from data the app already has.

A deck is plain JSON ({"title", "slides": [...]}). The in-app viewer, the print-to-PDF page and the PowerPoint
export all read the same deck, so a number never differs between them.

What is real here, and what is not:
  * costs, visa status and visa fees come from costs.py and the visa table, exactly as the rest of the app shows them;
  * the days are built from each city's guide (named places and areas), packed by area and time. A guide is written by an AI
    model and kept (ai_content.py), or, without a key, comes from server/content/things.json (written for this project from
    general knowledge). Neither is checked place by place, and the deck says which one it used and that no person checked it.
    The days are an idea of a trip, not a booked plan, and the deck says so;
  * stays are the model's nightly estimate plus a Booking.com search: no hotel names, because there is no hotel data;
  * photos are looked up by the viewer (Wikipedia/Wikimedia Commons), which also records the author and licence.
"""
import json
import re
from datetime import date, timedelta
from pathlib import Path

from . import ai_content, airports, costs, links, optimizer
from .deck_kinds import KINDS, PHOTO_KINDS
from .visa import STATUS_GROUP, STATUS_LABEL, traveller_check

THINGS_PATH = Path(__file__).parent / "content" / "things.json"
_things = None

DAY_HOURS = 7            # a full day holds about this many hours of places
MAX_PER_DAY = 3
BOOK_AHEAD = re.compile(r"\bbook\b|\breserve\b|timed|time slot|registration|sell out|booked slot", re.I)
ASK_NOTE = "An idea, not a booked plan."

# What to do next, by visa status: no invented websites or deadlines, only the step itself.
VISA_STEP = {
    "S": "Your own country: no visa.",
    "F": "No visa for a short stay. Check how long you may stay and what the border asks for.",
    "A": "Apply online for the electronic travel authorisation before you fly. Use the official government site only.",
    "E": "Apply online for the e-visa before you fly. Use the official government site only.",
    "V": "Visa on arrival: carry the fee, passport photos if asked, and the documents the airline may ask for.",
    "R": "Apply at the embassy or consulate before you book flights; processing times vary.",
    "X": "Entry is not allowed with this passport. This trip does not work for this traveller.",
}


def things():
    """The written content for every destination: {city: {items, stay, tip}}."""
    global _things
    if _things is None:
        _things = json.loads(THINGS_PATH.read_text(encoding="utf-8"))
    return _things


# ---------------------------------------------------------------- the days

def _take(pool, test=None):
    """Remove and return the first item in the pool that passes the test, or None."""
    for i, item in enumerate(pool):
        if test is None or test(item):
            return pool.pop(i)
    return None


def _meal(pool, areas):
    """A place to eat for the evening: one in the same area as the day's places, else the quickest one."""
    foods = [i for i in pool if i["kind"] == "food"]
    if not foods:
        return None
    pick = next((i for i in foods if i["area"] in areas), None) or sorted(foods, key=lambda i: i["hours"])[0]
    pool.remove(pick)
    return pick


def _slot(when, item):
    return {"when": when, "name": item["name"], "area": item["area"], "kind": item["kind"],
            "hours": item["hours"], "note": item["note"]}


def _fill(pool, first_when):
    """Items for one full day: the first one that has not been used, then up to two more that fit the hours,
    the same area first, then a place to eat for the evening."""
    day = []
    anchor = _take(pool, lambda i: i["kind"] not in ("trip", "food"))
    if anchor:
        day.append(anchor)
        hours = anchor["hours"]
        while len(day) < MAX_PER_DAY and hours < 5:
            fits = lambda i: i["kind"] not in ("trip", "food") and hours + i["hours"] <= DAY_HOURS
            more = _take(pool, lambda i: fits(i) and i["area"] == anchor["area"]) or _take(pool, fits)
            if not more:
                break
            day.append(more)
            hours += more["hours"]
    names = (first_when, "Afternoon", "Late afternoon")
    slots = [_slot(names[i], item) for i, item in enumerate(day)]
    meal = _meal(pool, {i["area"] for i in day})
    if meal:
        slots.append(_slot("Evening", meal))
    return slots


SLOW_DAYS = (
    ("A slow day", "Slow morning and a long lunch", "Sleep in, find a café you like, and take your time over lunch somewhere local."),
    ("Neighbourhoods", "Wander a neighbourhood off the main sights", "Pick an area you have not seen yet and walk it without a plan: side streets, small shops, a park."),
    ("Markets and parks", "A market in the morning, a park in the afternoon", "Browse a local market, then take a picnic or a book to a park."),
    ("Back to a favourite", "Go back to a favourite", "Return to the place you liked most so far, or try a cooking class or a spa."),
)


def _slow_day(stop, k):
    """A day with nothing left in the guide: something calm to do, never an empty "free day"."""
    _, name, note = SLOW_DAYS[k % len(SLOW_DAYS)]
    return [{"when": "All day", "name": name, "area": stop, "kind": "relax", "hours": 0, "note": note}]


def _slow_title(stop, k):
    return f"{SLOW_DAYS[k % len(SLOW_DAYS)][0]} in {stop}"


# How many nights a place holds before a stay there feels long. Detour's guides list about ten things everywhere, so running out of the guide
# says nothing about the city: Paris has far more to do than its guide. Only a stay longer than this gets the "not that much to do" sentence.
BIG_CITY_NIGHTS = 12
SMALL_CITY_NIGHTS = 5
DEFAULT_CITY_NIGHTS = 7
SMALL_CITIES = {"Abu Dhabi", "Almaty", "Amman", "Baku", "Belgrade", "Kraków", "Nairobi", "Porto", "Sarajevo", "Tbilisi", "Tirana", "Yerevan"}
BIG_CITIES = {"Amsterdam", "Athens", "Bangkok", "Barcelona", "Berlin", "Budapest", "Cairo", "Copenhagen", "Dubai", "Istanbul", "Kuala Lumpur",
              "Lisbon", "London", "Madrid", "Marrakech", "Paris", "Prague", "Rome", "Tokyo", "Vienna", "New York", "Los Angeles", "Singapore",
              "Hong Kong", "Seoul", "Mexico City", "Buenos Aires", "Rio de Janeiro", "Sydney", "Milan", "Florence", "Venice", "Munich"}


def city_nights(name):
    """The nights a place fills before a stay there is long for it."""
    if name in BIG_CITIES:
        return BIG_CITY_NIGHTS
    if name in SMALL_CITIES:
        return SMALL_CITY_NIGHTS
    return DEFAULT_CITY_NIGHTS


def spare_advice(days, stops, content=None):
    """Sentences for places where the stay is long for the place: two or more slow days, and more nights than the city holds
    (city_nights). A big city that ran out of its short guide gets nothing: there is plenty more to find there."""
    content = {} if content is None else content
    spare = {}
    for d in days:
        if any(sl.get("kind") == "relax" and sl.get("area") == d["stop"] and sl.get("when") == "All day" for sl in d["slots"]):
            spare[d["stop"]] = spare.get(d["stop"], 0) + 1
    out = []
    for s in stops:
        n = spare.pop(s["name"], 0)
        if n < 2:
            continue
        country = s.get("country")
        if not content.get(s["name"], {}).get("items"):
            out.append(f"Detour has no guide for {s['name']} yet, so {n} days there are only slow-day ideas: ask the AI to write the days.")
        elif s.get("nights", 0) > city_nights(s["name"]):
            elsewhere = f"another city in {country}" if country else "another city nearby"
            out.append(f"There is not that much to do in {s['name']} for {s['nights']} nights: think about adding {elsewhere}, "
                       f"or making the stay shorter. The {n} spare days are planned as slow days.")
    return out


def plan_days(stops, depart=None, content=None):
    """The days of a trip, in order: [{n, date, stop, title, slots: [{when, name, area, kind, hours, note}]}].

    stops: [{"name", "nights"}]. The first day is arrival, the first day in each later place is a travel day,
    and one extra day at the end is departure. A place with nothing left in its guide gets slow days (see spare_advice).
    content: {place name: guide}; the guides in things.json when not given."""
    content = things() if content is None else content
    total_nights = sum(s["nights"] for s in stops)
    days = []

    def add(stop, title, slots):
        n = len(days) + 1
        days.append({"n": n, "date": (depart + timedelta(days=n - 1)).isoformat() if depart else None,
                     "stop": stop, "title": title, "slots": slots})

    if total_nights == 0:
        stop = stops[-1]["name"]
        pool = [dict(i) for i in content.get(stop, {}).get("items", [])]
        add(stop, f"A day in {stop}", _fill(pool, "Morning") or _slow_day(stop, 0))
        return days

    for index, stop in enumerate(stops):
        name, nights = stop["name"], stop["nights"]
        if nights <= 0:
            continue
        pool = [dict(i) for i in content.get(name, {}).get("items", [])]
        full_days = nights - 1
        trip = _take(pool, lambda i: i["kind"] == "trip") if full_days >= 2 else None
        # The first day here is arrival (first place) or a travel day (later places): a light afternoon
        first_pool = [i for i in pool if i["hours"] <= 2 and i["kind"] not in ("trip", "food")]
        light = _take(pool, lambda i: i in first_pool)
        previous = next((s["name"] for s in reversed(stops[:index]) if s["nights"] > 0), None)
        slots = []
        if previous:
            slots.append({"when": "Morning", "name": f"Travel from {previous} to {name}", "area": "", "kind": "travel",
                          "hours": 0, "note": "The booking page lists the tickets for each leg."})
            title = f"On to {name}"
        else:
            title = f"Arrive in {name}"
        if light:
            slots.append(_slot("Afternoon", light))
        meal = _meal(pool, {light["area"]} if light else set())
        if meal:
            slots.append(_slot("Evening", meal))
        if not slots:
            slots = [{"when": "Afternoon", "name": f"Settle in and walk around {name}", "area": name, "kind": "walk", "hours": 2,
                      "note": "Drop the bags, get your bearings and find somewhere for dinner nearby."}]
        add(name, title, slots)
        slow = 0
        for k in range(full_days):
            if trip and k == full_days - 1:
                add(name, trip["name"], [_slot("All day", trip)])
                continue
            slots = _fill(pool, "Morning")
            if slots:
                add(name, slots[0]["name"], slots)
            else:
                add(name, _slow_title(name, slow), _slow_day(name, slow))
                slow += 1

    last = next(s["name"] for s in reversed(stops) if s["nights"] > 0)
    add(last, "Departure day", [{"when": "Morning", "name": "Check out and head to the airport", "area": "", "kind": "travel",
                                 "hours": 0, "note": "Leave plenty of time; check the airport transfer the day before."}])
    return days


# ---------------------------------------------------------------- the slides

def _resolve(conn, stops):
    out = []
    names = {r["code"]: r["name"] for r in conn.execute("SELECT code, name FROM countries")}
    for s in stops:
        row = conn.execute("SELECT * FROM places WHERE lower(name) = lower(?)", (s["name"],)).fetchone()
        if not row:
            raise ValueError(f"Unknown place: {s['name']}")
        out.append({"name": row["name"], "nights": s["nights"], "country_code": row["country_code"],
                    "country": names.get(row["country_code"], row["country_code"]), "lat": row["lat"], "lon": row["lon"]})
    return out


def _euro(n):
    return f"€{round(n):,}"


def _visa_slide(conn, stops, travellers, cost):
    """Each traveller with a passport: the status for every place, what to do next, and what it costs."""
    prepared = []
    for t in travellers:
        if t.get("passports"):
            codes, _ = optimizer._passport_codes(conn, t["passports"])
            prepared.append({"name": t.get("name"), "codes": codes, "origin": optimizer._place(conn, t["origin"])})
    rules = optimizer._rules(conn, sorted({c for p in prepared for c in p["codes"]})) if prepared else {}
    people = []
    for k, person in enumerate(prepared):
        rows = []
        for s in stops:
            check = traveller_check(rules, person["codes"], s["country_code"], person["origin"]["country_code"])
            status = check["status"] if check else None
            row = {"place": s["name"], "country": s["country"], "status": status,
                   "label": STATUS_LABEL[status] if status else "No visa data",
                   "group": STATUS_GROUP[status] if status else "unknown",
                   "step": VISA_STEP[status] if status else "No data for this passport. Ask the embassy before you book."}
            if check and check.get("days"):
                row["days"] = check["days"]
            rows.append(row)
        fee = cost["travellers"][k] if k < len(cost["travellers"]) else {"eur": None, "items": [], "unpriced": []}
        people.append({"name": person["name"] or f"Traveller {k + 1}", "from": person["origin"]["name"], "rows": rows,
                       "fee_eur": fee["eur"], "fee_items": [i for i in fee["items"] if i.get("eur")],
                       "fee_unpriced": [i["place"] for i in fee["items"] if i.get("eur") is None and i.get("status") not in ("S", "F", "X", None)]})
    missing = [t.get("name") or "A traveller" for t in travellers if not t.get("passports")]
    return {"id": "visa", "kind": "visa", "title": "Visas", "travellers": people, "no_passport": missing,
            "disclaimer": optimizer.DISCLAIMER}


def _stay_slide(stops, depart, people, content=None):
    content = things() if content is None else content
    start, _, dated = links.trip_dates(depart.isoformat() if depart else None, None)
    cursor = start
    places = []
    for s in stops:
        if s["nights"] <= 0:
            continue
        out = cursor + timedelta(days=s["nights"])
        daily = costs.daily_costs(s["country_code"])
        # a country with no price level has no estimate: the world average would be a number made up for it
        places.append({"name": s["name"], "country": s["country"], "nights": s["nights"],
                       "nightly_eur": daily["stay"] if daily["index_known"] else None,
                       "basis": "estimate" if daily["index_known"] else "unknown", "areas": content.get(s["name"], {}).get("stay", []),
                       "book": {"city": s["name"], "checkin": cursor.isoformat(), "checkout": out.isoformat(),
                                "adults": people}})
        cursor = out
    return {"id": "stay", "kind": "stay", "title": "Where to stay", "places": places, "assumed_dates": not dated,
            "note": ("Nightly prices are the model's estimate for a bed in a budget shared room, not quotes. "
                     "Detour has no hotel data yet, so the links open a Booking.com search for your dates.")}


def _photos_slide(stops, content=None):
    content = things() if content is None else content
    items = []
    for s in stops:
        picked = [i for i in content.get(s["name"], {}).get("items", []) if i["kind"] in PHOTO_KINDS][:3]
        items += [{"stop": s["name"], "name": i["name"], "query": f"{i['name']} {airports.town(s['name'])}"} for i in picked]
    return {"id": "photos", "kind": "photos", "title": "Photos", "items": items,
            "note": "Photos come from Wikipedia and Wikimedia Commons. Each one is credited with its author and licence."}


def _checklist(stops, visa, days, content=None):
    content = things() if content is None else content
    groups = {"Before you book": [], "Book": [], "Before you fly": []}
    before = groups["Before you book"]
    before.append("Check every passport is valid for the whole trip. Many countries want 3 to 6 months left after you leave.")
    for person in visa["travellers"]:
        by_label = {}
        for row in person["rows"]:
            by_label.setdefault((row["group"], row["label"]), []).append(row["place"])
        for (group, label), places in by_label.items():
            where = ", ".join(places)
            if group == "banned":
                before.append(f"{person['name']}: {where} does not allow this passport. Change the trip before you book.")
            elif group in ("electronic", "visa"):
                before.append(f"{person['name']}: {label} for {where}. Do this before you book flights.")
            elif group == "unknown":
                before.append(f"{person['name']}: no visa data for {where}. Ask the embassy.")
    if visa["no_passport"]:
        before.append("Add a passport for " + ", ".join(visa["no_passport"]) + " to see their visa rules.")
    book = groups["Book"]
    book.append("Flights: the booking page lists every leg, with the live price.")
    for s in stops:
        if s["nights"] > 0:
            book.append(f"{s['nights']} night{'s' if s['nights'] != 1 else ''} in {s['name']}.")
    seen = set()
    for d in days:
        for slot in d["slots"]:
            if slot["kind"] in ("travel", "free"):
                continue
            if BOOK_AHEAD.search(slot["note"]) and slot["name"] not in seen:
                seen.add(slot["name"])
                # a guide written by a model is not known to be right about this: say so
                lead = "Check whether to book ahead" if content.get(d["stop"], {}).get("source") == "ai" else "Book ahead"
                book.append(f"{lead}: {slot['name']} ({d['stop']}).")
    after = groups["Before you fly"]
    after += ["Travel insurance that covers every country on the trip.",
              "Phone: roaming costs or a local eSIM, and offline maps of each city.",
              "Copies of your passport, visas and bookings, on paper and on your phone.",
              "Tell your bank which countries you are going to, and carry a card that works abroad."]
    return {"id": "checklist", "kind": "checklist", "title": "Checklist",
            "groups": [{"title": t, "items": items} for t, items in groups.items() if items],
            "note": "Deadlines depend on the country and the season, so none are given here."}


def _tips(stops, cost, discounts, content=None):
    content = things() if content is None else content
    tips = []
    lines = {l["key"]: l for l in cost["lines"] if l["eur"] is not None}
    if lines and cost["total_eur"] > 0:
        key, line = max(lines.items(), key=lambda kv: kv[1]["eur"])
        share = round(100 * line["eur"] / cost["total_eur"])
        what = {"flights": "Flights", "stay": "Beds", "food": "Food", "transport": "Local transport", "visa": "Visa fees"}[key]
        tips.append(f"{what} are the biggest part of this trip, about {share}% of {_euro(cost['total_eur'])}. "
                    + {"flights": "Moving the dates by a few days can change the fare a lot.",
                       "stay": "Shared rooms and hostels are what the estimate assumes.",
                       "food": "Markets and cheap local places keep this down.",
                       "transport": "Walk where you can; a day pass beats single tickets if you ride a lot.",
                       "visa": "Check the official fee before you pay anyone else."}[key])
    for s in stops:
        guide = content.get(s["name"], {})
        if guide.get("tip"):
            tips.append(f"{s['name']}: {guide['tip']}" + (" (written by an AI model)" if guide.get("source") == "ai" else ""))
    tips.append("Ask for student prices at museums and on transport, and carry your student ID with your passport.")
    return {"id": "tips", "kind": "tips", "title": "Budget tips and discounts", "tips": tips,
            "discounts": [d for d in discounts if d], "discount_note": "Saved in your Detour account. Check each one applies before you pay."}


def _list(names):
    return ", ".join(names[:-1]) + " and " + names[-1] if len(names) > 1 else names[0]


def guide_summary(stops, content):
    """Where the places of a deck came from: {"ai": [...], "curated": [...], "none": [...], "model", "generated_at", "note"}.
    Only the places the trip stays in count."""
    names = list(dict.fromkeys(s["name"] for s in stops if s["nights"] > 0)) or [stops[-1]["name"]]
    have = lambda n: bool(content.get(n, {}).get("items"))
    ai = [n for n in names if have(n) and content[n].get("source") == "ai"]
    curated = [n for n in names if have(n) and content[n].get("source") != "ai"]
    none = [n for n in names if not have(n)]
    models = sorted({content[n]["model"] for n in ai if content[n].get("model")})
    dates = sorted(content[n]["generated_at"][:10] for n in ai if content[n].get("generated_at"))
    sentences = []
    if ai:
        who = f" ({', '.join(models)})" if models else ""
        sentences.append(f"Places in {_list([airports.town(n) for n in ai])} were written by an AI model{who} and have not been checked "
                         "by a person; check opening times before you go.")
    if curated:
        sentences.append(f"Places in {_list([airports.town(n) for n in curated])} were written for Detour from general knowledge.")
    if none:
        sentences.append(f"Detour has no guide for {_list([airports.town(n) for n in none])} yet, so those days are free.")
    return {"ai": ai, "curated": curated, "none": none, "model": models[0] if models else None,
            "generated_at": dates[-1] if dates else None, "note": " ".join(sentences)}


def add_day_trips(conn, days, stops):
    """Long stays get a day out by train or bus: Guangzhou's week has a day in Shenzhen, Madrid's a day in Toledo. One day trip for
    four to six nights in a place, two from seven; each replaces a slow day when there is one, else a day late in the stay (never
    the arrival, travel or departure day). The way there is the ground model's estimate (server/ground.py), said so on the day.
    Returns sentences for the note: the day trips made, and the next stop to think about when a stay is long."""
    from . import ground
    said = []
    for s in stops:
        if s["nights"] < 4 or s.get("lat") is None:
            continue
        try:
            near = ground.nearby(conn, s, 3.5, 30)
        except Exception:
            continue
        trips = sorted((n for n in near if n["day_trip"] and n["known"]), key=lambda n: n["best"]["hours"])
        own = [i for i, d in enumerate(days) if d["stop"] == s["name"]]
        # a place the guide already plans a day or a visit for (Kamakura from Tokyo) is not a day trip to add again
        text = " ".join(str(days[i].get("title", "")) + " " + " ".join(str(sl.get("name", "")) for sl in days[i]["slots"]) for i in own).lower()
        trips = [t for t in trips if t["name"].lower() not in text][: (2 if s["nights"] >= 7 else 1)]
        # the days that can be given up: not the first day in the place, nor the very last day of the trip
        free = [i for i in own[1:] if i != len(days) - 1]
        slow = [i for i in free if any(sl.get("kind") == "relax" and sl.get("when") == "All day" for sl in days[i]["slots"])]
        late = sorted(free, key=lambda i: abs(i - (own[0] + len(own) * 0.6)))
        used = set()
        for t in trips:
            pick = next((i for i in slow + late if i not in used), None)
            if pick is None:
                break
            used.add(pick)
            how = t["best"]
            time_text = ground.hours_text(how["hours"])
            price = how["price"]
            fare = f"about €{price['low']}–{price['high']}" if price["low"] != price["high"] else f"about €{price['low']}"
            days[pick]["title"] = f"Day trip to {t['name']}"
            days[pick]["slots"] = [
                {"when": "Morning", "name": f"{how['name']} to {t['name']}", "area": t["name"], "kind": "travel", "hours": time_text,
                 "note": f"About {time_text} each way, {fare} per person each way (an estimate: check the times and buy at the station or online)."},
                {"when": "Afternoon", "name": f"Explore {t['name']}", "area": t["name"], "kind": "trip", "hours": "half a day",
                 "note": f"{t['name']}, {t['country']}: walk the old centre and its best-known sights; ask the AI to plan this day in detail."},
                {"when": "Evening", "name": f"Back to {s['name']}", "area": s["name"], "kind": "travel", "hours": time_text, "note": ""},
            ]
            said.append(f"Day {pick + 1} is a day trip to {t['name']}, {time_text} away by {how['name'].lower()}.")
        further = sorted((n for n in near if not n["day_trip"] and n["known"]), key=lambda n: n["best"]["hours"])[:2] if s["nights"] >= 6 else []
        if further:
            names = " or ".join(f"{n['name']} ({ground.hours_text(n['best']['hours'])} by {n['best']['name'].lower()})" for n in further)
            said.append(f"With {s['nights']} nights in {s['name']} you could also spend a few of them in {names}.")
    return said


def build_itinerary(conn, trip, guides=None):
    """The day-by-day plan of a trip without the rest of the deck: what the Explore itinerary pop-up shows.

    trip: {stops: [{name, nights}], depart (date or None)}. The places, areas and tips are the guides' (AI-written or hand-written,
    said in `note`), arranged by the same day planner as the deck, so the two never disagree. No prices, visa rules or fees.
    Returns {title, nights, days, tips: {place: {text, ai}}, stay: [{stop, area, why}], pool: {place: [every place in its guide]},
    guide, note}. Raises ValueError for an unknown place."""
    stops = _resolve(conn, trip["stops"])
    content = ai_content.guides_for(conn, stops) if guides is None else guides
    guide = guide_summary(stops, content)
    days = plan_days(stops, trip.get("depart"), content)
    advice = spare_advice(days, stops, content)
    advice += add_day_trips(conn, days, stops)
    tips, stay, pool = {}, [], {}
    for s in stops:
        entry = content.get(s["name"], {})
        stays_here = s["nights"] > 0 or len(stops) == 1
        if entry.get("tip") and stays_here:
            tips[s["name"]] = {"text": entry["tip"], "ai": entry.get("source") == "ai"}
        if stays_here and s["name"] not in pool:
            stay += [{"stop": s["name"], "area": x["area"], "why": x["why"]} for x in entry.get("stay", [])]
            pool[s["name"]] = [{k: i[k] for k in ("name", "area", "kind", "hours", "note")} for i in entry.get("items", [])]
    return {"title": " → ".join(s["name"] for s in stops), "nights": sum(s["nights"] for s in stops), "days": days, "tips": tips,
            "stay": stay, "pool": pool,
            "guide": {k: guide[k] for k in ("ai", "curated", "none", "model", "generated_at")},
            "advice": advice,
            "note": " ".join([*advice, ASK_NOTE, guide["note"]]).strip()}


def build_deck(conn, trip, guides=None):
    """The deck for one trip.

    trip: {stops: [{name, nights}], travellers: [{name, passports, origin}], people, depart (date or None),
           flight ({eur, basis, ...} per person, as the screen priced it), discounts: [text]}
    guides: {place name: guide} to use in place of asking for them (for tests); by default they come from ai_content.guides_for.
    Raises ValueError for an unknown place, origin or passport."""
    stops = _resolve(conn, trip["stops"])
    content = ai_content.guides_for(conn, stops) if guides is None else guides
    guide = guide_summary(stops, content)
    travellers = trip.get("travellers") or []
    people = max(len(travellers), trip.get("people") or 1)
    depart = trip.get("depart")
    discounts = trip.get("discounts") or []
    cost = optimizer.trip_cost(conn, [{"name": s["name"], "nights": s["nights"]} for s in stops], trip.get("flight"), travellers)
    visa = _visa_slide(conn, stops, travellers, cost)
    days = plan_days(stops, depart, content)
    add_day_trips(conn, days, stops)
    nights = sum(s["nights"] for s in stops)
    names = [s["name"] for s in stops]
    countries = list(dict.fromkeys(s["country"] for s in stops))
    starts = []
    for t in travellers:
        origin = optimizer._place(conn, t["origin"])
        entry = next((x for x in starts if x["name"] == origin["name"]), None)
        if not entry:
            entry = {"name": origin["name"], "lat": origin["lat"], "lon": origin["lon"], "travellers": []}
            starts.append(entry)
        entry["travellers"].append(t.get("name") or "Traveller")

    when = None
    if depart:
        when = f"{depart.isoformat()} to {(depart + timedelta(days=nights)).isoformat()}"
    total = {"eur": cost["total_eur"], "complete": cost["complete"]}
    cover = {"id": "cover", "kind": "cover", "title": " → ".join(names), "subtitle": ", ".join(countries),
             "facts": [{"label": "Nights", "value": str(nights)},
                       {"label": "Dates", "value": when or "Not set"},
                       {"label": "Travellers", "value": str(people)},
                       {"label": "Per person", "value": (_euro(total["eur"]) if cost["total_eur"] else "Not priced")
                        + ("" if cost["complete"] else ", not everything is priced yet")}],
             "total": total}
    route = {"id": "route", "kind": "route", "title": "Route", "starts": starts,
             "stops": [{"name": s["name"], "country": s["country"], "lat": s["lat"], "lon": s["lon"], "nights": s["nights"]} for s in stops],
             "note": "Flights between places are booked one leg at a time; the booking page lists each one."}
    cost_slide = {"id": "cost", "kind": "cost", "title": "What it costs", "per": cost["per"], "lines": cost["lines"],
                  "total_eur": cost["total_eur"], "complete": cost["complete"], "unpriced": cost["unpriced"], "notes": cost["notes"]}
    days_slide = {"id": "days", "kind": "days", "title": "Day by day", "days": days,
                  "note": f"{ASK_NOTE} {guide['note']}".strip()}
    stay_slide = _stay_slide(stops, depart, people, content)
    photos_slide = _photos_slide(stops, content)
    for slide in (stay_slide, photos_slide):
        slide["note"] = f"{slide['note']} {guide['note']}".strip()
    slides = [cover, route, visa, cost_slide, days_slide, stay_slide, photos_slide,
              _tips(stops, cost, discounts, content), _checklist(stops, visa, days, content)]
    return {"title": " → ".join(names), "nights": nights, "people": people, "per": "person", "slides": slides,
            "guide": {k: guide[k] for k in ("ai", "curated", "none", "model", "generated_at")},
            "disclaimer": optimizer.DISCLAIMER}
