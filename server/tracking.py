"""Price tracking: the routes a person follows, and the price history behind each. No web code in here.

History points come from the fare jobs (ingest_fares): the weekly job adds one per route and month, and the daily job
re-checks only the routes someone tracks. Everything shown is a real price found by other travellers' searches;
a route with no real price yet says so instead of drawing a made-up line.
"""
import re
from datetime import datetime, timezone

from .codes import PLACE_CODES, place_code, search_link

MAX_TRACKED = 5          # per free account: every tracked route costs a request every day
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
FLAT_BELOW = 0.01        # a move of under 1% (and under 1 euro) counts as flat


class LimitReached(Exception):
    pass


def _today():
    return datetime.now(timezone.utc).date()


def _months_ahead(month):
    today = _today()
    return (int(month[:4]) - today.year) * 12 + int(month[5:7]) - today.month


def _place(conn, name):
    row = conn.execute("SELECT * FROM places WHERE lower(name) = lower(?)", ((name or "").strip(),)).fetchone()
    if not row:
        raise ValueError(f"Unknown place: {name}")
    return row


def _seed_history(conn, origin_id, dest_id, month):
    """The weekly job already stored a price for each day. Starting to track uses the cheapest one for that month."""
    row = conn.execute(
        "SELECT flight_eur, departs_on, source, snapshot_at FROM fares WHERE origin_id = ? AND destination_id = ? "
        "AND is_estimate = 0 AND travel_date IS NOT NULL AND travel_date >= ? AND travel_date <= ? "
        "ORDER BY flight_eur LIMIT 1", (origin_id, dest_id, month + "-01", month + "-31")).fetchone()
    if row:
        conn.execute(
            "INSERT INTO fare_history (origin_id, destination_id, month, day, flight_eur, departs_on, source, snapshot_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (origin_id, destination_id, month, day) DO NOTHING",
            (origin_id, dest_id, month, row["snapshot_at"][:10], row["flight_eur"], row["departs_on"], row["source"],
             row["snapshot_at"]))


def add_route(conn, user_id, origin_name, dest_name, month, target_eur=None):
    """Starts tracking. Returns the new route's id. Raises ValueError for bad input, LimitReached at the limit."""
    origin = _place(conn, origin_name)
    try:
        dest = _place(conn, dest_name)
    except ValueError:
        dest = None
    if not dest or dest["kind"] == "country":   # a country: its best airport from this origin
        from . import fly_into
        try:
            dest = _place(conn, fly_into.choose(conn, dest["name"] if dest else dest_name, [origin_name], month, use_ai=False)["city"])
        except ValueError:
            raise ValueError(f"Unknown place: {dest_name}")
    if origin["id"] == dest["id"]:
        raise ValueError("From and to are the same place.")
    codes = place_code(origin), place_code(dest)
    if not all(codes) or codes[0] == codes[1]:
        raise ValueError("There is no flight to track between those two places.")
    if not MONTH_RE.match(month or "") or not 0 <= _months_ahead(month) <= 11:
        raise ValueError("Pick a month within the next 12 months.")
    if target_eur is not None and not 0 <= float(target_eur) <= 100000:
        raise ValueError("That price is not valid.")
    if conn.execute("SELECT 1 FROM tracked_routes WHERE user_id = ? AND origin_id = ? AND destination_id = ? AND month = ?",
                    (user_id, origin["id"], dest["id"], month)).fetchone():
        raise ValueError("You are already tracking that route and month.")
    if conn.execute("SELECT COUNT(*) AS n FROM tracked_routes WHERE user_id = ?", (user_id,)).fetchone()["n"] >= MAX_TRACKED:
        raise LimitReached(f"You can track {MAX_TRACKED} routes. Stop tracking one to add another.")
    row = conn.execute(
        "INSERT INTO tracked_routes (user_id, origin_id, destination_id, month, target_eur, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
        (user_id, origin["id"], dest["id"], month, target_eur,
         datetime.now(timezone.utc).replace(microsecond=0).isoformat())).fetchone()
    _seed_history(conn, origin["id"], dest["id"], month)
    conn.commit()
    return row["id"]


def set_target(conn, user_id, route_id, target_eur):
    if target_eur is not None and not 0 <= float(target_eur) <= 100000:
        raise ValueError("That price is not valid.")
    cur = conn.execute("UPDATE tracked_routes SET target_eur = ? WHERE id = ? AND user_id = ?",
                       (target_eur, route_id, user_id))
    conn.commit()
    return bool(cur.rowcount)


def remove_route(conn, user_id, route_id):
    cur = conn.execute("DELETE FROM tracked_routes WHERE id = ? AND user_id = ?", (route_id, user_id))
    conn.commit()
    return bool(cur.rowcount)


def _status(prices):
    if not prices:
        return "waiting"
    if len(prices) == 1:
        return "new"
    last, before = prices[-1], prices[-2]
    if abs(last - before) < max(1.0, FLAT_BELOW * before):
        return "flat"
    return "down" if last < before else "up"


def list_routes(conn, user_id):
    out = []
    rows = conn.execute(
        "SELECT t.*, o.name AS origin, d.name AS destination, o.iata AS origin_iata, d.iata AS destination_iata "
        "FROM tracked_routes t "
        "JOIN places o ON o.id = t.origin_id JOIN places d ON d.id = t.destination_id "
        "WHERE t.user_id = ? ORDER BY t.id", (user_id,)).fetchall()
    for t in rows:
        history = conn.execute(
            "SELECT day, flight_eur, departs_on, source FROM fare_history WHERE origin_id = ? AND destination_id = ? "
            "AND month = ? ORDER BY day", (t["origin_id"], t["destination_id"], t["month"])).fetchall()
        prices = [h["flight_eur"] for h in history]
        latest = history[-1] if history else None
        week_ago = None
        if latest:
            cutoff = datetime.fromisoformat(latest["day"]).toordinal() - 7
            older = [h for h in history if datetime.fromisoformat(h["day"]).toordinal() <= cutoff]
            week_ago = older[-1]["flight_eur"] if older else None
        target = t["target_eur"]
        link = None
        if latest:
            link = search_link(PLACE_CODES.get(t["origin"]) or t["origin_iata"],
                               PLACE_CODES.get(t["destination"]) or t["destination_iata"], latest["departs_on"])
        out.append({
            "id": t["id"], "origin": t["origin"], "destination": t["destination"], "month": t["month"],
            "target_eur": target, "created_at": t["created_at"], "status": _status(prices),
            "latest": {"price_eur": latest["flight_eur"], "day": latest["day"], "departs_on": latest["departs_on"],
                       "link": link} if latest else None,
            "change_since_last_eur": round(prices[-1] - prices[-2]) if len(prices) > 1 else None,
            "change_week_eur": round(prices[-1] - week_ago) if latest and week_ago is not None else None,
            "lowest_eur": min(prices) if prices else None,
            "below_target": bool(latest and target is not None and latest["flight_eur"] <= target),
            "history": [{"day": h["day"], "price_eur": h["flight_eur"]} for h in history],
        })
    return out
