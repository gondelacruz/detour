"""Stopovers and self-transfers (Find me a layover): what each stop is, what it risks and what it costs.

Every stop offered is two one-way tickets bought separately: origin to the stop, then the stop to the destination.
That is a self-transfer. This module says so for every stop and spells out the risks, so a screen never presents
it as an ordinary connection.

Left out on purpose:
- Hidden-city ticketing (a ticket to a city past the real destination, skipping the last flight). Both flights
  here are flown, and the stop is never the origin or the destination.
- One-ticket connections and airline stopover fares. Our fares do not say which airline flies a route or which hub
  it connects through, so nothing here can honestly carry those labels yet.
"""
from . import costs
from .visa import STATUS_LABEL

DETOUR_RATIO = 1.6          # the same limit the fare builder uses for a hub: both flights together at most 1.6x the direct line
DETOUR_ALLOWANCE_KM = 1000  # ... or at most this much longer, so short trips still get options

TICKET_LABEL = {
    "single": "One ticket",
    "self_transfer": "Two separate tickets (self-transfer)",
}
LEVELS = ("low", "medium", "high")
CAN_APPLY = ("A", "E", "V")   # ETA, e-Visa, visa on arrival: gettable on the way
CANNOT = ("R", "X")           # a visa in advance, or not allowed: the stop is not offered

NOTES = [
    "Every stop here is two separate tickets. One-ticket connections and airline stopover fares are not in our data yet.",
    "Flights are one way, per person. Stay, food and transport in the stop are estimates.",
]


def is_detour(direct_km, via_km):
    """True when going through the stop is too far out of the way to be a sensible stop."""
    if not direct_km or direct_km <= 0:
        return False
    return via_km > max(DETOUR_RATIO * direct_km, direct_km + DETOUR_ALLOWANCE_KM)


def _risk(key, level, text):
    return {"key": key, "level": level, "text": text}


def hub_entry(hub, country, people):
    """Can every traveller enter the stop's country, and what does it cost them?

    people: [{"name", "status"}], one per traveller; status is a letter from the visa table, or None with no data.
    Returns {"blocked": [reasons], "travellers": [...], "fee_eur": average per person, "fee_partial", "risk"}.
    """
    rows, blocked, total, partial = [], [], 0.0, False
    for person in people:
        status = person["status"]
        fee = costs.visa_fee(country, status)
        row = {"name": person["name"], "status": status, "label": STATUS_LABEL.get(status, "No visa data"),
               "fee_eur": fee["eur"], "fee_basis": fee["basis"]}
        for key in ("detail", "source", "checked", "checked_with", "amount", "currency"):
            if key in fee:
                row[key] = fee[key]
        rows.append(row)
        if status in CANNOT:
            blocked.append(f"{person['name']}: {STATUS_LABEL[status].lower()} for {hub}")
        if fee["eur"] is None:
            partial = True
        else:
            total += fee["eur"]

    risk = None
    needs = [r for r in rows if r["status"] in CAN_APPLY or r["status"] is None]
    if needs:
        parts = sorted({f"{r['name']}: {r['label'].lower()}" for r in needs})
        risk = _risk("hub_entry", "medium",
                     f"On separate tickets you normally pass immigration in {hub} to collect your bags and check in again, "
                     f"so its entry rules apply. {'; '.join(parts)}.")
    return {"blocked": blocked, "travellers": rows, "fee_eur": (total / len(rows)) if rows else None,
            "fee_partial": partial, "risk": risk}


def risks(hub, nights, entry):
    """The risks of this stop, and the worst level among them."""
    found = []
    if nights == 0:
        found.append(_risk("missed_connection", "high",
                           f"Same-day change in {hub} on separate tickets: if the first flight is late, the second one "
                           f"is not protected and nobody rebooks you."))
    else:
        found.append(_risk("missed_connection", "low",
                           f"{nights} {'night' if nights == 1 else 'nights'} in {hub} leaves room for a late first flight."))
    found.append(_risk("separate_tickets", "medium",
                       "Two tickets, two bookings: if one flight is cancelled or changed, the other airline owes you "
                       "nothing and you would buy a new ticket. You also collect your bags and check in again."))
    if entry and entry["risk"]:
        found.append(entry["risk"])
    return found, max((r["level"] for r in found), key=LEVELS.index)


def time_in_stop(country, nights):
    """What the nights in the stop cost one person: stay, food and local transport, all estimates (see costs.py)."""
    if nights <= 0:
        return {"nights": 0, "stay": 0, "food": 0, "transport": 0, "eur": 0, "basis": "none"}
    daily = costs.daily_costs(country)
    parts = {k: daily[k] * nights for k in ("stay", "food", "transport")}
    return {"nights": nights, **parts, "eur": sum(parts.values()), "basis": "estimate"}
