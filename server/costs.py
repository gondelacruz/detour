"""What a trip costs one person: flights, stay, food, local transport and visa fee.

No web code in here, so it can be tested on its own. Every line of a breakdown says how sure it is:

  live       a price from a live search (Google Flights through SerpApi)
  cached     a real ticket price seen in other people's searches (Aviasales), with the day it was seen
  published  a fee published by a government (visa fees), with the page it came from and the day it was checked
  estimate   modelled by Detour from a country's price level; nobody quoted this price
  none       nothing to pay (visa free)
  unknown    not priced yet; the line says so and is left out of the total

Stay, food and transport are estimates. They come from one formula on the World Bank's price level index
(International Comparison Program, 2021, world average = 100), so a cheap country costs less than an expensive one.
The formula is rough: it knows the country, not the city, the season or the traveller's habits.
"""
import json
from pathlib import Path

from .visa import SCHENGEN, STATUS_GROUP, STATUS_LABEL

# Price level of each country, world average = 100: the World Bank's International Comparison Program, 2021, for 189
# countries and territories, as listed on Wikipedia's "List of countries by price level" (server/seed/price_levels.json).
# A country that is not in the list has no price level; the model then says so instead of guessing (see price_level).
_LEVELS = json.loads((Path(__file__).resolve().parent / "seed" / "price_levels.json").read_text(encoding="utf-8"))
PRICE_LEVEL = _LEVELS["levels"]
WORLD_AVERAGE = 100.0
PRICE_LEVEL_SOURCE = "World Bank International Comparison Program 2021, via Wikipedia (read 2026-11-25)"

# Euros per person: a fixed part (what even a cheap place costs a visitor) plus a part per price-level point.
STAY = (6.0, 0.25)        # one night in a budget shared room (a hostel bed or half of a cheap double)
FOOD = (5.0, 0.22)        # one day of cheap meals and some groceries
TRANSPORT = (2.0, 0.06)   # one day of local buses, metro and the odd short taxi
MODEL_NOTE = ("Stay is a bed in a budget shared room; food is cheap meals and some groceries; transport is local "
              "buses and metro. Counted per night of the stay. Estimates from the country's price level, not quotes.")


def price_level(country_code):
    """(index, known). A country without data gets the world average and known=False."""
    index = PRICE_LEVEL.get((country_code or "").upper())
    return (index, True) if index is not None else (WORLD_AVERAGE, False)


def daily_costs(country_code):
    """Euros per person: a night's stay, and a day's food and transport, for a destination country."""
    index, known = price_level(country_code)
    return {
        "stay": round(STAY[0] + STAY[1] * index),
        "food": round(FOOD[0] + FOOD[1] * index),
        "transport": round(TRANSPORT[0] + TRANSPORT[1] * index),
        "index": index,
        "index_known": known,
    }


# ---------------------------------------------------------------- visa fees

FEES_CHECKED = "2026-11-24"
# The app shows euros at fixed example rates (ui.js); the server uses the same ones, so the two never disagree.
PER_EURO = {"EUR": 1.0, "USD": 1.08, "GBP": 0.85, "JPY": 165.0, "JOD": 1.08 * 0.709}   # JOD is pegged to the dollar


def to_euro(amount, currency):
    return amount / PER_EURO[currency]


def _fee(amount, currency, what, source, checked_with="official page"):
    return {"amount": amount, "currency": currency, "what": what, "source": source,
            "checked": FEES_CHECKED, "checked_with": checked_with}


