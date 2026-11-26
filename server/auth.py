"""Accounts: password hashing, sessions, and the data a signed-in person keeps. No web code in here.

Passwords: scrypt (standard library), a new random salt for each, compared in constant time.
Sessions: a random token in an HttpOnly cookie; only its sha256 is stored, so a copy of the database cannot be used to log in.
"""
import hashlib
import hmac
import json
import re
import secrets
import time
from datetime import datetime, timedelta, timezone

from . import itinerary

SESSION_DAYS = 30
MAX_VALUE_BYTES = 1_500_000        # one saved item, e.g. the account with a profile picture
MAX_KEYS_PER_USER = 20
DATA_KEYS = {"account", "saved", "booked", "tracked", "currency", "itineraries"}   # what the site may keep per person
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")
SCRYPT = {"n": 2 ** 14, "r": 8, "p": 1}
FAILURE_LIMIT, FAILURE_WINDOW = 5, 15 * 60   # failed log-ins per email and address, per 15 minutes

_failures = {}   # (address, email) -> times of recent failures. In memory: a restart clears it, which is fine.


def now():
    return datetime.now(timezone.utc).replace(microsecond=0)


def clean_email(text):
    email = (text or "").strip().lower()
    return email if len(email) <= 254 and EMAIL_RE.match(email) else None


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, **SCRYPT)
    return f"scrypt${SCRYPT['n']}${SCRYPT['r']}${SCRYPT['p']}${salt.hex()}${digest.hex()}"


def check_password(password, stored):
    try:
        _, n, r, p, salt, digest = stored.split("$")
        again = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=int(n), r=int(r), p=int(p))
        return hmac.compare_digest(again, bytes.fromhex(digest))
    except (ValueError, TypeError):
        return False


def _token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def too_many_failures(address, email):
    key = (address, email)
    recent = [t for t in _failures.get(key, []) if time.time() - t < FAILURE_WINDOW]
    _failures[key] = recent
    return len(recent) >= FAILURE_LIMIT


def note_failure(address, email):
    _failures.setdefault((address, email), []).append(time.time())


def clear_failures(address, email):
    _failures.pop((address, email), None)


def create_user(conn, email, name, password):
    """The new user's id, or None when the email already has an account."""
    if conn.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
        return None
    row = conn.execute("INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?) RETURNING id",
                       (email, name, hash_password(password), now().isoformat())).fetchone()
    conn.commit()
    return row["id"]


def find_user(conn, email):
    return conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()


def start_session(conn, user_id):
    """A new session. Returns the token, which goes to the browser and is never stored."""
    token = secrets.token_urlsafe(32)
    stamp = now()
    conn.execute("DELETE FROM sessions WHERE expires_at < ?", (stamp.isoformat(),))
    conn.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
                 (_token_hash(token), user_id, stamp.isoformat(), (stamp + timedelta(days=SESSION_DAYS)).isoformat()))
    conn.commit()
    return token


def user_for_token(conn, token):
    if not token:
        return None
    return conn.execute(
        "SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id "
        "WHERE s.token_hash = ? AND s.expires_at > ?", (_token_hash(token), now().isoformat())).fetchone()


def end_session(conn, token):
    if token:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_token_hash(token),))
        conn.commit()


def set_password(conn, user_id, password, keep_token=None):
    """Changes the password and signs out every other device."""
    conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(password), user_id))
    keep = _token_hash(keep_token) if keep_token else ""
    conn.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?", (user_id, keep))
    conn.commit()


def delete_user(conn, user_id):
    for table in ("sessions", "user_data", "tracked_routes"):
        conn.execute(f"DELETE FROM {table} WHERE user_id = ?", (user_id,))
    conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
    conn.commit()


def all_data(conn, user_id):
    return {r["key"]: {"value": json.loads(r["value"]), "updated_at": r["updated_at"]}
            for r in conn.execute("SELECT key, value, updated_at FROM user_data WHERE user_id = ?", (user_id,))}


def put_data(conn, user_id, key, value):
    """Stores one item. Raises ValueError when the key is not allowed or the item is too big."""
    if key not in DATA_KEYS:
        raise ValueError("Unknown key")
    if key == "itineraries":
        value = itinerary.clean_store(value)     # text a person or a model wrote: cleaned and bounded before it is kept
    text = json.dumps(value, separators=(",", ":"))
    if len(text.encode()) > MAX_VALUE_BYTES:
        raise ValueError("That is too big to save")
    stamp = now().isoformat()
    conn.execute(
        "INSERT INTO user_data (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) "
        "ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        (user_id, key, text, stamp))
    conn.commit()
    return stamp
