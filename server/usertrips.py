"""A person's trips in the v2 app, kept one row each (table user_trips).

The app sends a trip when it changes: PUT /api/me/trips/{id} with the whole trip. Each trip carries updatedAt, stamped by the app
when it was last edited; the server keeps whichever copy was edited last, so a phone that was offline for a day cannot overwrite a
newer edit made on the laptop, and saving one trip never touches the others. A trip that was deleted stays as a marker
({"deleted": true}) so the deletion reaches the other devices.

Accounts from before this kept every trip in one "trips" item of user_data: it is moved here the first time the trips are read,
and an app still on the old version that saves that item has each trip in it saved here instead.
"""
import json
import re

from server import auth

MAX_TRIP_BYTES = 1_500_000      # one trip, pictures a person added included
MAX_TRIPS = 500                 # per account, deleted markers included
TRIP_ID = re.compile(r"^[A-Za-z0-9_.:-]{1,80}$")


class TooBig(ValueError):
    pass


def _edited(trip):
    stamp = trip.get("updatedAt")
    return stamp if isinstance(stamp, str) and len(stamp) <= 40 else ""


def check(trip_id, trip):
    """The trip as it will be kept, as text. Raises ValueError (TooBig when it is too big)."""
    if not TRIP_ID.match(trip_id or ""):
        raise ValueError("That trip has no usable id")
    if not isinstance(trip, dict) or trip.get("id") != trip_id:
        raise ValueError("That is not a trip")
    text = json.dumps(trip, separators=(",", ":"))
    if len(text.encode()) > MAX_TRIP_BYTES:
        raise TooBig("That trip is too big to save")
    return text


def _stored(conn, user_id, trip_id):
    return conn.execute("SELECT value, edited_at FROM user_trips WHERE user_id = ? AND trip_id = ?", (user_id, trip_id)).fetchone()


def put(conn, user_id, trip_id, trip, commit=True):
    """Keeps the trip unless the copy already kept was edited later. Gives {"stored": bool, "trip": the copy now kept}."""
    text = check(trip_id, trip)
    have = _stored(conn, user_id, trip_id)
    if have and have["edited_at"] > _edited(trip):
        return {"stored": False, "trip": json.loads(have["value"])}
    if not have:
        count = conn.execute("SELECT COUNT(*) AS n FROM user_trips WHERE user_id = ?", (user_id,)).fetchone()["n"]
        if count >= MAX_TRIPS:
            raise ValueError("There are too many trips on this account")
    conn.execute(
        "INSERT INTO user_trips (user_id, trip_id, value, edited_at, updated_at) VALUES (?, ?, ?, ?, ?) "
        "ON CONFLICT (user_id, trip_id) DO UPDATE SET value = excluded.value, edited_at = excluded.edited_at, updated_at = excluded.updated_at",
        (user_id, trip_id, text, _edited(trip), auth.now().isoformat()))
    if commit:
        conn.commit()
    return {"stored": True, "trip": trip}


def put_many(conn, user_id, trips):
    """Each trip of a list (the old all-in-one save), the ones that cannot be kept left out. Gives how many were kept."""
    kept = 0
    for t in trips if isinstance(trips, list) else []:
        try:
            kept += put(conn, user_id, t.get("id") if isinstance(t, dict) else None, t, commit=False)["stored"]
        except ValueError:
            continue
    conn.commit()
    return kept


def _move_old(conn, user_id):
    row = conn.execute("SELECT value FROM user_data WHERE user_id = ? AND key = 'trips'", (user_id,)).fetchone()
    if not row:
        return
    try:
        put_many(conn, user_id, json.loads(row["value"]))
    except ValueError:
        pass
    conn.execute("DELETE FROM user_data WHERE user_id = ? AND key = 'trips'", (user_id,))
    conn.commit()


def all_trips(conn, user_id):
    _move_old(conn, user_id)
    rows = conn.execute("SELECT value FROM user_trips WHERE user_id = ?", (user_id,)).fetchall()
    trips = [json.loads(r["value"]) for r in rows]
    return sorted(trips, key=lambda t: str(t.get("createdAt", "")))
