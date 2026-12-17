"""Shared itineraries and travel documents. No web code in here (the routes are in sharing_routes.py).

A shared trip is the owner's itinerary document kept on the server, with the people who may edit it. Everyone edits the same
JSON document (see itinerary.py). When two people save at the same time the server does not throw one away: it merges the
saves field by field against the version the person started from (a three way merge), so two friends adding different
places to the same day both keep theirs. Only when both changed the very same field does the person saving win.

Travel documents (boarding passes, tickets, booking codes, insurance) are files kept in the database with the trip. A file
belongs either to a shared trip (everyone in it can see it) or to one person's own trip (only they can). Files are never
trusted: the type is decided from the file's first bytes, not from what the browser said, only a short list of types is
accepted, and the size is bounded per file, per trip and per person.
"""
import json
import re
import secrets
from datetime import datetime, timezone

from . import itinerary

MAX_OWNED = 10                  # shared trips one person starts
MAX_MEMBERS = 12                # people in one trip
MAX_VERSIONS = 40               # earlier versions kept to merge against
MAX_DOC_BYTES = 450_000
ROLES = ("owner", "editor")

MAX_FILE_BYTES = 8 * 1024 * 1024
MAX_FILES_PER_TRIP = 30
MAX_TRIP_BYTES = 60 * 1024 * 1024
MAX_USER_BYTES = 200 * 1024 * 1024
LABELS = ("boarding", "ticket", "stay", "insurance", "id", "other")

REF_RE = re.compile(r"^([sp]):([A-Za-z0-9_.:-]{1,120})$")