# (destination country, status letter) -> the fee one adult pays. Status letters: A = ETA, E = e-Visa,
# V = visa on arrival, R = visa needed. Only fees checked against a page are listed; every other case is "not priced".
VISA_FEES = {
    ("GB", "A"): _fee(20, "GBP", "UK electronic travel authorisation (ETA)", "https://www.gov.uk/eta"),
    ("GB", "R"): _fee(135, "GBP", "UK Standard Visitor visa, up to 6 months", "https://www.gov.uk/standard-visitor/apply-standard-visitor-visa"),
    ("KE", "A"): _fee(30, "USD", "Kenya eTA, single entry (card charges extra)", "https://etakenya.go.ke/eligibility"),
    ("JP", "E"): _fee(15000, "JPY", "Japan single-entry visa, since 1 July 2026", "https://www.mofa.go.jp/j_info/visit/visa/procedure/pagewe_000001_00391.html"),
    ("JP", "R"): _fee(15000, "JPY", "Japan single-entry visa, since 1 July 2026", "https://www.mofa.go.jp/j_info/visit/visa/procedure/pagewe_000001_00391.html"),
    ("AZ", "E"): _fee(25, "USD", "Azerbaijan ASAN e-Visa (20 USD state fee plus a 5 USD service fee)", "https://thehague.mfa.gov.az/en/content/38/asan-visa-e-visa", "official page for the state fee, a travel site for the service fee"),
    ("EG", "E"): _fee(30, "USD", "Egypt e-Visa, single entry", "https://visasnews.com/?p=37271", "a news report of the official portal"),
    ("EG", "V"): _fee(30, "USD", "Egypt visa on arrival, paid in cash", "https://blog.wego.com/egypt-visa-fee/", "a travel site"),
    ("JO", "V"): _fee(40, "JOD", "Jordan visa on arrival, single entry (waived with a Jordan Pass bought before arrival)", "https://jordanpass.jo/contents/FAQs.aspx", "the Jordan Pass site for the waiver, a travel site for the fee"),
}
# One Schengen visa covers every Schengen country, so it is charged once per trip
for _code in SCHENGEN:
    VISA_FEES[(_code, "R")] = _fee(90, "EUR", "Schengen short-stay visa (adult)", "https://www.auswaertiges-amt.de/en/-/2658682")
SCHENGEN_ZONE = "SCHENGEN"
# ETIAS (EUR 20) is not charged: the EU says it is not in operation and has no start date.


def visa_fee(country_code, status):
    """What one traveller pays to enter one country, from the status letter of their best passport.

    Returns {status, label, eur, basis, detail}; eur is None when the fee is not priced."""
    if status is None:
        return {"status": None, "label": "No visa data", "eur": None, "basis": "unknown", "detail": "No visa data for this passport"}
    label = STATUS_LABEL[status]
    group = STATUS_GROUP[status]
    if group == "free":
        return {"status": status, "label": label, "eur": 0.0, "basis": "none", "detail": label}
    if group == "banned":
        return {"status": status, "label": label, "eur": None, "basis": "unknown", "detail": "Entry not allowed with this passport"}
    fee = VISA_FEES.get(((country_code or "").upper(), status))
    if not fee:
        return {"status": status, "label": label, "eur": None, "basis": "unknown", "detail": f"{label}: the fee is not priced yet"}
    return {"status": status, "label": label, "eur": to_euro(fee["amount"], fee["currency"]), "basis": "published",
            "detail": fee["what"], "amount": fee["amount"], "currency": fee["currency"], "source": fee["source"],
            "checked": fee["checked"], "checked_with": fee["checked_with"]}


def traveller_visa(country_codes, statuses):
    """One traveller's visa costs for a trip through these countries (in order).

    statuses maps each country code to the status letter of this traveller's best passport (or None).
    Schengen countries count once. Returns {eur, items, unpriced}; eur adds up only the priced fees."""
    seen, items, unpriced, total = set(), [], [], 0.0
    for code in country_codes:
        zone = SCHENGEN_ZONE if code in SCHENGEN else code
        if zone in seen:
            continue
        seen.add(zone)
        item = {"country": code, **visa_fee(code, statuses.get(code))}
        items.append(item)
        if item["eur"] is None:
            unpriced.append(code)
        else:
            total += item["eur"]
    return {"eur": total, "items": items, "unpriced": unpriced}


# ---------------------------------------------------------------- the breakdown

FLIGHT_BASES = ("live", "cached", "estimate")


def _flight_line(flight):
    if not flight or flight.get("eur") is None:
        return {"key": "flights", "label": "Flights", "eur": None, "basis": "unknown", "detail": "Not included"}
    basis = flight.get("basis") if flight.get("basis") in FLIGHT_BASES else "estimate"
    line = {"key": "flights", "label": "Flights", "eur": round(flight["eur"]), "basis": basis,
            "detail": flight.get("detail") or ""}
    for key in ("source", "checked_at"):
        if flight.get(key):
            line[key] = flight[key]
    return line


