"""Trip reminders by email: check in for a flight, check in at the hotel, tickets tomorrow, pack, book ahead.

The app works out each trip's reminders (it knows the bookings, the to do list and the person's time zone) and keeps them under
the "reminders" item of user_data: {"email": bool, "list": [{key, at (UTC), until, title, text, to, trip}]}. This job, run every
hour, emails each one once when its time has come, while it is still of use: one message a run with everything that came due.
Nothing is sent when the person turned it off, or when no mail service is set up.
"""
import html
import json
import re
import sys
from datetime import datetime, timedelta, timezone

from . import mailer

MAX_ITEMS = 150
LATE = timedelta(hours=18)          # a reminder this much past its time is no use any more (the job was down): not sent
KEEP_SENT_DAYS = 120
_KEY = re.compile(r"^[\w:.\-]{1,120}$")
_TO = re.compile(r"^/trip/[\w\-]{1,80}(/[a-z]{1,20})?$")


def _text(v, n):
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def _when(v):
    try:
        t = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def clean(value):
    """What may be kept: bounded text, real times, links into the app only. Raises ValueError when it is not a reminder list."""
    if not isinstance(value, dict) or not isinstance(value.get("list"), list):
        raise ValueError("Not a reminder list")
    out = []
    for r in value["list"][:MAX_ITEMS]:
        if not isinstance(r, dict):
            continue
        key, at = str(r.get("key") or ""), _when(r.get("at"))
        until = str(r.get("until") or "")
        if not _KEY.match(key) or at is None or not re.match(r"^\d{4}-\d{2}-\d{2}$", until):
            continue
        to = str(r.get("to") or "")
        out.append({"key": key, "at": at.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"), "until": until,
                    "title": _text(r.get("title"), 120), "text": _text(r.get("text"), 400), "trip": _text(r.get("trip"), 80),
                    "to": to if _TO.match(to) else ""})
    return {"email": value.get("email") is not False, "list": out}


def due(store, sent, now):
    """The reminders to email now: their time has come, not long ago, and they were not sent yet."""
    if not store.get("email", True):
        return []
    out = []
    for r in store.get("list", []):
        at = _when(r.get("at"))
        if at is None or r.get("key") in sent:
            continue
        if at <= now and now - at <= LATE:
            out.append(r)
    return sorted(out, key=lambda r: r["at"])


def message(name, items, base):
    """(subject, text, html) for one email with the reminders that came due."""
    first = (name or "").strip().split(" ")[0] or "there"
    one = len(items) == 1
    subject = items[0]["title"] if one else f"{len(items)} reminders for your trips"
    link = lambda r: (base.rstrip("/") + r["to"]) if base and r.get("to") else ""
    text = "\n\n".join([f"Hi {first},", *[f"{r['title']} ({r['trip']})\n{r['text']}" + (f"\n{link(r)}" if link(r) else "") for r in items],
                        "You can turn these emails off on the trip's For you tab.\n\nDetour"])
    paras = [f"Hi {html.escape(first)},"]
    for r in items:
        head = html.escape(r["title"])
        if link(r):
            head = f'<a href="{html.escape(link(r), quote=True)}" style="color:#b8532f">{head}</a>'
        paras.append(f"<strong>{head}</strong><br><span style=\"color:#66645d;font-size:13px\">{html.escape(r['trip'])}</span><br>{html.escape(r['text'])}")
    paras.append('<span style="color:#85837b;font-size:12px">You can turn these emails off on the trip\'s For you tab.</span>')
    button = ("Open the trip", link(items[0])) if one and link(items[0]) else ("Open Detour", base) if base else None
    return subject, text, mailer._page("Reminder" if one else "Reminders", paras, button)


def run(conn, now=None, log=print):
    """One pass over everyone's reminders. Returns how many emails went out."""
    now = now or datetime.now(timezone.utc)
    base = mailer.public_url() or ""
    can_mail = mailer.provider() is not None
    rows = conn.execute("SELECT d.user_id, d.value, u.email, u.name FROM user_data d JOIN users u ON u.id = d.user_id WHERE d.key = 'reminders'").fetchall()
    sent_mails = 0
    for row in rows:
        try:
            store = clean(json.loads(row["value"]))
        except (ValueError, TypeError):
            continue
        sent = {r["key"] for r in conn.execute("SELECT key FROM reminders_sent WHERE user_id = ?", (row["user_id"],))}
        items = due(store, sent, now)
        if not items:
            continue
        stamp = now.isoformat()
        for r in items:
            conn.execute("INSERT INTO reminders_sent (user_id, key, sent_at) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO NOTHING",
                         (row["user_id"], r["key"], stamp))
        conn.commit()
        if not can_mail or not row["email"]:
            continue
        try:
            mailer.send(row["email"], *message(row["name"], items, base))
            sent_mails += 1
        except mailer.MailError as err:
            log(f"[reminders] mail to user {row['user_id']} failed: {err}")
    conn.execute("DELETE FROM reminders_sent WHERE sent_at < ?", ((now - timedelta(days=KEEP_SENT_DAYS)).isoformat(),))
    conn.commit()
    return sent_mails


def main():
    from .db import connect, create_schema
    conn = connect()
    create_schema(conn)
    print(f"Trip reminders: {run(conn, log=lambda m: print(m, file=sys.stderr))} emails sent")


if __name__ == "__main__":
    main()