class Refused(Exception):
    """Something the person asked for that cannot be done. `status` is the HTTP status the route answers with."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def _now():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _token(n=16):
    return secrets.token_urlsafe(n)


# ---------- merging two saves ----------


class _Missing:
    pass


_MISSING = _Missing()
# lists inside the document whose entries have a name of their own, so two people's changes to different entries both stay
LIST_KEYS = {"days": "id", "items": "id", "flights": "id", "hotels": "stop",
             # the trips of the app at / (see is_trip): its lists whose entries carry an id
             "bookings": "id", "expenses": "id", "places": "id", "todos": "id", "people": "id", "blocks": "id", "comments": "id"}


def _ordered_ids(rows, key):
    if not all(isinstance(r, dict) for r in rows):
        return None
    ids = [r.get(key) for r in rows]
    return ids if all(isinstance(i, str) for i in ids) and len(set(ids)) == len(ids) else None


def _merge_lists(base, theirs, mine, key):
    ids_b, ids_t, ids_m = (_ordered_ids(x, key) for x in (base, theirs, mine))
    if ids_b is None or ids_t is None or ids_m is None or not all(isinstance(r, dict) for r in base + theirs + mine):
        return mine
    b, t, m = ({r[key]: r for r in rows} for rows in (base, theirs, mine))
    kept = {}
    for i in ids_m + [i for i in ids_t if i not in m]:
        if i in m and i in t:
            kept[i] = merge(b.get(i, _MISSING), t[i], m[i])
        elif i in m:                                   # not in theirs: they removed it, or we added it
            if i in b and m[i] == b[i]:
                continue                               # they removed it and we left it alone
            kept[i] = m[i]
        else:                                          # only in theirs: they added it, or we removed it
            if i in b:
                continue                               # we removed it
            kept[i] = t[i]
    mine_moved = [i for i in ids_m if i in b] != [i for i in ids_b if i in m]
    first, second = (ids_m, ids_t) if mine_moved else (ids_t, ids_m)
    order = [i for i in first if i in kept]
    for source in (second,):
        for pos, i in enumerate(source):
            if i in kept and i not in order:
                before = next((x for x in reversed(source[:pos]) if x in order), None)
                order.insert(order.index(before) + 1 if before is not None else 0, i)
    order += [i for i in kept if i not in order]
    return [kept[i] for i in order]


def merge(base, theirs, mine, key=None):
    """Three way merge of two JSON values that both started from `base`. `theirs` is what is on the server now, `mine` what the
    person is saving. A change only one side made is kept; where both changed the same thing, `mine` wins."""
    if mine == base:
        return theirs
    if theirs == base or theirs == mine:
        return mine
    if isinstance(mine, dict) and isinstance(theirs, dict) and isinstance(base, (dict, _Missing)):
        base = base if isinstance(base, dict) else {}
        out = {}
        for k in list(mine) + [k for k in theirs if k not in mine]:
            r = merge(base.get(k, _MISSING), theirs.get(k, _MISSING), mine.get(k, _MISSING), k)
            if r is not _MISSING:
                out[k] = r
        return out
    if isinstance(mine, list) and isinstance(theirs, list) and isinstance(base, (list, _Missing)) and key in LIST_KEYS:
        return _merge_lists(base if isinstance(base, list) else [], theirs, mine, LIST_KEYS[key])
    return mine


def _days(doc):
    days = (doc.get("schedule") or {}).get("days") if is_trip(doc) else doc.get("days")
    return [d for d in (days if isinstance(days, list) else []) if isinstance(d, dict)]


def _item_names(doc):
    return [i.get("name", "") for d in _days(doc) for i in (d.get("items") or []) if isinstance(i, dict) and i.get("kind") not in ("travel", "free")]


def summarize(old, new):
    """A short sentence for the activity list: what changed between two versions of a document."""
    if old is None:
        return "started the shared trip"
    before, after = _item_names(old), _item_names(new)
    added = [n for n in after if n not in before]
    removed = [n for n in before if n not in after]
    parts = []

    def some(names):
        names = [n for n in names if n]
        return names[0] if len(names) == 1 else f"{names[0]} and {len(names) - 1} more" if names else ""

    if added:
        parts.append(f"added {some(added)}")
    if removed:
        parts.append(f"removed {some(removed)}")
    if is_trip(new):
        for key, said in (("bookings", "added a booking"), ("expenses", "added an expense"), ("places", "saved a place"), ("people", "added someone")):
            if len(new.get(key) or []) > len(old.get(key) or []):
                parts.append(said)
        if new.get("title") != old.get("title"):
            parts.append("renamed the trip")
        if new.get("dates") != old.get("dates"):
            parts.append("changed the dates")
        if not parts and old != new:
            parts.append("edited the trip")
        return ", ".join(parts)
    if len(new.get("flights", [])) > len(old.get("flights", [])):
        parts.append("added transport")
    if [h["name"] for h in new.get("hotels", [])] != [h["name"] for h in old.get("hotels", [])]:
        parts.append("changed the hotel")
    if new.get("title") != old.get("title"):
        parts.append("renamed the trip")
    if new.get("depart") != old.get("depart"):
        parts.append("changed the dates")
    if not parts and old != new:
        parts.append("edited the plan")
    return ", ".join(parts)


# ---------- shared trips ----------

def _dump(doc):
    text = json.dumps(doc, separators=(",", ":"), ensure_ascii=False)
    if len(text.encode()) > MAX_DOC_BYTES:
        raise Refused("This itinerary is too big to share.", 413)
    return text


# A trip of the app at / is kept as it is (the page owns its shape), without what is only one person's: their own order of
# ideas, a pin, a deletion, and the marker of the sharing itself
TRIP_OWN = ("shared", "rank", "pinned", "deleted")


def is_trip(doc):
    return isinstance(doc, dict) and doc.get("app") == "trip"


def clean_trip(raw, doc_id=None):
    if not isinstance(raw, dict):
        raise ValueError("That is not a trip.")
    trip_id = raw.get("id")
    if not isinstance(trip_id, str) or not re.match(r"^[A-Za-z0-9_-]{1,60}$", trip_id):
        raise ValueError("The trip has no id.")
    if doc_id is not None and trip_id != doc_id:
        raise ValueError("This is not the same trip.")
    if not isinstance(raw.get("title"), str) or not isinstance(raw.get("people"), list):
        raise ValueError("That is not a trip.")
    doc = {k: v for k, v in raw.items() if k not in TRIP_OWN}
    doc["app"] = "trip"
    return doc


def _server_doc(raw, doc_id=None):
    """A document ready to keep on the server: cleaned, and without the marker that only the browser uses."""
    if is_trip(raw):
        return clean_trip(raw, doc_id)
    doc = itinerary.clean_document(raw, doc_id)
    doc.pop("shared", None)
    return doc


def member_row(conn, trip_id, user_id):
    return conn.execute("SELECT role FROM shared_members WHERE trip_id = ? AND user_id = ?", (trip_id, user_id)).fetchone()


def require_member(conn, trip_id, user_id):
    row = member_row(conn, trip_id, user_id)
    if not row:
        raise Refused("You are not part of this trip.", 404)
    return row["role"]


def members(conn, trip_id, you):
    rows = conn.execute(
        "SELECT u.id, u.name, m.role FROM shared_members m JOIN users u ON u.id = m.user_id WHERE m.trip_id = ? "
        "ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, m.joined_at", (trip_id,)).fetchall()
    return [{"id": r["id"], "name": r["name"], "role": r["role"], "you": r["id"] == you} for r in rows]


def log(conn, trip_id, user_id, text):
    if text:
        conn.execute("INSERT INTO shared_activity (id, trip_id, user_id, text, at) VALUES (?, ?, ?, ?, ?)",
                     (_token(9), trip_id, user_id, text[:200], _now()))


def activity(conn, trip_id, limit=15):
    rows = conn.execute(
        "SELECT a.text, a.at, u.name FROM shared_activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.trip_id = ? "
        "ORDER BY a.at DESC, a.id DESC LIMIT ?", (trip_id, limit)).fetchall()
    return [{"who": r["name"] or "Someone", "text": r["text"], "at": r["at"]} for r in rows]


def _remember_version(conn, trip_id, version, text):
    conn.execute("INSERT INTO shared_versions (trip_id, version, doc) VALUES (?, ?, ?)", (trip_id, version, text))
    conn.execute("DELETE FROM shared_versions WHERE trip_id = ? AND version <= ?", (trip_id, version - MAX_VERSIONS))


def create(conn, user, raw_doc):
    """Starts sharing the person's itinerary. Returns the shared trip's info (see `info`)."""
    owned = conn.execute("SELECT COUNT(*) AS n FROM shared_trips WHERE owner_id = ?", (user["id"],)).fetchone()["n"]
    if owned >= MAX_OWNED:
        raise Refused(f"You can share at most {MAX_OWNED} trips. Stop sharing one first.", 403)
    try:
        doc = _server_doc(raw_doc)
    except ValueError as err:
        raise Refused(str(err))
    text = _dump(doc)
    trip_id, now = _token(9), _now()
    conn.execute("INSERT INTO shared_trips (id, owner_id, invite, doc, version, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
                 (trip_id, user["id"], _token(), text, now, now))
    conn.execute("INSERT INTO shared_members (trip_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)", (trip_id, user["id"], now))
    _remember_version(conn, trip_id, 1, text)
    log(conn, trip_id, user["id"], "started the shared trip")
    # documents already attached to this trip now belong to everyone in it
    conn.execute("UPDATE trip_files SET shared_id = ? WHERE owner_id = ? AND trip_key = ? AND shared_id IS NULL",
                 (trip_id, user["id"], doc["id"]))
    conn.commit()
    return info(conn, trip_id, user["id"], with_doc=False)


def info(conn, trip_id, user_id, with_doc=True, since=None):
    row = conn.execute("SELECT * FROM shared_trips WHERE id = ?", (trip_id,)).fetchone()
    if not row:
        raise Refused("This shared trip does not exist any more.", 404)
    role = require_member(conn, trip_id, user_id)
    out = {"id": row["id"], "version": row["version"], "role": role, "invite": row["invite"],
           "members": members(conn, trip_id, user_id), "activity": activity(conn, trip_id)}
    changed = since is None or since != row["version"]
    out["changed"] = changed
    if with_doc and changed:
        out["doc"] = json.loads(row["doc"])
    return out


def save(conn, trip_id, user, raw_doc, base_version):
    """Merges the person's saved document into the shared one. Returns {version, doc, merged} (merged: someone else's changes
    were mixed in, so the page should take `doc`)."""
    role = require_member(conn, trip_id, user["id"])
    if role not in ROLES:
        raise Refused("You can only look at this trip.", 403)
    row = conn.execute("SELECT * FROM shared_trips WHERE id = ?", (trip_id,)).fetchone()
    theirs = json.loads(row["doc"])
    try:
        mine = _server_doc(raw_doc)
    except ValueError as err:
        raise Refused(str(err))
    if mine["id"] != theirs["id"]:
        raise Refused("This is not the same itinerary.")
    merged_in = False
    if base_version == row["version"]:
        result = mine
    else:
        old = conn.execute("SELECT doc FROM shared_versions WHERE trip_id = ? AND version = ?", (trip_id, base_version)).fetchone()
        base = json.loads(old["doc"]) if old else theirs        # a base we no longer have: the person saving wins
        result = merge(base, theirs, mine)
        if is_trip(mine):
            result["updatedAt"] = max(str(theirs.get("updatedAt", "")), str(mine.get("updatedAt", "")))
        else:
            result["rev"] = max(theirs.get("rev", 0), mine.get("rev", 0))
            result["updated"] = max(theirs.get("updated", ""), mine.get("updated", ""))
        try:
            result = _server_doc(result, theirs["id"])
        except ValueError:
            result = mine                                       # a merge that is not a valid itinerary: the person saving wins
        merged_in = result != mine
    if result == theirs:
        return {"version": row["version"], "doc": theirs, "merged": merged_in}
    text = _dump(result)
    version = row["version"] + 1
    # only one save moves the version on from the one it read; the other asks again (the page retries)
    done = conn.execute("UPDATE shared_trips SET doc = ?, version = ?, updated_at = ? WHERE id = ? AND version = ?",
                        (text, version, _now(), trip_id, row["version"]))
    if getattr(done, "rowcount", 1) == 0:
        conn.rollback()
        raise Refused("Someone saved at the same moment. Trying again.", 409)
    _remember_version(conn, trip_id, version, text)
    log(conn, trip_id, user["id"], summarize(theirs, result))
    conn.commit()
    return {"version": version, "doc": result, "merged": merged_in}


def invite_preview(conn, invite):
    """What the join page shows before anyone signs in: the trip's name and who is on it."""
    row = conn.execute("SELECT id, doc, owner_id FROM shared_trips WHERE invite = ?", (invite,)).fetchone()
    if not row:
        raise Refused("This invitation link is no longer valid. Ask for a new one.", 404)
    doc = json.loads(row["doc"])
    owner = conn.execute("SELECT name FROM users WHERE id = ?", (row["owner_id"],)).fetchone()
    count = conn.execute("SELECT COUNT(*) AS n FROM shared_members WHERE trip_id = ?", (row["id"],)).fetchone()["n"]
    if is_trip(doc):
        stops = [s.get("name") for s in ((doc.get("plan") or {}).get("stops") or []) if isinstance(s, dict) and s.get("name")]
        dest = (doc.get("destination") or {}).get("name")
        return {"title": doc.get("title"), "stops": stops or ([dest] if dest else []), "depart": (doc.get("dates") or {}).get("start"),
                "owner": owner["name"] if owner else "Someone", "people": count, "app": "trip"}
    return {"title": doc.get("title"), "stops": [s["name"] for s in doc.get("stops", [])], "depart": doc.get("depart"),
            "owner": owner["name"] if owner else "Someone", "people": count}


