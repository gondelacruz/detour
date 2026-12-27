"""Bookings read from what the traveller already has: a confirmation email pasted in, its PDF, or a screenshot of a ticket.

The model reads it and answers with the bookings in it (flights with each flight, trains, buses, stays, cars, tickets), and every
field is checked here before the app sees it: kinds from a fixed list, real dates and times, airport codes, short plain text.
Nothing is booked or changed: the app shows what was found and the traveller picks what to keep."""

import json
import re
from datetime import date

from . import ai_content

KINDS = ("flight", "train", "bus", "boat", "car", "stay", "other")
FILE_TYPES = ("application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif")
MAX_BOOKINGS = 10
MAX_LEGS = 8

SYSTEM = """You read travel confirmations (booking emails, e-tickets, boarding passes, hotel and rental confirmations, screenshots of
them) for a trip planner. Reply with ONE JSON object and nothing else:
{"bookings": [{
  "kind": "flight" | "train" | "bus" | "boat" | "car" | "stay" | "other",
  "title": "short name: the airline and route, the hotel's name, the train operator, the museum ticket...",
  "from": "city it leaves from (flights, trains, buses, boats; the pick-up city for a car)",
  "to": "city it goes to (the hotel's city for a stay)",
  "date": "YYYY-MM-DD: departure, check-in or pick-up",
  "time": "HH:MM local, departure or check-in, if given",
  "until": "YYYY-MM-DD: check-out, drop-off, or the day the return trip leaves",
  "code": "the booking reference / PNR / confirmation number",
  "price": 123.45, "currency": "EUR",
  "who": ["passenger or guest names as written"],
  "address": "the hotel's or pick-up address, if given",
  "legs": [{"dir": "out" | "back", "date": "YYYY-MM-DD", "flightNo": "EK 201", "from": "MAD", "to": "DXB", "dep": "HH:MM", "arr": "HH:MM"}],
  "note": "one short line worth keeping: seat, terminal, baggage, check-in time..."
}]}
- One booking per reservation: a return flight is ONE flight booking whose legs have "out" and "back" flights; connections are
  separate legs in the same direction. A booking for several people is one booking with all their names in "who".
- legs only for flights (and trains with numbers); "from"/"to" in legs are IATA airport codes for flights.
- Copy codes, numbers, names and times exactly as written. Leave out any field you cannot see; never guess a date, a price or a code.
- If there is no booking in it, reply {"bookings": []}."""


class NoRead(Exception):
    pass


def _plain(value, limit):
    return " ".join(str(value or "").split())[:limit]


def _day(value):
    text = _plain(value, 10)
    try:
        return date.fromisoformat(text).isoformat()
    except ValueError:
        return None


def _clock(value):
    m = re.match(r"^(\d{1,2})[:h.](\d{2})", _plain(value, 8))
    if not m or int(m.group(1)) > 23 or int(m.group(2)) > 59:
        return None
    return f"{int(m.group(1)):02d}:{m.group(2)}"


def _airport(value):
    text = _plain(value, 8).upper()
    return text if re.fullmatch(r"[A-Z]{3}", text) else None


def _price(value):
    try:
        n = float(str(value).replace(",", "")) if value not in (None, "") else None
    except ValueError:
        return None
    return round(n, 2) if n is not None and 0 < n < 100000 else None