def breakdown(stops, flight=None, travellers=None, nights=None):
    """The per-person cost of a trip.

    stops       [{"country": "AZ", "name": "Baku", "nights": 5}, ...] in trip order
    flight      {"eur": per person, "basis": "live" | "cached" | "estimate", "source", "checked_at", "detail"} or None
    travellers  [{"name": str, "statuses": {country code: status letter or None}}]; omit for a trip with no
                passport information (the visa line then says it is not included)
    Returns {per, nights, lines, total_eur, complete, unpriced, notes, travellers}.
    """
    total_nights = sum(s["nights"] for s in stops) if nights is None else nights
    lines = [_flight_line(flight)]

    # Stay, food and transport: each stop's nights at that country's daily costs. A country with no price level is
    # not priced: its nights are left out and the line says so (a guess would look like a number).
    parts = {"stay": 0.0, "food": 0.0, "transport": 0.0}
    no_level = [s for s in stops if s["nights"] > 0 and not price_level(s["country"])[1]]
    for s in stops:
        if s in no_level:
            continue
        daily = daily_costs(s["country"])
        for key in parts:
            parts[key] += daily[key] * s["nights"]
    unpriced_stops = [f"Stay, food and transport in {s['name']}" for s in no_level]
    if total_nights > 0 and len(no_level) == len([s for s in stops if s["nights"] > 0]):
        where = ", ".join(s["name"] for s in no_level)
        for key, label in (("stay", "Stay"), ("food", "Food"), ("transport", "Local transport")):
            lines.append({"key": key, "label": label, "eur": None, "basis": "unknown",
                          "detail": f"No price level for {where} yet, so this is not priced"})
    elif total_nights > 0:
        first = daily_costs(stops[0]["country"])
        many = len(stops) > 1
        for key, label, unit in (("stay", "Stay", "night"), ("food", "Food", "day"), ("transport", "Local transport", "day")):
            detail = (f"{total_nights} {unit}s across {len(stops)} places" if many
                      else f"€{first[key]} × {total_nights} {unit}{'s' if total_nights != 1 else ''}")
            line = {"key": key, "label": label, "eur": round(parts[key]), "basis": "estimate", "detail": detail,
                    "source": "Detour estimate from the country's price level"}
            if no_level:
                line.update(partial=True, detail=f"{detail}; not priced: {', '.join(s['name'] for s in no_level)}")
            lines.append(line)
    else:
        lines.append({"key": "stay", "label": "Stay, food and transport", "eur": None, "basis": "unknown",
                      "detail": "Add a return date to see these"})

    # Visa: every traveller pays their own; the line is the average per person
    visa_people, unpriced = [], []
    if travellers:
        codes = [s["country"] for s in stops]
        names = {s["country"]: s["name"] for s in stops}
        for person in travellers:
            result = traveller_visa(codes, person["statuses"])
            for item in result["items"]:
                item["place"] = names[item["country"]]
            visa_people.append({"name": person.get("name"), **result})
            unpriced.extend(f"Visa fee for {names[code]}" for code in result["unpriced"])
        priced = sum(p["eur"] for p in visa_people)
        none_priced = all(p["unpriced"] and not any(i["eur"] for i in p["items"]) for p in visa_people)
        some_unpriced = any(p["unpriced"] for p in visa_people)
        if none_priced:
            visa_line = {"key": "visa", "label": "Visa", "eur": None, "basis": "unknown",
                         "detail": "The visa fees for this trip are not priced yet"}
        else:
            visa_line = {"key": "visa", "label": "Visa", "eur": round(priced / len(visa_people)), "basis": "published",
                         "detail": "Average per person; each traveller's own fee is listed below"}
            if some_unpriced:
                visa_line.update(partial=True, detail="Average per person, a minimum: some fees are not priced yet")
            elif priced == 0:
                visa_line.update(basis="none", detail="Visa free for everyone")
        lines.append(visa_line)
    else:
        lines.append({"key": "visa", "label": "Visa", "eur": None, "basis": "unknown",
                      "detail": "Not included: it depends on each traveller's passport"})

    priced_lines = [l["eur"] for l in lines if l["eur"] is not None]
    missing = [l["label"] for l in lines if l["eur"] is None and not (l["key"] == "visa" and travellers)]
    return {
        "per": "person",
        "nights": total_nights,
        "lines": lines,
        "total_eur": sum(priced_lines),
        "complete": not missing and not unpriced and not unpriced_stops,
        "unpriced": missing + unpriced_stops + sorted(set(unpriced)),
        "notes": [MODEL_NOTE],
        "travellers": visa_people,
    }