def join(conn, user, invite):
    row = conn.execute("SELECT id FROM shared_trips WHERE invite = ?", (invite,)).fetchone()
    if not row:
        raise Refused("This invitation link is no longer valid. Ask for a new one.", 404)
    trip_id = row["id"]
    if not member_row(conn, trip_id, user["id"]):
        count = conn.execute("SELECT COUNT(*) AS n FROM shared_members WHERE trip_id = ?", (trip_id,)).fetchone()["n"]
        if count >= MAX_MEMBERS:
            raise Refused(f"This trip already has {MAX_MEMBERS} people.", 403)
        conn.execute("INSERT INTO shared_members (trip_id, user_id, role, joined_at) VALUES (?, ?, 'editor', ?)", (trip_id, user["id"], _now()))
        log(conn, trip_id, user["id"], "joined the trip")
        conn.commit()
    return info(conn, trip_id, user["id"])


def leave(conn, trip_id, user_id):
    role = require_member(conn, trip_id, user_id)
    if role == "owner":
        raise Refused("The person who started the trip can stop sharing it, but cannot leave it.", 400)
    conn.execute("DELETE FROM shared_members WHERE trip_id = ? AND user_id = ?", (trip_id, user_id))
    log(conn, trip_id, user_id, "left the trip")
    conn.commit()


