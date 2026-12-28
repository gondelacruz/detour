"""More about one place Explore found (Pablo Gallego in A Coruña, the Prado in Madrid): for the part of its card under the
picture. What reviewers say, what to order (or not to miss), the menu's highlights, tips, opening hours and a few reviews.

Google Maps' own listing (through SerpApi, from the places budget in places.py, kept 21 days) gives the facts: opening hours,
phone, website, a link to the menu and a handful of reviews. The model then reads those reviews and writes the summary and the
lists; with no listing it writes from what it knows of the place, and the page says so. A place the model does not know gets
no made-up dishes. Answers are kept 14 days.
"""
import json
import re
from collections import OrderedDict
from datetime import datetime, timedelta, timezone

from . import ai_content, live
from . import places as finder

KEEP_DAYS = 14
FOOD = {"restaurant", "cafe", "bar"}

SYSTEM = """You write the details page of one place in a travel app, under its photo. Reply with ONE JSON object and nothing else:
{"summary": "...", "loved": ["..."], "watch": ["..."], "picks": [{"name": "...", "why": "..."}], "menu": [{"name": "...", "price": "...", "note": "..."}], "tips": ["..."], "best_time": "...", "known": true}
- "summary": two or three plain sentences on what it is like and what people think of it. When reviews are given, it sums them up ("Reviewers love..., a few find..."); never quote a review word for word.
- "loved": up to four short things people praise (four to eight words each). "watch": up to three things people complain about or should know (slow service at lunch, cash only, long queue). Empty when nothing stands out.
- "picks": for somewhere to eat or drink, three to five dishes or drinks to order, each with one concrete line on why; for anything else, three to five things not to miss inside it or right by it.
- "menu": for somewhere to eat or drink, five to eight things that are on its menu, with a typical price in the local currency ("€14", "€8–12") or "" when you are not sure, and a short note (what is in it, a size, "for two"). Empty for anything else.
- "tips": up to four practical tips (book ahead on weekends, ask for the terrace, closed on Mondays, best seats, how to get in).
- "best_time": when to go, in a few words ("weekday lunch, before 1:30", "late afternoon for the light").
- "known": false when you do not know this particular place and have no reviews to go on; then write a short honest summary from its kind and area only, and leave picks, menu and tips empty. Never make up a dish, a price or a fact you are not sure of.
Write in English, warm and specific, no hype words (amazing, must-visit, hidden gem)."""

_kept = OrderedDict()


class NoDetail(Exception):
    """The model could not be asked, or did not answer."""


def _plain(v, n):
    return re.sub(r"\s+", " ", v if isinstance(v, str) else "").strip()[:n]


def _strings(v, n, size):
    out = []
    for x in v if isinstance(v, list) else []:
        x = _plain(x, size)
        if x and x not in out:
            out.append(x)
    return out[:n]


def clean(data, food):
    """What the model wrote, checked and cut to size."""
    if not isinstance(data, dict):
        data = {}
    known = data.get("known") is not False
    picks = [{"name": _plain(p.get("name"), 60), "why": _plain(p.get("why"), 160)} for p in data.get("picks") or [] if isinstance(p, dict) and _plain(p.get("name"), 60)][:5]
    menu = [{"name": _plain(m.get("name"), 60), "price": _plain(m.get("price"), 20), "note": _plain(m.get("note"), 100)}
            for m in data.get("menu") or [] if isinstance(m, dict) and _plain(m.get("name"), 60)][:8] if food else []
    return {"summary": _plain(data.get("summary"), 600), "loved": _strings(data.get("loved"), 4, 70), "watch": _strings(data.get("watch"), 3, 90),
            "picks": picks if known else [], "menu": menu if known else [], "tips": _strings(data.get("tips"), 4, 140) if known else [],
            "best_time": _plain(data.get("best_time"), 60), "known": known}


def _key(name, city):
    return "spotinfo|" + re.sub(r"\s+", " ", f"{name}|{city}".lower()).strip()[:200]


def kept(conn, name, city, now=None):
    now = now or datetime.now(timezone.utc)
    key = _key(name, city)
    if key in _kept and now - _kept[key][0] < timedelta(days=KEEP_DAYS):
        return _kept[key][1]
    row = conn.execute("SELECT payload, fetched_at FROM place_cache WHERE key = ?", (key,)).fetchone()
    if row:
        try:
            if now - datetime.fromisoformat(row["fetched_at"]) < timedelta(days=KEEP_DAYS):
                return json.loads(row["payload"])
        except ValueError:
            pass
    return None


def detail(conn, spot, allow=None, call=None, now=None):
    """`spot`: {name, city, country, kind, area, place_id?, lat?, lon?}. Returns {name, google: listing or None, summary, loved, watch,
    picks, menu, tips, best_time, known, from_reviews}. NoDetail when the model cannot be asked and Google had nothing either."""
    now = now or datetime.now(timezone.utc)
    name, city = _plain(spot.get("name"), 80), _plain(spot.get("city"), 80)
    remembered = kept(conn, name, city, now)
    if remembered is not None:
        return remembered
    kind = _plain(spot.get("kind"), 20).lower()
    food = kind in FOOD
    centre = (spot["lat"], spot["lon"]) if isinstance(spot.get("lat"), (int, float)) and isinstance(spot.get("lon"), (int, float)) else None
    google = None
    if food or spot.get("place_id"):
        try:
            listing = finder.place(conn, name, city, centre, spot.get("place_id") or "", allow=allow)
            google = listing if listing.get("found") else None
        except (live.LiveError, finder.Refused):
            google = None
    reviews = (google or {}).get("review_list") or []
    facts = {k: v for k, v in (google or {}).items() if k in ("category", "price", "rating", "reviews", "tags", "said") and v}
    asked = (f"The place: {name}, {spot.get('area') or ''} {city}, {spot.get('country') or ''}. Kind: {kind or 'place'}.\n"
             + (f"From its Google Maps listing: {json.dumps(facts, ensure_ascii=False)}\n" if facts else "")
             + ("Reviews:\n" + "\n".join(f"- ({r['rating'] or '?'}★) {r['text']}" for r in reviews) if reviews else "No reviews to go on."))
    kwargs = {"timeout": 40, "system": SYSTEM, "max_tokens": 3000, "model_name": ai_content.chat_model()}
    if call is None:
        kwargs["effort"] = "low"
    try:
        written = clean(ai_content.extract_json((call or ai_content.anthropic_call)([{"role": "user", "content": asked[:6000]}], **kwargs)), food)
    except (ai_content.AiError, ValueError, TypeError, AttributeError, json.JSONDecodeError) as err:
        if not google:
            raise NoDetail("The AI is not set up on this server yet." if isinstance(err, ai_content.NotConfigured) else "Couldn’t look this up just now.")
        written = None
    out = {"name": name, "google": {k: v for k, v in google.items() if k not in ("found", "cached", "fetched_at")} if google else None,
           **(written or {"summary": "", "loved": [], "watch": [], "picks": [], "menu": [], "tips": [], "best_time": "", "known": True}),
           "from_reviews": bool(reviews) and written is not None, "written": written is not None}
    if written is not None:          # an answer without the model's part is asked again next time
        _kept[_key(name, city)] = (now, out)
        while len(_kept) > 500:
            _kept.popitem(last=False)
        finder._keep(conn, _key(name, city), out, now)
    return out
