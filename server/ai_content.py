"""City guides written by an AI model, for the places in a trip deck.

A guide is {items, stay, tip}: the named places to see (with the area, what kind of place, how many hours, a one line note),
the areas to look at for a bed, and one tip. The model writes it once per place; Detour keeps it (table city_content) and
reuses it for every trip until it is old, so a place costs one request every few months, not one per deck.

What the model is allowed to write, and what it is not: places, areas, notes and a tip, in words. Never prices, opening
times, visa rules or hotel names: every number in a deck still comes from costs.py and the visa table. Everything the
model writes is checked before it is kept (validate), and a deck says which places were written by a model and that no
person checked them.

Settings (environment variables):
  ANTHROPIC_API_KEY          a key. Without a key or the federation settings below nothing is generated and decks use the
                             guides in content/things.json. When both are set the key is used.
  ANTHROPIC_FEDERATION_RULE_ID, ANTHROPIC_ORGANIZATION_ID, ANTHROPIC_SERVICE_ACCOUNT_ID, ANTHROPIC_WORKSPACE_ID
                             sign in without a key (workload identity federation, for example Render's managed OIDC): the
                             server swaps the identity token the host provides (ANTHROPIC_IDENTITY_TOKEN_FILE, which Render
                             sets itself) for a short-lived access token. The workspace id is optional when the rule covers
                             one workspace.
  DETOUR_AI_MODEL            the model (default claude-haiku-5-5).
  DETOUR_AI_CHAT_MODEL       the model for the helper in Plan my trip (default: the same).
  DETOUR_AI_EFFORT           how hard the model thinks about a guide: low, medium, high (default: the model's own, medium).
                             Set it to "none" to leave the setting out of the request (for a model that does not know it).
  DETOUR_AI_DAILY_LIMIT      requests Detour may make in one day for city guides (default 200), counted in table ai_usage.
  DETOUR_AI_CONTENT_DAYS     how long a guide is reused before it is written again (default 90).
  DETOUR_AI_WAIT_SECONDS     how long a deck waits for new guides before it uses what it has (default 50).

Warm the guides ahead of time:   python -m server.ai_content --places "Barcelona,Paris"   (--refresh writes them again)
"""
import json
import logging
import os
import re
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import date, datetime, timedelta, timezone

from . import airports, deck_kinds

log = logging.getLogger("detour.ai")
ENDPOINT = "https://api.anthropic.com/v1/messages"
API_VERSION = "2023-06-01"
DEFAULT_MODEL = "claude-haiku-5-5"
# The model may think before it answers, and what it thinks counts toward this limit: leave room so the JSON is not cut off.
MAX_TOKENS = 8000
WORKERS = 4

MIN_ITEMS, MAX_ITEMS = 4, 12
MIN_PICTURED = 2          # places that can have a photo (sight, museum, view, walk)
MAX_STAY = 3
CLEAN = re.compile(r"[<>]|https?:|www\.|@|\.com\b")   # a guide has words, not links, markup or addresses


class AiError(Exception):
    """A reason a guide could not be written. `code` says which kind."""
    code = "upstream"

    def __init__(self, message):
        super().__init__(message)
        self.message = message


class NotConfigured(AiError):
    code = "not_configured"


class Refused(AiError):
    code = "refused"


def configured():
    return bool(os.environ.get("ANTHROPIC_API_KEY")) or _federation() is not None