def remove_member(conn, trip_id, owner_id, user_id):
    if require_member(conn, trip_id, owner_id) != "owner":
        raise Refused("Only the person who started the trip can remove people.", 403)
    if user_id == owner_id:
        raise Refused("You cannot remove yourself.")
    name = conn.execute("SELECT name FROM users WHERE id = ?", (user_id,)).fetchone()
    done = conn.execute("DELETE FROM shared_members WHERE trip_id = ? AND user_id = ?", (trip_id, user_id))
    if getattr(done, "rowcount", 1):
        log(conn, trip_id, owner_id, f"removed {name['name'] if name else 'someone'}")
    conn.commit()


def new_invite(conn, trip_id, user_id):
    if require_member(conn, trip_id, user_id) != "owner":
        raise Refused("Only the person who started the trip can change the link.", 403)
    invite = _token()
    conn.execute("UPDATE shared_trips SET invite = ? WHERE id = ?", (invite, trip_id))
    conn.commit()
    return invite


def stop_sharing(conn, trip_id, user_id):
    """Ends the sharing for everybody. Each person keeps the copy on their own device; the shared copy and its documents go."""
    if require_member(conn, trip_id, user_id) != "owner":
        raise Refused("Only the person who started the trip can stop sharing it.", 403)
    conn.execute("DELETE FROM trip_files WHERE shared_id = ?", (trip_id,))
    conn.execute("DELETE FROM shared_trips WHERE id = ?", (trip_id,))
    conn.commit()