def clean(data):
    """The bookings in a model's answer, each field checked; anything that does not hold up is left out."""
    out = []
    for b in (data.get("bookings") or [])[:MAX_BOOKINGS] if isinstance(data, dict) else []:
        if not isinstance(b, dict):
            continue
        kind = _plain(b.get("kind"), 10).lower()
        kind = kind if kind in KINDS else "other"
        title = _plain(b.get("title"), 120)
        got = {"kind": kind, "title": title}
        for key, limit in (("from", 80), ("to", 80), ("code", 40), ("address", 160), ("note", 160)):
            if _plain(b.get(key), limit):
                got[key] = _plain(b.get(key), limit)
        for key in ("date", "until"):
            if _day(b.get(key)):
                got[key] = _day(b.get(key))
        if _clock(b.get("time")):
            got["time"] = _clock(b.get("time"))
        if _price(b.get("price")) is not None:
            got["price"] = _price(b.get("price"))
            cur = _plain(b.get("currency"), 3).upper()
            if re.fullmatch(r"[A-Z]{3}", cur):
                got["currency"] = cur
        who = [_plain(n, 60) for n in (b.get("who") or []) if _plain(n, 60)] if isinstance(b.get("who"), list) else []
        if who:
            got["who"] = who[:9]
        legs = []
        for leg in (b.get("legs") or [])[:MAX_LEGS] if isinstance(b.get("legs"), list) else []:
            if not isinstance(leg, dict):
                continue
            one = {"dir": "back" if _plain(leg.get("dir"), 4).lower() == "back" else "out"}
            number = _plain(leg.get("flightNo"), 12).upper()
            if re.fullmatch(r"[A-Z0-9]{2}\s?\d{1,4}[A-Z]?", number):
                one["flightNo"] = number
            for key in ("from", "to"):
                if _airport(leg.get(key)):
                    one[key] = _airport(leg.get(key))
            if _day(leg.get("date")):
                one["date"] = _day(leg.get("date"))
            for key in ("dep", "arr"):
                if _clock(leg.get(key)):
                    one[key] = _clock(leg.get(key))
            if one.get("flightNo") or one.get("from"):
                legs.append(one)
        if legs:
            got["legs"] = legs
            if not got.get("date"):
                got["date"] = next((x["date"] for x in legs if x.get("date")), None) or got.get("date")
            if not got.get("date"):
                got.pop("date", None)
        if not title and not got.get("code") and not legs:
            continue
        if not title:
            got["title"] = {"flight": "Flight", "stay": "Stay", "train": "Train", "bus": "Bus", "boat": "Ferry", "car": "Car hire"}.get(kind, "Booking")
        out.append(got)
    return out


def read(text="", files=(), trip=None, call=None):
    """[bookings] found in `text` and `files` ([{type, data}] with data in base64). NoRead when nothing could be read."""
    text = (text or "").strip()[:30000]
    files = [f for f in (files or []) if isinstance(f, dict) and f.get("type") in FILE_TYPES and f.get("data")][:4]
    if not text and not files:
        raise ValueError("Paste the confirmation or add a file.")
    content = []
    for f in files:
        block = "document" if f["type"] == "application/pdf" else "image"
        content.append({"type": block, "source": {"type": "base64", "media_type": f["type"], "data": f["data"]}})
    trip = trip or {}
    about = []
    if trip.get("destination"):
        about.append(f"The trip goes to {_plain(trip['destination'], 80)}.")
    if trip.get("start"):
        about.append(f"It runs {_plain(trip.get('start'), 10)} to {_plain(trip.get('end'), 10)}.")
    about.append(f"Today is {date.today().isoformat()}; a date without a year is the next one to come.")
    content.append({"type": "text", "text": " ".join(about) + ("\n\nThe confirmation:\n" + text if text else "\n\nRead the bookings in the file(s) above.")})
    kwargs = {"timeout": 90, "system": SYSTEM, "max_tokens": 6000, "model_name": ai_content.chat_model()}
    if call is None:
        kwargs["effort"] = "low"
    try:
        data = ai_content.extract_json((call or ai_content.anthropic_call)([{"role": "user", "content": content}], **kwargs))
    except ai_content.NotConfigured:
        raise NoRead("Reading bookings needs Detour's AI, which is not set up here.")
    except ai_content.Refused:
        raise NoRead("That could not be read. Paste the email's text instead.")
    except (ai_content.AiError, ValueError, TypeError, AttributeError, json.JSONDecodeError):
        raise NoRead("Couldn't read it just now. Try again in a moment.")
    return clean(data)