def setup_problem():
    """Why the AI service is off, in a sentence that names settings but never shows a value. "" when it is on.
    Shown by /api/health so a person setting it up can see what is missing."""
    if configured():
        return ""
    env = os.environ
    names = ("ANTHROPIC_FEDERATION_RULE_ID", "ANTHROPIC_ORGANIZATION_ID", "ANTHROPIC_SERVICE_ACCOUNT_ID")
    missing = [n for n in names if not env.get(n, "").strip()]
    if len(missing) == len(names):
        return "No ANTHROPIC_API_KEY, and the federation settings are not set."
    if missing:
        return "The federation settings are incomplete: " + ", ".join(missing) + " is not set."
    path = env.get("ANTHROPIC_IDENTITY_TOKEN_FILE", "").strip()
    if not path and not env.get("ANTHROPIC_IDENTITY_TOKEN", "").strip():
        return ("The federation settings are set, but the host has not provided an identity token "
                "(ANTHROPIC_IDENTITY_TOKEN_FILE is not set). On Render this needs a Pro workspace or higher.")
    return "ANTHROPIC_IDENTITY_TOKEN_FILE is set, but the file is not there."


def model():
    return os.environ.get("DETOUR_AI_MODEL") or DEFAULT_MODEL


def chat_model():
    return os.environ.get("DETOUR_AI_CHAT_MODEL") or model()


def _number(name, default):
    try:
        return max(0, float(os.environ.get(name, default)))
    except ValueError:
        return float(default)


# ---------------------------------------------------------------- the request

SYSTEM = """You write the city guides inside Detour, a trip planner for students and other budget travellers.
Reply with one JSON object and nothing else: no introduction, no code fence.

{"items": [{"name": "...", "area": "...", "kind": "...", "hours": 2, "note": "..."}],
 "stay": [{"area": "...", "why": "..."}],
 "tip": "..."}

Rules:
- Only real, well known, long established places that a visitor can find on a map. If you are not sure a place exists, or is
  still open, leave it out. Fewer places is better than an invented one.
- "kind" is one of: walk, sight, view, market, museum, food, trip.
  A "food" item is a market, a food street or a district known for eating, not a single restaurant.
  A "trip" is a place you leave town for: it takes 4 hours or more with the travel. At most 2 trips.
- "hours" is how long a visit usually takes, a whole number from 1 to 12.
- "area" is the neighbourhood or district the place is in, short, spelled the same way every time. For a trip, the town it is in.
- "note" is one practical sentence under 140 characters about what to do or know there. No prices, ticket costs, opening
  times, phone numbers or web addresses.
- "stay" is 1 to 3 areas that suit a budget traveller, each with a short reason. Never a hotel or hostel name.
- "tip" is one sentence of advice for a budget traveller in this place. No prices.
- A city gets 8 to 10 items, with at least 3 sights, museums, views or walks and at least 1 food item. A small town gets 4 to 8:
  its few real sights, and the best places near it as trips.
- Write in English, with the usual English name of a place.
- Nothing about visas, safety warnings or politics."""


def request_text(place):
    """The user message for one place: {name, town, country, airport (or ''), region}."""
    lines = [f"Place: {place['name']}", f"Town or city: {place['town']}", f"Country: {place['country']}"]
    if place.get("airport"):
        lines.append(f"Its airport: {place['airport']}")
        lines.append("Detour knows this place as the town of that airport. Write the guide for the town (and for the best "
                     "places within about two hours of it if the town itself has little to see).")
    return "\n".join(lines)


def _ssl_context():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


# ---------------------------------------------------------------- who the server is

TOKEN_URL = "https://api.anthropic.com/v1/oauth/token"
REFRESH_MARGIN = 120          # seconds: swap the identity token again this long before the access token runs out
_access = {"token": "", "expires": 0.0}
_access_lock = threading.Lock()


def _federation():
    """The settings for signing in without a key, or None unless the three ids are set and there is an identity token
    (a file the host keeps fresh, or the token itself)."""
    env = os.environ
    ids = {name: env.get(name, "").strip() for name in
           ("ANTHROPIC_FEDERATION_RULE_ID", "ANTHROPIC_ORGANIZATION_ID", "ANTHROPIC_SERVICE_ACCOUNT_ID")}
    path = env.get("ANTHROPIC_IDENTITY_TOKEN_FILE", "").strip()
    literal = env.get("ANTHROPIC_IDENTITY_TOKEN", "").strip()
    if not all(ids.values()) or not (literal or (path and os.path.isfile(path))):
        return None
    return {"rule": ids["ANTHROPIC_FEDERATION_RULE_ID"], "organization": ids["ANTHROPIC_ORGANIZATION_ID"],
            "service_account": ids["ANTHROPIC_SERVICE_ACCOUNT_ID"],
            "workspace": env.get("ANTHROPIC_WORKSPACE_ID", "").strip(), "path": path, "literal": literal}