def mine(conn, user_id):
    """The shared trips this person is in (the page checks its own copies against this list)."""
    rows = conn.execute("SELECT t.id, t.version, m.role FROM shared_members m JOIN shared_trips t ON t.id = m.trip_id WHERE m.user_id = ?",
                        (user_id,)).fetchall()
    return [{"id": r["id"], "version": r["version"], "role": r["role"]} for r in rows]


# ---------- travel documents ----------

def sniff(data, name):
    """The type of a file from its first bytes: one of the accepted types, or None."""
    head = data[:16]
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if head[:4] == b"GIF8":
        return "image/gif"
    if data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"hevc"):
        return "image/heic"
    if head.startswith(b"%PDF"):
        return "application/pdf"
    if head.startswith(b"PK\x03\x04") and name.lower().endswith(".pkpass"):
        return "application/vnd.apple.pkpass"
    try:
        text = data[:4000].decode("utf-8")
    except UnicodeDecodeError:
        return None
    if "\x00" in text:
        return None
    if text.lstrip().startswith("BEGIN:VCALENDAR"):
        return "text/calendar"
    return "text/plain" if len(data) <= 200_000 else None


def clean_name(value):
    name = itinerary.plain(str(value or "").replace("\\", "/").split("/")[-1], 80)
    return name or "document"


def resolve(conn, ref, user_id):
    """('shared', trip id) when the person is in that shared trip, or ('own', trip key) for their own unshared trip."""
    found = REF_RE.match(ref or "")
    if not found:
        raise Refused("Unknown trip.", 404)
    kind, key = found.groups()
    if kind == "s":
        require_member(conn, key, user_id)
        return "shared", key
    return "own", key


def _scope_sql(scope, key, user_id):
    if scope == "shared":
        return "shared_id = ?", (key,)
    return "owner_id = ? AND trip_key = ? AND shared_id IS NULL", (user_id, key)


def _file_json(r, users):
    return {"id": r["id"], "name": r["name"], "mime": r["mime"], "size": r["size"], "label": r["label"], "code": r["code"],
            "note": r["note"], "day": r["day_id"], "by": users.get(r["uploaded_by"], "Someone"), "at": r["created_at"],
            "image": r["mime"].startswith("image/") and r["mime"] != "image/heic"}


def list_files(conn, ref, user_id):
    scope, key = resolve(conn, ref, user_id)
    where, params = _scope_sql(scope, key, user_id)
    rows = conn.execute(
        "SELECT id, name, mime, size, label, code, note, day_id, uploaded_by, created_at FROM trip_files WHERE " + where + " ORDER BY created_at, id", params).fetchall()
    ids = sorted({r["uploaded_by"] for r in rows if r["uploaded_by"]})
    users = {}
    if ids:
        users = {u["id"]: u["name"] for u in conn.execute(
            "SELECT id, name FROM users WHERE id IN (" + ",".join("?" * len(ids)) + ")", tuple(ids)).fetchall()}
    return [_file_json(r, users) for r in rows]


