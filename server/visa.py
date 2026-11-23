"""Visa rules for a group. A Python port of visa.js, kept in step with it.

Each passenger's best passport counts, and the group gets the strictest answer across its passengers.
A passenger who lives in a Schengen country can enter other Schengen countries without a visa.
"""

SCHENGEN = {
    "AT", "BE", "BG", "CH", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IS", "IT",
    "LI", "LT", "LU", "LV", "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI", "SK",
}

# Each status belongs to one group: free, electronic, visa, banned.
STATUS_GROUP = {"S": "free", "F": "free", "A": "electronic", "E": "electronic", "V": "visa", "R": "visa", "X": "banned"}
STATUS_LABEL = {
    "S": "Own country", "F": "Visa free", "A": "ETA", "E": "e-Visa",
    "V": "Visa on arrival", "R": "Visa needed", "X": "Not allowed",
}
GROUP_RANK = {"free": 0, "electronic": 1, "visa": 2, "banned": 3}
GROUP_ORDER = ["free", "electronic", "visa", "banned"]


def passport_check(rules, passport, dest, residence=None):
    """What one passport allows for one destination country. rules[passport][dest] = (status, days)."""
    if passport == dest:
        return {"status": "S"}
    if residence and residence == dest:
        return {"status": "F", "via": "resident"}
    if residence and residence in SCHENGEN and dest in SCHENGEN:
        return {"status": "F", "via": "schengen"}
    row = rules.get(passport, {}).get(dest)
    if row is None:
        return None
    status, days = row
    out = {"status": status}
    if days:
        out["days"] = days
    return out


def traveller_check(rules, passports, dest, residence=None):
    """The best answer across one traveller's passports, or None when no passport has data."""
    options = []
    for passport in passports:
        check = passport_check(rules, passport, dest, residence)
        if check:
            options.append({"passport": passport, **check})
    if not options:
        return None
    options.sort(key=lambda o: GROUP_RANK[STATUS_GROUP[o["status"]]])
    return options[0]


def group_group(checks):
    """The strictest group across a list of per-traveller checks (None entries are skipped)."""
    known = [c for c in checks if c]
    if not known:
        return None
    return max((STATUS_GROUP[c["status"]] for c in known), key=lambda g: GROUP_RANK[g])