def _exchange(settings, timeout=15):
    """Swap the host's identity token for an access token. Returns (token, seconds it lasts). Raises AiError."""
    try:
        if settings["path"] and os.path.isfile(settings["path"]):      # read each time: the host replaces the file
            with open(settings["path"], encoding="utf-8") as handle:
                assertion = handle.read().strip()
        else:
            assertion = settings["literal"]
    except OSError:
        raise AiError("The identity token could not be read.")
    if not assertion:
        raise AiError("The identity token is empty.")
    fields = {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": assertion,
              "federation_rule_id": settings["rule"], "organization_id": settings["organization"],
              "service_account_id": settings["service_account"]}
    if settings["workspace"]:
        fields["workspace_id"] = settings["workspace"]
    request = urllib.request.Request(TOKEN_URL, data=json.dumps(fields).encode(), method="POST", headers={
        "content-type": "application/json", "user-agent": "Detour/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=timeout, context=_ssl_context()) as response:
            data = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        log.warning("The AI service did not accept this server's identity (%s). Check the federation rule and its "
                    "authentication history in the Claude Console.", err.code)
        raise (Refused if err.code in (400, 401, 403) else AiError)(
            f"The AI service did not accept this server's identity ({err.code}).")
    except (urllib.error.URLError, OSError, ValueError):
        raise AiError("Could not reach the AI service.")
    token = data.get("access_token") if isinstance(data, dict) else None
    if not isinstance(token, str) or not token:
        raise AiError("The AI service sent no access token.")
    try:
        lasts = float(data.get("expires_in"))
    except (TypeError, ValueError):
        lasts = 300.0
    return token, lasts


def _forget_access_token():
    with _access_lock:
        _access["token"], _access["expires"] = "", 0.0


def _auth(timeout=15):
    """(headers that sign a request, the secret to keep out of any message). A key wins over federation."""
    key = os.environ.get("ANTHROPIC_API_KEY", "")
    if key:
        return {"x-api-key": key}, key
    settings = _federation()
    if settings is None:
        raise NotConfigured("AI is not set up on this server.")
    with _access_lock:        # one swap at a time: the guide workers do not each ask
        if not _access["token"] or time.time() >= _access["expires"] - REFRESH_MARGIN:
            token, lasts = _exchange(settings, timeout)
            _access["token"], _access["expires"] = token, time.time() + lasts
        token = _access["token"]
    return {"authorization": f"Bearer {token}"}, token


def _send(request_body, timeout, effort=None):
    """Sends one request body to the Messages API and returns the parsed answer, or raises AiError (Refused for a refusal or a request
    the service rejects). The key or token never appears in an error. `effort` (low, medium, high) sets how much the model thinks;
    None leaves it to DETOUR_AI_EFFORT, then to the model."""
    auth_headers, secret = _auth()
    setting = os.environ.get("DETOUR_AI_EFFORT", "").strip().lower()
    effort = (effort or setting).lower()
    if effort and setting != "none":          # DETOUR_AI_EFFORT=none keeps the setting out of every request
        request_body["output_config"] = {"effort": effort}
    body = json.dumps(request_body).encode()
    request = urllib.request.Request(ENDPOINT, data=body, method="POST", headers={
        **auth_headers, "anthropic-version": API_VERSION, "content-type": "application/json", "user-agent": "Detour/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=timeout, context=_ssl_context()) as response:
            data = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        text = err.read().decode("utf-8", "replace")
        try:
            detail = json.loads(text).get("error", {}).get("message") or text
        except ValueError:
            detail = text
        message = f"The AI service answered {err.code}: {str(detail)[:160]}".replace(secret, "***")
        if err.code == 401 and "authorization" in auth_headers:
            _forget_access_token()                # the next request signs in again
        raise (Refused if err.code in (400, 401, 403) else AiError)(message)
    except (urllib.error.URLError, OSError, ValueError):
        raise AiError("Could not reach the AI service.")
    if data.get("stop_reason") == "refusal":
        raise Refused("The AI service declined this request.")
    if data.get("stop_reason") == "max_tokens":
        raise AiError("The AI service's answer was cut off.")
    return data


def anthropic_call(messages, timeout=60, system=None, max_tokens=None, model_name=None, effort=None):
    """One request to the Messages API. Returns the text of the answer, or raises AiError."""
    data = _send({"model": model_name or model(), "max_tokens": max_tokens or MAX_TOKENS,
                  "system": system or SYSTEM, "messages": messages}, timeout, effort)
    # the answer may start with thinking blocks: only the text blocks are the answer
    parts = [b.get("text", "") for b in data.get("content") or [] if isinstance(b, dict) and b.get("type") == "text"]
    if not parts:
        raise AiError("The AI service sent no text.")
    return "".join(parts)


def anthropic_turn(messages, tools, system, timeout=60, max_tokens=None, model_name=None, effort=None, container=None):
    """One request with tools. Returns the whole answer ({content: [thinking, text and tool_use blocks], stop_reason, ...}): a caller that
    runs the tools must send `content` back unchanged (thinking blocks included) next to its tool results. Tool choice is left to the model."""
    body = {"model": model_name or model(), "max_tokens": max_tokens or MAX_TOKENS, "system": system, "messages": messages, "tools": tools}
    if container:
        body["container"] = container          # the web search's code container, kept for the rest of the message
    return _send(body, timeout, effort)


# ---------------------------------------------------------------- reading an answer

def extract_json(text):
    """The JSON object in a model's answer, which may have a fence or a sentence around it."""
    text = (text or "").strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("The answer has no JSON object.")
    try:
        data = json.loads(text[start:end + 1])
    except ValueError:
        raise ValueError("The answer is not valid JSON.")
    if not isinstance(data, dict):
        raise ValueError("The answer is not a JSON object.")
    return data


def _text(value, what, limit, required=True):
    if not isinstance(value, str):
        if required:
            raise ValueError(f"{what} must be text.")
        return ""
    value = re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f]", " ", value)).strip()
    if required and not value:
        raise ValueError(f"{what} is empty.")
    if len(value) > limit:
        raise ValueError(f"{what} is longer than {limit} characters.")
    if CLEAN.search(value):
        raise ValueError(f"{what} has markup, a link or an address in it.")
    return value


def validate(data):
    """The guide made from a model's answer: {items, stay, tip}, cleaned. Raises ValueError saying what is wrong."""
    raw_items = data.get("items")
    if not isinstance(raw_items, list):
        raise ValueError("items must be a list.")
    items, seen = [], set()
    for k, raw in enumerate(raw_items[:MAX_ITEMS], 1):
        if not isinstance(raw, dict):
            raise ValueError(f"item {k} must be an object.")
        name = _text(raw.get("name"), f"item {k} name", 80)
        if name.lower() in seen:
            raise ValueError(f"{name} is listed twice.")
        seen.add(name.lower())
        kind = raw.get("kind")
        if kind not in deck_kinds.KINDS:
            raise ValueError(f"item {k} kind must be one of {', '.join(deck_kinds.KINDS)}.")
        hours = raw.get("hours")
        if isinstance(hours, bool) or not isinstance(hours, (int, float)) or not 1 <= hours <= 12:
            raise ValueError(f"item {k} hours must be a number from 1 to 12.")
        hours = int(round(hours))
        if kind == "trip" and hours < 4:
            kind = "sight"        # a trip is a day out; something shorter is a sight
        items.append({"name": name, "area": _text(raw.get("area"), f"item {k} area", 60), "kind": kind, "hours": hours,
                      "note": _text(raw.get("note"), f"item {k} note", 220)})
    if len(items) < MIN_ITEMS:
        raise ValueError(f"there must be at least {MIN_ITEMS} items.")
    if sum(1 for i in items if i["kind"] in deck_kinds.PHOTO_KINDS) < MIN_PICTURED:
        raise ValueError(f"at least {MIN_PICTURED} items must be a sight, museum, view or walk.")
    if sum(1 for i in items if i["kind"] == "trip") > 2:
        raise ValueError("at most 2 items can be trips.")

    stay = []
    for k, raw in enumerate((data.get("stay") if isinstance(data.get("stay"), list) else [])[:MAX_STAY], 1):
        if isinstance(raw, dict):
            stay.append({"area": _text(raw.get("area"), f"stay {k} area", 60), "why": _text(raw.get("why"), f"stay {k} why", 220)})
    return {"items": items, "stay": stay, "tip": _text(data.get("tip"), "tip", 260, required=False)}


def write_guide(place, call=None):
    """Asks the model for one place's guide and checks it. One more try, with the reason, when the first answer is not valid.
    Returns (guide, requests made). Raises AiError, or ValueError when both answers were rejected."""
    call = call or anthropic_call
    messages = [{"role": "user", "content": request_text(place)}]
    made, reason = 0, ""
    for attempt in range(2):
        text = call(messages)
        made += 1
        try:
            return validate(extract_json(text)), made
        except ValueError as err:
            reason = str(err)
            messages = messages + [{"role": "assistant", "content": text[:6000]},
                                   {"role": "user", "content": f"That answer was rejected: {reason} Reply again with the corrected JSON only."}]
    raise ValueError(reason)


# ---------------------------------------------------------------- keeping them

def _now():
    return datetime.now(timezone.utc).replace(microsecond=0)


def _day_key(kind=""):
    """The row of ai_usage for today: the date for guides, "chat 2026-11-25" for the helper (each has its own limit)."""
    return f"{kind} {_now().date().isoformat()}" if kind else _now().date().isoformat()


def _used_today(conn, kind=""):
    row = conn.execute("SELECT calls FROM ai_usage WHERE day = ?", (_day_key(kind),)).fetchone()
    return row["calls"] if row else 0


def _count(conn, n, kind=""):
    conn.execute("INSERT INTO ai_usage (day, calls) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET calls = ai_usage.calls + ?",
                 (_day_key(kind), n, n))


def _stored(conn, names):
    out = {}
    if not names:
        return out
    marks = ",".join("?" for _ in names)
    for r in conn.execute(f"SELECT name, content, model, generated_at FROM city_content WHERE name IN ({marks})", list(names)):
        try:
            guide = validate(json.loads(r["content"]))
        except ValueError:
            continue
        out[r["name"]] = {**guide, "model": r["model"], "generated_at": r["generated_at"]}
    return out


def _fresh(entry):
    days = _number("DETOUR_AI_CONTENT_DAYS", 90)
    try:
        return _now() - datetime.fromisoformat(entry["generated_at"]) < timedelta(days=days)
    except ValueError:
        return False


def _save(conn, name, guide, used_model, when):
    conn.execute("INSERT INTO city_content (name, content, model, generated_at) VALUES (?, ?, ?, ?) "
                 "ON CONFLICT (name) DO UPDATE SET content = excluded.content, model = excluded.model, "
                 "generated_at = excluded.generated_at", (name, json.dumps(guide, ensure_ascii=False), used_model, when))


def place_facts(conn, row):
    """What the model is told about a place row."""
    country = conn.execute("SELECT name FROM countries WHERE code = ?", (row["country_code"],)).fetchone()
    airport = ""
    if row["airport_type"] is not None:
        a = conn.execute("SELECT name FROM airports WHERE place_id = ? ORDER BY iata LIMIT 1", (row["id"],)).fetchone()
        airport = a["name"] if a else ""
    return {"name": row["name"], "town": airports.town(row["name"]), "country": country["name"] if country else row["country_code"], "airport": airport}


def guides_for(conn, stops, call=None, refresh=False, wait_seconds=None):
    """The guide for each stop: {place name: {items, stay, tip, source, model, generated_at}}.

    stops: [{"name"}] with names as the places table has them. A guide is, in order: kept and not old; newly written by the
    model (when a key is set, the daily limit allows and the answer arrives in time); kept but old; the hand written one in
    content/things.json (source "curated"). A place with none of these is left out. `call` replaces the real request in tests."""
    names = list(dict.fromkeys(s["name"] for s in stops))
    have = {} if refresh else _stored(conn, names)
    stale = _stored(conn, names) if refresh else have
    out = {n: {**g, "source": "ai"} for n, g in have.items() if _fresh(g)}
    todo = [n for n in names if n not in out]

    if todo and (call is not None or configured()):
        room = max(0, int(_number("DETOUR_AI_DAILY_LIMIT", 200)) - _used_today(conn))
        todo = todo[:room // 2] if room < 2 * len(todo) else todo        # a place can need two requests
        facts = []
        for n in todo:
            row = conn.execute("SELECT * FROM places WHERE name = ?", (n,)).fetchone()
            if row:
                facts.append(place_facts(conn, row))
        if facts:
            pool = ThreadPoolExecutor(max_workers=WORKERS)
            jobs = {pool.submit(write_guide, f, call): f["name"] for f in facts}
            seconds = _number("DETOUR_AI_WAIT_SECONDS", 50) if wait_seconds is None else wait_seconds
            done, _ = wait(jobs, timeout=seconds)
            pool.shutdown(wait=False)
            made, when = 0, _now().isoformat()
            for future in done:
                name = jobs[future]
                try:
                    guide, requests = future.result()
                except ValueError:
                    made += 2                      # both answers were rejected
                    log.warning("The guide for %s was rejected twice.", name)
                    continue
                except Exception as err:           # AiError, or anything else: the deck goes on without it
                    made += 1
                    log.warning("No guide for %s: %s", name, str(err)[:200])
                    continue
                made += requests
                _save(conn, name, guide, model(), when)
                out[name] = {**guide, "source": "ai", "model": model(), "generated_at": when}
            made += len(jobs) - len(done)          # asked, no answer yet: paid for all the same
            if made:
                _count(conn, made)
            conn.commit()

    from . import deck
    for n in names:
        if n in out:
            continue
        if n in stale:                              # old, but the model could not be asked: better than nothing
            out[n] = {**stale[n], "source": "ai"}
        elif n in deck.things():
            out[n] = {**deck.things()[n], "source": "curated"}
    return out


def main(argv=None):
    import argparse
    from .db import connect, create_schema
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--places", required=True, help="comma separated place names, as the places table has them")
    parser.add_argument("--refresh", action="store_true", help="write them again even when a recent guide is kept")
    args = parser.parse_args(argv)
    if not configured():
        sys.exit("AI is not set up: set ANTHROPIC_API_KEY, or the federation settings (see the top of this file).")
    conn = connect()
    create_schema(conn)
    names = [n.strip() for n in args.places.split(",") if n.strip()]
    got = guides_for(conn, [{"name": n} for n in names], refresh=args.refresh, wait_seconds=600)
    for n in names:
        entry = got.get(n)
        print(f"{n}: " + (f"{entry['source']}, {len(entry['items'])} places" if entry else "no guide"))


if __name__ == "__main__":
    main()