def add_file(conn, ref, user, name, data, label="other", code="", note="", day=""):
    scope, key = resolve(conn, ref, user["id"])
    if not data:
        raise Refused("That file is empty.")
    if len(data) > MAX_FILE_BYTES:
        raise Refused(f"Files can be at most {MAX_FILE_BYTES // (1024 * 1024)} MB.", 413)
    mime = sniff(data, name)
    if not mime:
        raise Refused("Add a photo, a PDF, a text file, a calendar file or an Apple Wallet pass.", 415)
    where, params = _scope_sql(scope, key, user["id"])
    used = conn.execute("SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS s FROM trip_files WHERE " + where, params).fetchone()
    if used["n"] >= MAX_FILES_PER_TRIP:
        raise Refused(f"A trip can have at most {MAX_FILES_PER_TRIP} documents.", 403)
    if used["s"] + len(data) > MAX_TRIP_BYTES:
        raise Refused("This trip's documents are using all their space. Remove one first.", 403)
    mine_bytes = conn.execute("SELECT COALESCE(SUM(size), 0) AS s FROM trip_files WHERE uploaded_by = ?", (user["id"],)).fetchone()["s"]
    if mine_bytes + len(data) > MAX_USER_BYTES:
        raise Refused("You have used all the space for documents. Remove some first.", 403)
    file_id = _token(12)
    owner = user["id"]
    if scope == "shared":
        owner = conn.execute("SELECT owner_id FROM shared_trips WHERE id = ?", (key,)).fetchone()["owner_id"]
    conn.execute(
        "INSERT INTO trip_files (id, owner_id, trip_key, shared_id, name, mime, size, label, code, note, day_id, uploaded_by, created_at, data) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (file_id, owner, key if scope == "own" else "", key if scope == "shared" else None, clean_name(name), mime, len(data),
         label if label in LABELS else "other", itinerary.plain(code, 60), itinerary.plain(note, 160),
         day if isinstance(day, str) and itinerary.ITEM_ID_RE.match(day) else "", user["id"], _now(), data))
    if scope == "shared":
        log(conn, key, user["id"], f"added {'a ' + label if label in LABELS and label != 'other' else 'a'} document")
    conn.commit()
    return next(f for f in list_files(conn, ref, user["id"]) if f["id"] == file_id)


def _file_access(conn, file_id, user_id):
    row = conn.execute("SELECT id, owner_id, shared_id FROM trip_files WHERE id = ?", (file_id,)).fetchone()
    if not row:
        raise Refused("That document does not exist.", 404)
    if row["shared_id"]:
        require_member(conn, row["shared_id"], user_id)
    elif row["owner_id"] != user_id:
        raise Refused("That document does not exist.", 404)
    return row


def read_file(conn, file_id, user_id):
    _file_access(conn, file_id, user_id)
    row = conn.execute("SELECT name, mime, data FROM trip_files WHERE id = ?", (file_id,)).fetchone()
    return row["name"], row["mime"], bytes(row["data"])


def update_file(conn, file_id, user_id, fields):
    row = _file_access(conn, file_id, user_id)
    sets, params = [], []
    if fields.get("label") in LABELS:
        sets.append("label = ?"); params.append(fields["label"])
    for key, column, limit in (("code", "code", 60), ("note", "note", 160), ("name", "name", 80)):
        if isinstance(fields.get(key), str):
            value = itinerary.plain(fields[key], limit) or ("document" if key == "name" else "")
            sets.append(f"{column} = ?"); params.append(value)
    if isinstance(fields.get("day"), str):
        day = fields["day"] if itinerary.ITEM_ID_RE.match(fields["day"]) else ""
        sets.append("day_id = ?"); params.append(day)
    if sets:
        conn.execute("UPDATE trip_files SET " + ", ".join(sets) + " WHERE id = ?", (*params, file_id))
        conn.commit()
    return row


def delete_file(conn, file_id, user_id):
    _file_access(conn, file_id, user_id)
    conn.execute("DELETE FROM trip_files WHERE id = ?", (file_id,))
    conn.commit()
