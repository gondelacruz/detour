"""The Detour server. Serves the existing site and the API.   Run from the repo root:
    uvicorn server.app:app --reload --port 8000
"""
import json
import logging
import os
import re
import threading
from pathlib import Path
import hashlib
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, List, Literal, Optional

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, PlainTextResponse, RedirectResponse
from starlette.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StringConstraints
from typing_extensions import Annotated

from . import usertrips, feedback as feedback_box  # noqa: E402
from . import ai_content, airports, bookingread, tripadvice, costs, dashcards, exploreask, assistant, routecheck, auth, dayfill, climate, deck, deck_pptx, geo, gflights, itinerary as itinerary_doc, itinerary_chat, links, live, mailer, optimizer, places as finder, planner, publicdays, tracking, flightwatch, ground, linkread, tripideas, exploretrips, roam, screenai, fly_into, besttime, explorespots, spotdetail
from .codes import airport_ids, place_code
from .db import connect, create_schema
from .seed import seed
from .visa import STATUS_GROUP, STATUS_LABEL, passport_check

ROOT = Path(__file__).resolve().parent.parent
log = logging.getLogger("detour")

app = FastAPI(title="Detour")
app.add_middleware(GZipMiddleware, minimum_size=1000)     # the fare and destination lists are long and repetitive


def get_conn():
    conn = connect()
    try:
        yield conn
    finally:
        conn.close()


@app.on_event("startup")
def startup():
    """Creates the tables, and fills an empty database. On a host with a temporary disk this runs on every start."""
    conn = connect()
    create_schema(conn)
    if conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"] == 0:
        seed(conn)
    elif conn.kind == "postgres":
        # Updating the airports of a database made by an older version takes a while over the network. The host
        # waits for the port to open (Render gives up after a few minutes), so it is done in the background.
        threading.Thread(target=_ensure_airports, daemon=True).start()
    else:
        airports.ensure(conn)   # a database made before airports existed gets them now
    conn.close()


def _ensure_airports():
    conn = connect()
    try:
        airports.ensure(conn)
    except Exception:
        logging.getLogger("uvicorn.error").exception("Could not bring the airports up to date")
    finally:
        conn.close()


class Traveller(BaseModel):
    name: Optional[str] = None
    passports: List[str] = Field(min_length=1, max_length=4)
    origin: str


class SearchRequest(BaseModel):
    travellers: List[Traveller] = Field(min_length=1, max_length=30)
    nights: int = Field(default=0, ge=0, le=60)
    budget_per_person: Optional[float] = Field(default=None, gt=0)
    max_friction: Literal["free", "electronic", "visa", "banned"] = "visa"
    sort: Literal["cost", "friction"] = "cost"
    limit: Optional[int] = Field(default=None, ge=1, le=100)
    depart: Optional[date] = None
    flex: int = Field(default=3, ge=0, le=14)


# ---------- accounts ----------

COOKIE = "detour_session"


class Credentials(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(min_length=1, max_length=200)


class Registration(Credentials):
    name: str = Field(min_length=1, max_length=60)


class DataItem(BaseModel):
    value: Any = None


class PasswordChange(BaseModel):
    current: str = Field(max_length=200)
    new: str = Field(min_length=1, max_length=200)


class ForgotRequest(BaseModel):
    email: str = Field(max_length=254)


class ResetRequest(BaseModel):
    token: str = Field(min_length=10, max_length=200)
    password: str = Field(min_length=1, max_length=200)


class DeleteAccount(BaseModel):
    password: str = Field(max_length=200)


def _address(request):
    forwarded = request.headers.get("x-forwarded-for")
    return (forwarded.split(",")[0].strip() if forwarded else None) or (request.client.host if request.client else "?")


def _set_cookie(request, response, token):
    secure = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    response.set_cookie(COOKIE, token, max_age=auth.SESSION_DAYS * 86400, httponly=True, samesite="lax",
                        secure=secure, path="/")


def current_user(request: Request, conn=Depends(get_conn)):
    user = auth.user_for_token(conn, request.cookies.get(COOKIE))
    if not user:
        raise HTTPException(401, "Not signed in")
    return user


def _public(user):
    return {"email": user["email"], "name": user["name"]}


@app.post("/api/auth/register", status_code=201)
def register(body: Registration, request: Request, response: Response, conn=Depends(get_conn)):
    email = auth.clean_email(body.email)
    if not email:
        raise HTTPException(400, "Enter a valid email address.")
    if len(body.password) < 8:
        raise HTTPException(400, "Use at least 8 characters for the password.")
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Add your name.")
    user_id = auth.create_user(conn, email, name, body.password)
    if user_id is None:
        raise HTTPException(409, "There is already an account with that email. Try logging in.")
    _set_cookie(request, response, auth.start_session(conn, user_id))
    return {"user": {"email": email, "name": name}}


@app.post("/api/auth/login")
def login(body: Credentials, request: Request, response: Response, conn=Depends(get_conn)):
    email = auth.clean_email(body.email) or body.email.strip().lower()
    address = _address(request)
    if auth.too_many_failures(address, email):
        raise HTTPException(429, "Too many tries. Wait a few minutes and try again.")
    user = auth.find_user(conn, email)
    # A hash is always computed, so a wrong email takes as long as a wrong password
    stored = user["password_hash"] if user else auth.hash_password("not a real password")
    if not (auth.check_password(body.password, stored) and user):
        auth.note_failure(address, email)
        raise HTTPException(401, "That email and password do not match.")
    auth.clear_failures(address, email)
    _set_cookie(request, response, auth.start_session(conn, user["id"]))
    return {"user": _public(user)}


def _send_mail(to, message):
    """Runs after the answer has gone, so a slow mail service never changes how long a request takes. A failure is logged, never shown:
    what the page says must not depend on whether an email address has an account."""
    subject, text, body = message
    try:
        mailer.send(to, subject, text, body)
    except Exception as err:      # the mail service, the network, anything
        log.warning("could not send mail: %s", err)


@app.get("/api/auth/config")
def auth_config(request: Request):
    """What the log-in screen may offer. reset: this server can email a reset link."""
    return {"reset": mailer.can_send(str(request.url))}


@app.post("/api/auth/forgot")
def forgot_password(body: ForgotRequest, request: Request, background: BackgroundTasks, conn=Depends(get_conn)):
    """Emails a one-time link for choosing a new password. The answer is the same whether or not the email has an account."""
    base = mailer.public_url(str(request.url))
    if not (mailer.provider() and base):
        raise HTTPException(503, "Resetting a password by email is not set up on this server yet.")
    address = _address(request)
    if auth.too_many_reset_asks(address):
        raise HTTPException(429, "Too many requests. Wait a while and try again.")
    email = auth.clean_email(body.email)
    if not email:
        raise HTTPException(400, "Enter a valid email address.")
    user = auth.find_user(conn, email) if auth.note_reset_ask(address, email) else None
    if user:
        token = auth.create_reset(conn, user["id"])
        # After the #, so the token is never sent to a server, a log or another site as a referrer
        background.add_task(_send_mail, user["email"], mailer.reset_message(user["name"], f"{base}/reset/{token}", auth.RESET_MINUTES))
    return {"ok": True}


@app.post("/api/auth/reset")
def reset_password(body: ResetRequest, request: Request, response: Response, background: BackgroundTasks, conn=Depends(get_conn)):
    """Spends a reset link: sets the new password, signs out every device, and signs this one in."""
    address = _address(request)
    if auth.too_many_failures(address, "reset"):
        raise HTTPException(429, "Too many tries. Wait a few minutes and try again.")
    if len(body.password) < 8:      # checked first, so a typo does not use up the link
        raise HTTPException(400, "Use at least 8 characters for the password.")
    user = auth.use_reset(conn, body.token, body.password)
    if not user:
        auth.note_failure(address, "reset")
        raise HTTPException(400, "This link has expired or was already used. Ask for a new one.")
    auth.clear_failures(address, "reset")
    _set_cookie(request, response, auth.start_session(conn, user["id"]))
    if mailer.provider():
        background.add_task(_send_mail, user["email"], mailer.changed_message(user["name"]))
    return {"user": _public(user)}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response, conn=Depends(get_conn)):
    auth.end_session(conn, request.cookies.get(COOKIE))
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(user=Depends(current_user)):
    # the id too: on a trip planned together each person's phone knows which of its people is them by it
    return {"user": {**_public(user), "id": user["id"]}}


@app.get("/api/me/data")
def my_data(user=Depends(current_user), conn=Depends(get_conn)):
    return auth.all_data(conn, user["id"])


@app.put("/api/me/data/{key}")
def put_my_data(key: str, item: DataItem, user=Depends(current_user), conn=Depends(get_conn)):
    try:
        return {"updated_at": auth.put_data(conn, user["id"], key, item.value)}
    except ValueError as err:
        raise HTTPException(400, str(err))


class FeedbackIn(BaseModel):
    kind: Literal["problem", "idea", "error"]
    text: str = Field(min_length=1, max_length=6000)
    page: str = Field(default="", max_length=300)
    contact: str = Field(default="", max_length=200)


_feedback_hits = {}


@app.post("/api/feedback")
def send_feedback(body: FeedbackIn, request: Request, background: BackgroundTasks, conn=Depends(get_conn)):
    """A problem or an idea someone tells the team, or a script error their device met (server/feedback.py)"""
    if not _within_limit(_feedback_hits, request, 20):
        raise HTTPException(429, "That is a lot at once. Try again in a while.")
    user = auth.user_for_token(conn, request.cookies.get(COOKIE))
    try:
        mail = feedback_box.keep(conn, body.kind, body.text, body.page, body.contact, request.headers.get("user-agent", ""),
                                 user["id"] if user else None)
    except ValueError as err:
        raise HTTPException(400, str(err))
    if mail and mailer.provider():
        background.add_task(feedback_box.send, body.kind, body.text.strip()[:4000], body.page, body.contact,
                            user["email"] if user else "")
    return {"ok": True}


@app.get("/api/me/trips")
def my_trips(user=Depends(current_user), conn=Depends(get_conn)):
    return {"trips": usertrips.all_trips(conn, user["id"])}


@app.put("/api/me/trips/{trip_id}")
def put_my_trip(trip_id: str, item: DataItem, user=Depends(current_user), conn=Depends(get_conn)):
    """Saves one trip; the copy edited last wins. {"stored": false, "trip": ...} gives back the newer copy kept here."""
    try:
        return usertrips.put(conn, user["id"], trip_id, item.value)
    except usertrips.TooBig as err:
        raise HTTPException(413, str(err))
    except ValueError as err:
        raise HTTPException(400, str(err))


@app.post("/api/me/password")
def change_password(body: PasswordChange, request: Request, background: BackgroundTasks, user=Depends(current_user), conn=Depends(get_conn)):
    row = auth.find_user(conn, user["email"])
    if not auth.check_password(body.current, row["password_hash"]):
        raise HTTPException(401, "The current password is not right.")
    if len(body.new) < 8:
        raise HTTPException(400, "Use at least 8 characters for the new password.")
    auth.set_password(conn, user["id"], body.new, keep_token=request.cookies.get(COOKIE))
    if mailer.provider():
        background.add_task(_send_mail, user["email"], mailer.changed_message(user["name"]))
    return {"ok": True}


class TrackRequest(BaseModel):
    origin: str = Field(max_length=80)
    destination: str = Field(max_length=80)
    month: str = Field(max_length=7)
    target_eur: Optional[float] = None


class TargetRequest(BaseModel):
    target_eur: Optional[float] = None


class FlyIntoRequest(BaseModel):
    country: str = Field(max_length=80)
    origins: List[str] = Field(default_factory=list, max_length=9)
    month: Optional[str] = Field(default=None, max_length=7)
    context: str = Field(default="", max_length=600)


_fly_hits = {}   # client address -> times of its recent airport picks
FLY_INTO_PER_HOUR = int(os.environ.get("DETOUR_FLY_INTO_PER_HOUR", "30"))


@app.post("/api/fly-into")
def fly_into_country(body: FlyIntoRequest, request: Request, conn=Depends(get_conn)):
    """The airport to fly into for a trip that is a country so far: {country, city, code, why, by, options}."""
    use_ai = ai_content.configured() and _within_limit(_fly_hits, request, FLY_INTO_PER_HOUR) \
        and _ai_room(conn, request)
    try:
        got = fly_into.choose(conn, body.country, body.origins, body.month, body.context, use_ai=use_ai)
    except ValueError as err:
        raise HTTPException(400, str(err))
    if got["by"] == "ai":
        ai_content._count(conn, 1, "chat")
        conn.commit()
    return got


class BestTimeRequest(BaseModel):
    days: List[dict] = Field(min_length=1, max_length=besttime.MAX_DAYS)
    place: dict


_best_hits = {}   # client address -> times of its recent "find a time" asks
BEST_TIME_PER_HOUR = int(os.environ.get("DETOUR_BEST_TIME_PER_HOUR", "40"))


@app.post("/api/schedule/best-time")
def best_time(body: BestTimeRequest, request: Request, conn=Depends(get_conn)):
    """The best day and part of the day in a trip for one place: {day, when, why, by}."""
    use_ai = ai_content.configured() and _within_limit(_best_hits, request, BEST_TIME_PER_HOUR) \
        and _ai_room(conn, request)
    try:
        got = besttime.choose(body.days, body.place, use_ai=use_ai)
    except ValueError as err:
        raise HTTPException(400, str(err))
    if got["by"] == "ai":
        ai_content._count(conn, 1, "chat")
        conn.commit()
    return got


@app.get("/api/tracking")
def tracked(user=Depends(current_user), conn=Depends(get_conn)):
    return {"limit": tracking.MAX_TRACKED, "routes": tracking.list_routes(conn, user["id"])}


@app.post("/api/tracking", status_code=201)
def track(body: TrackRequest, user=Depends(current_user), conn=Depends(get_conn)):
    try:
        route_id = tracking.add_route(conn, user["id"], body.origin, body.destination, body.month, body.target_eur)
    except tracking.LimitReached as err:
        raise HTTPException(403, str(err))
    except ValueError as err:
        raise HTTPException(400, str(err))
    return {"id": route_id}


@app.patch("/api/tracking/{route_id}")
def retarget(route_id: int, body: TargetRequest, user=Depends(current_user), conn=Depends(get_conn)):
    try:
        found = tracking.set_target(conn, user["id"], route_id, body.target_eur)
    except ValueError as err:
        raise HTTPException(400, str(err))
    if not found:
        raise HTTPException(404, "No such tracked route")
    return {"ok": True}


@app.delete("/api/tracking/{route_id}")
def untrack(route_id: int, user=Depends(current_user), conn=Depends(get_conn)):
    if not tracking.remove_route(conn, user["id"], route_id):
        raise HTTPException(404, "No such tracked route")
    return {"ok": True}


class WatchRequest(BaseModel):
    spec: dict


class WatchDraftRequest(BaseModel):
    draft: dict = Field(default_factory=dict)
    text: str = Field(max_length=600)


def _advise_later(watch_id):
    """A new watch's first price (the cheap-fare cache, else Google Flights) and the AI's call on it, after the answer was sent
    (it reads the news, so it takes a while)."""
    from .db import connect
    conn = connect()
    try:
        flightwatch.check_one(conn, watch_id, use_ai=False)
        if ai_content.configured():
            flightwatch.refresh_advice(conn, watch_id)
    except Exception as err:          # a background call must never take the server down
        print(f"[flightwatch] advice for watch {watch_id} failed: {err}")
    finally:
        conn.close()


def _check_later(watch_ids):
    """Watches with no price yet, looked up again after the list was sent (once a day at most each, see flightwatch)."""
    from .db import connect
    conn = connect()
    try:
        for watch_id in watch_ids:
            flightwatch.check_one(conn, watch_id)
    except Exception as err:          # a background call must never take the server down
        print(f"[flightwatch] check failed: {err}")
    finally:
        conn.close()


@app.get("/api/watches")
def watches(background: BackgroundTasks, user=Depends(current_user), conn=Depends(get_conn)):
    found = flightwatch.list_watches(conn, user["id"])
    waiting = [w["id"] for w in found if not w["now"]]
    if waiting and flightwatch.google_ready(conn):
        background.add_task(_check_later, waiting)
    return {"limit": flightwatch.MAX_WATCHES, "every_hours": flightwatch.CHECK_HOURS,
            "ai": ai_content.configured(), "watches": found}


@app.post("/api/watches", status_code=201)
def watch(body: WatchRequest, background: BackgroundTasks, user=Depends(current_user), conn=Depends(get_conn)):
    try:
        watch_id = flightwatch.add_watch(conn, user["id"], body.spec)
    except flightwatch.LimitReached as err:
        raise HTTPException(403, str(err))
    except ValueError as err:
        raise HTTPException(400, str(err))
    background.add_task(_advise_later, watch_id)
    return {"id": watch_id}


@app.get("/api/watches/near")
def watch_airports_near(city: str = Query(min_length=1, max_length=80), conn=Depends(get_conn)):
    """Other cities with an airport close to a city, to fly from as well (Dubai: Sharjah, Ras Al Khaimah, Abu Dhabi)."""
    return {"near": flightwatch.airports_near(conn, city)}


@app.post("/api/watches/check")
def check_watch(body: WatchRequest, conn=Depends(get_conn)):
    """Is this watch complete? {ok, problem, summary}: the review pop-up shows it before the person says OK."""
    try:
        spec = flightwatch.clean_spec(conn, body.spec)
    except ValueError as err:
        return {"ok": False, "problem": str(err), "summary": None}
    return {"ok": True, "problem": None, "summary": flightwatch.describe(spec), "spec": spec}


@app.post("/api/watches/draft")
def watch_draft(body: WatchDraftRequest):
    try:
        return flightwatch.edit_draft(body.draft, body.text)
    except ValueError as err:
        raise HTTPException(400, str(err))
    except ai_content.AiError as err:
        raise HTTPException(503, str(err) or "The AI is not available right now.")


@app.patch("/api/watches/{watch_id}")
def rewatch(watch_id: int, body: TargetRequest, user=Depends(current_user), conn=Depends(get_conn)):
    try:
        found = flightwatch.set_target(conn, user["id"], watch_id, body.target_eur)
    except ValueError as err:
        raise HTTPException(400, str(err))
    if not found:
        raise HTTPException(404, "No such watch")
    return {"ok": True}


@app.put("/api/watches/{watch_id}")
def change_watch(watch_id: int, body: WatchRequest, background: BackgroundTasks, user=Depends(current_user), conn=Depends(get_conn)):
    """The watch with new dates (or another change to its search): a new price line from now."""
    try:
        new_id = flightwatch.replace_watch(conn, user["id"], watch_id, body.spec)
    except ValueError as err:
        raise HTTPException(400, str(err))
    if new_id is None:
        raise HTTPException(404, "No such watch")
    if ai_content.configured():
        background.add_task(_advise_later, new_id)
    return {"id": new_id}


@app.delete("/api/watches/{watch_id}")
def unwatch(watch_id: int, user=Depends(current_user), conn=Depends(get_conn)):
    if not flightwatch.remove_watch(conn, user["id"], watch_id):
        raise HTTPException(404, "No such watch")
    return {"ok": True}


@app.delete("/api/me")
def delete_me(body: DeleteAccount, request: Request, response: Response, user=Depends(current_user),
              conn=Depends(get_conn)):
    row = auth.find_user(conn, user["email"])
    if not auth.check_password(body.password, row["password_hash"]):
        raise HTTPException(401, "That password is not right.")
    auth.delete_user(conn, user["id"])
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@app.get("/api/health")
def health(conn=Depends(get_conn)):
    places = conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"]
    return {"ok": True, "seeded": places > 0, "hint": None if places else "Run: python -m server.seed",
            "live_prices": live.configured(), "assistant": ai_content.configured(),
            "assistant_problem": ai_content.setup_problem() or None}


@app.get("/api/places")
def places(destinations_only: bool = False, with_airports: bool = False, conn=Depends(get_conn)):
    """The curated cities and countries. Every airport is a place too, but they are many: ask for them with
    with_airports, or find one by name or code with /api/places/search."""
    sql = "SELECT name, kind, country_code, lat, lon, region, is_destination, iata FROM places"
    where = []
    if destinations_only:
        where.append("is_destination = 1")
    if not with_airports:
        where.append("airport_type IS NULL")
    if where:
        sql += " WHERE " + " AND ".join(where)
    return [dict(r) for r in conn.execute(sql + " ORDER BY name")]


@app.get("/api/destinations")
def destinations(response: Response, conn=Depends(get_conn)):
    """Every place Find destinations and the AI planner choose between: the curated cities and every airport with scheduled flights to
    another country. Compact on purpose (about 1,300 rows): each place is [name, country, lat, lon, iata, curated, reach, region], curated is 1
    for the hand-picked cities (which have photos and guides) and 0 for an airport place, and reach is how many other countries the airport
    flies to (how well connected, and so how much there is to choose from; 0 when unknown). See server/airports.py (POOL)."""
    rows = conn.execute(
        "SELECT p.name, c.name AS country, p.lat, p.lon, p.iata, p.is_destination, p.region FROM places p JOIN countries c ON c.code = p.country_code "
        f"WHERE {airports.pool_where('p')} ORDER BY p.is_destination DESC, p.name").fetchall()
    response.headers["Cache-Control"] = "public, max-age=3600"
    reach = airports.reach_by_iata()
    return {"count": len(rows), "fields": ["name", "country", "lat", "lon", "iata", "curated", "reach", "region"],
            "places": [[r["name"], r["country"], r["lat"], r["lon"], r["iata"], 1 if r["is_destination"] else 0,
                        reach.get(r["iata"] or "", 0), r["region"] or ""] for r in rows]}


@app.get("/api/places/search")
def places_search(q: str = Query(default="", max_length=60), limit: int = Query(default=8, ge=1, le=25),
                  countries: bool = False, conn=Depends(get_conn)):
    """Places that match what someone typed: a city, an airport's name, an airport code or a country (2+ characters).
    Best match first; each place lists its airports. With `countries`, every country whose name starts with the text comes
    first (the places table holds only some countries as places of their own)."""
    found = airports.search(conn, q, limit)
    if countries and len(q.strip()) >= 2:
        have = {r["name"] for r in found if r["kind"] == "country"}
        rows = exploreask._country_rows(conn)
        text = airports.fold(q).strip()
        extra = []
        for key, (name, code, point) in sorted(rows.items()):
            if name in have or not airports.fold(name).startswith(text):
                continue
            if (exploreask.FACTS.get(code.upper()) or {}).get("safety") == 2:
                continue
            extra.append({"name": name, "kind": "country", "country": name, "country_code": code, "lat": point[0] if point else None,
                          "lon": point[1] if point else None, "region": None, "iata": None, "is_airport": False, "in_pool": False, "airports": []})
        found = (extra[:3] + found)[:limit]
    return {"query": q, "results": found}


@app.get("/api/fares")
def fares(origin: str, nights: int = Query(default=0, ge=0, le=60),
          depart: Optional[date] = None, flex: int = Query(default=3, ge=0, le=14),
          scope: Literal["all", "curated"] = "all", conn=Depends(get_conn)):
    """Flight and nightly stay prices from one origin to every destination (used by Find destinations). scope=all (the default) is the
    whole pool: the curated cities and every airport that flies to another country; scope=curated is the curated cities alone.
    With depart (YYYY-MM-DD), a real price for a day within flex days of it wins; each fare says on_dates."""
    try:
        return optimizer.fares_from(conn, origin, nights, depart.isoformat() if depart else None, flex, pool=scope == "all")
    except ValueError as err:
        raise HTTPException(400, str(err))


def _json_list(value):
    """A JSON list kept in a text column, or []."""
    try:
        got = json.loads(value) if value else []
    except (TypeError, ValueError):
        return []
    return [str(x) for x in got][:6] if isinstance(got, list) else []


COUNTRY_FACTS = json.loads((Path(__file__).parent / "seed" / "country_facts.json").read_text(encoding="utf-8"))
SAFETY_LABEL = ("Generally safe", "Take extra care", "Advised against")


def _pleasant(months):
    """The three months that are usually the most pleasant: an average day near 20 degrees and little rain."""
    ranked = sorted(range(12), key=lambda i: abs(months[i].get("avg", (months[i]["high"] + months[i]["low"]) / 2) - 20) + months[i]["rain_mm"] / 30)
    return sorted(ranked[:3])


def _climate_at(conn, lat, lon, place, month):
    """Typical weather at a place (NASA POWER averages, never a forecast), or None when the source cannot be reached."""
    try:
        got = climate.monthly(conn, lat, lon)
    except climate.ClimateError:
        return _rough_season(lat, place)
    months = got["months"]
    return {
        "place": place, "source": climate.SOURCE,
        "best_months": [climate.MONTH_NAMES[i] for i in _pleasant(months)],
        "months": [{"name": climate.MONTH_NAMES[i][:3], **months[i]} for i in range(12)],
        "month": ({"name": climate.MONTH_NAMES[month - 1], **months[month - 1]} if month else None),
    }


def _rough_season(lat, place):
    """When the weather source cannot be reached: the usual best months from the latitude alone (hot summers in the subtropics, short
    summers far north, the dry season in the tropics), marked as a rough guess."""
    north = lat >= 0
    a = abs(lat)
    if a >= 45:
        best = [5, 6, 7] if north else [11, 0, 1]
    elif a >= 33:
        best = [4, 5, 8] if north else [10, 2, 3]
    elif a >= 15:
        best = [10, 1, 2] if north else [4, 5, 6]
    elif a >= 5:
        best = [11, 0, 1] if north else [5, 6, 7]
    else:
        best = [5, 6, 7]
    return {"place": place, "source": "a rough guess from the latitude", "rough": True,
            "best_months": [climate.MONTH_NAMES[i] for i in sorted(best)], "months": None, "month": None}


def _country_cities(conn, code, limit=12):
    """The cities of a country worth flying to: the curated ones first, then the airport cities by how many countries they fly to."""
    rows = conn.execute(
        "SELECT name, lat, lon, iata, is_destination, wiki, highlights FROM places "
        f"WHERE country_code = ? AND {airports.POOL} AND lat IS NOT NULL", (code,)).fetchall()
    reach = airports.reach_by_iata()
    cities = [{"name": r["name"], "lat": r["lat"], "lon": r["lon"], "curated": bool(r["is_destination"]),
               "reach": reach.get(r["iata"] or "", 0), "wiki": r["wiki"] or r["name"], "highlights": _json_list(r["highlights"])}
              for r in rows]
    cities.sort(key=lambda c: (not c["curated"], not c["highlights"], -c["reach"], c["name"]))
    return cities[:limit]


@app.get("/api/explore/country")
def explore_country(name: str = Query(max_length=80), month: Optional[int] = Query(default=None, ge=1, le=12), conn=Depends(get_conn)):
    """What Explore the map shows for a country: its best destination (a hand-picked city, or else the best-connected airport city: Moscow
    for Russia), the cities to show as dots when it is zoomed into, the typical weather at the best destination (the months that are usually
    the most pleasant, the twelve months, and the chosen one), a few facts (capital, currency, languages, plugs, the side of the road), a
    general safety level (0 normal care, 1 extra care, 2 advised against: a guide, not official advice) and the daily costs."""
    row = conn.execute("SELECT code, name FROM countries WHERE LOWER(name) = LOWER(?)", (name.strip(),)).fetchone()
    if not row:
        raise HTTPException(404, "No such country.")
    cities = _country_cities(conn, row["code"])
    curated = [c for c in cities if c["curated"]][:4]
    best = cities[0] if cities else None
    out = {"country": row["name"], "code": row["code"], "cities": [c["name"] for c in curated], "climate": None,
           "places": [{"name": c["name"], "wiki": c["wiki"], "highlights": c["highlights"]} for c in curated],
           "best_place": ({"name": best["name"], "lat": best["lat"], "lon": best["lon"], "curated": best["curated"]} if best else None),
           "dots": [{"name": c["name"], "lat": c["lat"], "lon": c["lon"], "curated": c["curated"]} for c in cities]}
    facts = COUNTRY_FACTS["countries"].get(row["code"].upper())
    if facts:
        out["facts"] = {k: facts[k] for k in ("capital", "currency", "languages", "plugs", "drives")}
        out["safety"] = {"level": facts["safety"], "label": SAFETY_LABEL[facts["safety"]],
                         "advice_url": f"https://www.gov.uk/foreign-travel-advice/{_advice_slug(row['name'])}"}
    out["costs"] = costs.daily_costs(row["code"])
    if best:
        out["climate"] = _climate_at(conn, best["lat"], best["lon"], best["name"], month)
    return out


def _advice_slug(country):
    """The page name of a country on gov.uk's foreign travel advice, close enough for most countries."""
    special = {"United States": "usa", "Czechia": "czech-republic", "Côte d'Ivoire": "cote-d-ivoire", "United Arab Emirates": "united-arab-emirates",
               "North Korea": "north-korea", "South Korea": "south-korea", "Myanmar": "burma", "Eswatini": "eswatini", "Palestine": "the-occupied-palestinian-territories",
               "Gambia": "the-gambia", "Bahamas": "bahamas", "Netherlands": "netherlands", "Vatican City": "italy", "Timor-Leste": "timor-leste"}
    if country in special:
        return special[country]
    return re.sub(r"[^a-z0-9]+", "-", country.lower().replace("&", "and")).strip("-")


@app.get("/api/explore/city")
def explore_city(name: str = Query(max_length=80), month: Optional[int] = Query(default=None, ge=1, le=12), conn=Depends(get_conn)):
    """What Explore the map shows when a city dot is pressed: its country, its airports, what to do there (for a hand-picked city) and its
    typical weather."""
    try:
        place = optimizer._place(conn, name.strip())
    except ValueError:
        raise HTTPException(404, "No such city.")
    row = conn.execute("SELECT p.name, p.lat, p.lon, p.is_destination, p.wiki, p.highlights, p.country_code, c.name AS country "
                       "FROM places p JOIN countries c ON c.code = p.country_code WHERE p.id = ?", (place["id"],)).fetchone()
    if not row:
        raise HTTPException(404, "No such city.")
    codes = (airports.place_airports(conn, place) or "").split(",")
    codes = [c for c in codes if len(c) == 3]
    facts = COUNTRY_FACTS["countries"].get((row["country_code"] or "").upper()) or {}
    return {"name": row["name"], "country": row["country"], "curated": bool(row["is_destination"]), "wiki": row["wiki"] or row["name"],
            "highlights": _json_list(row["highlights"]), "airports": codes, "lat": row["lat"], "lon": row["lon"],
            "safety": ({"level": facts["safety"], "label": SAFETY_LABEL[facts["safety"]]} if facts else None),
            "costs": costs.daily_costs(row["country_code"]),
            "climate": _climate_at(conn, row["lat"], row["lon"], row["name"], month),
            "nearby_ground": ground.nearby(conn, dict(place), 3.0, 4)}


@app.get("/api/ground")
def ground_between(origin: str = Query(max_length=80), destination: str = Query(max_length=80),
                   flight_eur: Optional[float] = Query(default=None, ge=0, le=20000), conn=Depends(get_conn)):
    """Going from one place to another by land (high-speed train, train, bus): estimated time and price for one person, the time
    flying takes door to door, and whether going by land is the better idea. Estimates only: nothing here is a quoted fare."""
    try:
        a, b = dict(optimizer._place(conn, origin.strip())), dict(optimizer._place(conn, destination.strip()))
    except ValueError as err:
        raise HTTPException(404, str(err))
    return {"origin": a["name"], "destination": b["name"], **ground.compare(a, b, flight_eur), "estimate": True}


@app.get("/api/ground/nearby")
def ground_nearby(place: str = Query(max_length=80), max_hours: float = Query(default=3.5, ge=0.5, le=8),
                  limit: int = Query(default=6, ge=1, le=12), conn=Depends(get_conn)):
    """Places close enough by train or bus for a day trip (two hours or less) or another stop, with the best way there."""
    try:
        row = dict(optimizer._place(conn, place.strip()))
    except ValueError as err:
        raise HTTPException(404, str(err))
    return {"place": row["name"], "nearby": ground.nearby(conn, row, max_hours, limit), "estimate": True}


@app.get("/api/layover")
def layover(origin: str, destination: str, nights: int = Query(default=1, ge=0, le=7),
            depart: Optional[date] = None, flex: int = Query(default=3, ge=0, le=14),
            passport: list[str] = Query(default=[], max_length=30), conn=Depends(get_conn)):
    """Direct fare, and every stop city worth stopping in, each labelled as two separate tickets with its risks and
    cost (used by Find me a layover). nights: nights in the stop (0 = same-day change). depart: date of the first
    flight. passport: repeat once per traveller (code or country name) to check each stop's entry rules."""
    try:
        return optimizer.layover_options(conn, origin, destination, nights, depart.isoformat() if depart else None,
                                         passport, flex)
    except ValueError as err:
        raise HTTPException(400, str(err))


class TripStop(BaseModel):
    name: str
    nights: int = Field(ge=0, le=60)


class TripFlight(BaseModel):
    eur: float = Field(ge=0, le=20000)    # per person, as the screen priced it
    basis: Literal["live", "cached", "estimate"] = "estimate"
    source: Optional[str] = Field(default=None, max_length=200)
    checked_at: Optional[str] = Field(default=None, max_length=40)
    detail: Optional[str] = Field(default=None, max_length=200)


class CostTraveller(BaseModel):
    name: Optional[str] = None
    passports: List[str] = Field(default_factory=list, max_length=4)   # codes or country names
    origin: str


class CostRequest(BaseModel):
    stops: List[TripStop] = Field(min_length=1, max_length=8)
    flight: Optional[TripFlight] = None
    travellers: List[CostTraveller] = Field(default_factory=list, max_length=30)


@app.post("/api/trip-cost")
def trip_cost(body: CostRequest, conn=Depends(get_conn)):
    """What a trip costs one person: flights (as priced by the screen), stay, food, local transport and visa fee.
    Every line says whether it is live, cached, published or an estimate, and how to check it."""
    try:
        return optimizer.trip_cost(conn, [s.model_dump() for s in body.stops],
                                   body.flight.model_dump() if body.flight else None,
                                   [t.model_dump() for t in body.travellers])
    except ValueError as err:
        raise HTTPException(400, str(err))


class DeckRequest(BaseModel):
    stops: List[TripStop] = Field(min_length=1, max_length=8)
    travellers: List[CostTraveller] = Field(default_factory=list, max_length=30)
    people: Optional[int] = Field(default=None, ge=1, le=30)
    depart: Optional[date] = None
    flight: Optional[TripFlight] = None
    discounts: List[Annotated[str, StringConstraints(max_length=120)]] = Field(default_factory=list, max_length=20)


@app.post("/api/trip-deck")
def trip_deck(body: DeckRequest, conn=Depends(get_conn)):
    """The deck for one trip: cover, route, visas, costs, day by day, stays, photos to look up, tips and a checklist.
    Built from the same cost and visa data as the rest of the app; the viewer and the exports read this one JSON."""
    try:
        return deck.build_deck(conn, {"stops": [s.model_dump() for s in body.stops],
                                      "travellers": [t.model_dump() for t in body.travellers],
                                      "people": body.people, "depart": body.depart,
                                      "flight": body.flight.model_dump() if body.flight else None,
                                      "discounts": body.discounts})
    except ValueError as err:
        raise HTTPException(400, str(err))


class ItineraryRequest(BaseModel):
    stops: List[TripStop] = Field(min_length=1, max_length=8)
    depart: Optional[date] = None


@app.post("/api/itinerary")
def itinerary(body: ItineraryRequest, conn=Depends(get_conn)):
    """The day-by-day plan of a trip (the Explore itinerary pop-up): the same guides and day planner as the trip deck. A city nobody
    has asked for yet has its guide written first, which can take up to a minute; the answer says which places were written by an
    AI model. Errors: 400 for an unknown place."""
    try:
        return deck.build_itinerary(conn, {"stops": [s.model_dump() for s in body.stops], "depart": body.depart})
    except ValueError as err:
        raise HTTPException(400, str(err))


class ItineraryDocumentRequest(BaseModel):
    trip_id: Annotated[str, StringConstraints(min_length=1, max_length=120, pattern=r"^[A-Za-z0-9_.:-]+$")]
    title: Optional[Annotated[str, StringConstraints(max_length=120)]] = None
    stops: List[TripStop] = Field(min_length=1, max_length=8)
    depart: Optional[date] = None
    people: int = Field(default=1, ge=1, le=30)


@app.post("/api/itinerary/document")
def itinerary_document(body: ItineraryDocumentRequest, conn=Depends(get_conn)):
    """A new, saveable itinerary for a trip: the same days as the trip deck and the pop-up (same guides, same planner), kept with
    the city guides' other places, areas to stay and tips so the page can offer more without asking a model. The page keeps it
    (in this browser, and in the account when signed in); this endpoint saves nothing. A city nobody has asked for yet has its guide
    written first, which can take up to a minute. Errors: 400 for an unknown place."""
    stops = [s.model_dump() for s in body.stops]
    try:
        plan = deck.build_itinerary(conn, {"stops": stops, "depart": body.depart})
        placed = []                 # each place with its own position, so the page can check a looked-up pin against it
        for s in stops:
            row = optimizer._place(conn, s["name"])
            placed.append({**s, "lat": row["lat"], "lon": row["lon"]})
        return itinerary_doc.document_from_plan(plan, body.trip_id, placed, body.title, body.people,
                                                body.depart.isoformat() if body.depart else None)
    except ValueError as err:
        raise HTTPException(400, str(err))


class DeckPhoto(BaseModel):
    """A photo the viewer found for the deck, with the credit line it showed. The server only downloads it from Wikimedia."""
    query: Annotated[str, StringConstraints(max_length=200)]
    url: Annotated[str, StringConstraints(max_length=500)]
    credit: Annotated[str, StringConstraints(max_length=400)]


class DeckExportRequest(DeckRequest):
    photos: List[DeckPhoto] = Field(default_factory=list, max_length=12)


@app.post("/api/trip-deck/pptx")
def trip_deck_pptx(body: DeckExportRequest, conn=Depends(get_conn)):
    """The same deck as a PowerPoint file. Photos are downloaded from Wikimedia only; one that cannot be fetched is left out."""
    try:
        built = deck.build_deck(conn, {"stops": [s.model_dump() for s in body.stops],
                                       "travellers": [t.model_dump() for t in body.travellers],
                                       "people": body.people, "depart": body.depart,
                                       "flight": body.flight.model_dump() if body.flight else None,
                                       "discounts": body.discounts})
    except ValueError as err:
        raise HTTPException(400, str(err))
    photos = deck_pptx.fetch_photos([p.model_dump() for p in body.photos])
    name = "".join(c if c.isalnum() else "-" for c in built["title"].replace("→", "to")).strip("-")[:60] or "trip"
    return Response(content=deck_pptx.build_pptx(built, photos), media_type=deck_pptx.MIME,
                    headers={"Content-Disposition": f'attachment; filename="detour-{name}.pptx"'})


class AssistantRequest(BaseModel):
    stage: str = Field(max_length=20)
    text: str = Field(min_length=1, max_length=1000)
    facts: str = Field(default="", max_length=300)
    region: str = Field(default="", max_length=40)
    history: List[dict] = Field(default_factory=list, max_length=assistant.MAX_HISTORY)    # the recent conversation on the bar, oldest first


_chat_hits = {}   # client address -> times of its recent helper questions
CHAT_PER_HOUR = int(os.environ.get("DETOUR_AI_CHAT_PER_HOUR", "30"))
CHAT_DAILY_LIMIT = int(os.environ.get("DETOUR_AI_CHAT_DAILY_LIMIT", "2000"))     # for everyone together
AI_PER_PERSON_DAILY = int(os.environ.get("DETOUR_AI_PER_PERSON_DAILY", "150"))   # for one person, so one keen user cannot use up the day
_ai_people: dict = {}    # (day, person) -> AI answers given today


def _person_of(request: Request) -> str:
    """Who is asking: the signed-in session when there is one, else the visitor's address."""
    if request is None:               # called directly (tests, scripts)
        return "unknown"
    token = request.cookies.get(COOKIE)
    if token:
        return "s:" + hashlib.sha256(token.encode()).hexdigest()[:20]
    return "ip:" + _client_of(request)


def _ai_room(conn, request: Request) -> bool:
    """True when the AI may answer this request: under the day's limit for everyone and for this person (and counts it). When
    it is not, the endpoints answer the scripted way, as without a key."""
    if ai_content._used_today(conn, "chat") >= CHAT_DAILY_LIMIT:
        return False
    day, who = date.today().isoformat(), _person_of(request)
    used = _ai_people.get((day, who), 0)
    if used >= AI_PER_PERSON_DAILY:
        return False
    if len(_ai_people) > 5000:
        for k in [k for k in _ai_people if k[0] != day]:
            del _ai_people[k]
    _ai_people[(day, who)] = used + 1
    return True


def _chat_allowed(request: Request) -> bool:
    forwarded = request.headers.get("x-forwarded-for", "")
    who = forwarded.split(",")[0].strip() or (request.client.host if request.client else "unknown")
    now = time.time()
    recent = [t for t in _chat_hits.get(who, []) if now - t < 3600]
    allowed = len(recent) < CHAT_PER_HOUR
    if allowed:
        recent.append(now)
    _chat_hits[who] = recent
    return allowed


@app.post("/api/assistant")
def ask_assistant(body: AssistantRequest, request: Request, conn=Depends(get_conn)):
    """The helper on every screen: answers a short travel question, offers at most one button, and on Plan my trip turns a typed
    sentence into an answer the current question understands. Returns {answer, say, action}; the page feeds `answer` through the
    same code that reads typed answers and looks a button's place up in its own list.
    Errors carry detail.code: not_configured (503), rate or budget (429), upstream (502), bad_request (400)."""
    if not assistant.known(body.stage):
        raise HTTPException(400, {"code": "bad_request", "message": "Unknown question."})
    if not ai_content.configured():
        raise HTTPException(503, {"code": "not_configured", "message": "The helper is not set up on this server yet."})
    if not _chat_allowed(request):
        raise HTTPException(429, {"code": "rate", "message": "That is a lot of questions. Try again in a little while."})
    if not _ai_room(conn, request):
        raise HTTPException(429, {"code": "budget", "message": "The helper has had its questions for today. Pick one of the options above."})
    ai_content._count(conn, 1, "chat")        # counted when asked, so a failing request cannot be retried without limit
    conn.commit()
    try:
        return assistant.reply(body.stage, body.text, body.facts, body.region, extra=publicdays.facts_for(conn, body.text), history=body.history)
    except ValueError as err:
        raise HTTPException(400, {"code": "bad_request", "message": str(err)})
    except ai_content.NotConfigured as err:
        raise HTTPException(503, {"code": err.code, "message": err.message})
    except ai_content.AiError as err:
        raise HTTPException(502, {"code": err.code, "message": err.message})


class ExploreAskRequest(BaseModel):
    text: str = Field(min_length=1, max_length=400)
    origins: List[Annotated[str, StringConstraints(max_length=80)]] = Field(default_factory=list, max_length=12)
    month: Optional[int] = Field(default=None, ge=1, le=12)     # the month already in the bar, if any


_explore_hits = {}
EXPLORE_ASK_PER_HOUR = int(os.environ.get("DETOUR_EXPLORE_ASK_PER_HOUR", "60"))


@app.post("/api/explore/ask")
def explore_ask(body: ExploreAskRequest, request: Request, conn=Depends(get_conn)):
    """The AI bar on Explore the map: which countries to mark in blue for a question ("best countries in January", "a beach
    holiday"), the month it is about and a sentence to show. The model answers when it is set up and today's budget allows; a
    hand-written guide answers otherwise (server/exploreask.py). Returns {say, countries, cities, month, by_ai}."""
    use_ai = ai_content.configured() and _within_limit(_explore_hits, request, EXPLORE_ASK_PER_HOUR) \
        and _ai_room(conn, request)
    if use_ai:
        ai_content._count(conn, 1, "chat")
        conn.commit()
    return exploreask.ask(conn, body.text, body.origins, month_hint=body.month, use_ai=use_ai)


class TripIdeasMessage(BaseModel):
    role: Literal["assistant", "user"]
    text: Annotated[str, StringConstraints(max_length=400)]


class ExploreFriend(BaseModel):
    name: Annotated[str, StringConstraints(max_length=40)]
    # where they live; spelled "from" by the app
    home: Optional[Annotated[str, StringConstraints(max_length=80)]] = Field(default=None, alias="from")


class ExploreTripsRequest(BaseModel):
    text: Annotated[str, StringConstraints(max_length=400)] = ""
    messages: List[TripIdeasMessage] = Field(default_factory=list, max_length=10)
    origins: List[Annotated[str, StringConstraints(max_length=80)]] = Field(default_factory=list, max_length=6)
    friends: List[ExploreFriend] = Field(default_factory=list, max_length=20)
    # The titles of trips already shown, for "more like these": none of them comes back
    exclude: List[Annotated[str, StringConstraints(max_length=80)]] = Field(default_factory=list, max_length=60)


_explore_trip_hits = {}
EXPLORE_TRIPS_PER_HOUR = int(os.environ.get("DETOUR_EXPLORE_TRIPS_PER_HOUR", "40"))


@app.post("/api/explore/trips")
def explore_trips(body: ExploreTripsRequest, request: Request, conn=Depends(get_conn)):
    """Trips for what is typed in Explore's search bar (or tapped on its map), or one question back: {say, trips, by_ai} or
    {ask: {question, choices}, by_ai}. Written by the model; 503 with the reason when it is not set up, today's budget is spent or it failed."""
    raw = body.model_dump()
    raw["friends"] = [{"name": f.name, "from": f.home} for f in body.friends]
    try:
        exploretrips.clean_request(raw)
    except ValueError as err:
        raise HTTPException(400, str(err))
    # The model writes the trips whenever it can (fresh ones for exactly what was asked); the hand-written trips are what is
    # shown when it is not set up, today's budget is spent, or it fails
    use_ai = ai_content.configured() and _within_limit(_explore_trip_hits, request, EXPLORE_TRIPS_PER_HOUR) \
        and _ai_room(conn, request)
    if use_ai:
        ai_content._count(conn, 1, "chat")
        conn.commit()
        try:
            return exploretrips.reply(conn, raw, use_ai=True)
        except exploretrips.NoTrips as err:
            log.warning("explore trips: the model failed (%s)", err)
            failed = str(err)
    else:
        failed = None
    fallback = exploretrips.from_catalogue(conn, raw, enough=1)
    if fallback:
        return fallback
    if failed:
        raise HTTPException(503, failed)
    try:
        return exploretrips.reply(conn, raw, use_ai=False)
    except exploretrips.NoTrips as err:
        raise HTTPException(503, str(err))


class ExploreSpotsRequest(BaseModel):
    text: Annotated[str, StringConstraints(min_length=2, max_length=200)]


_spot_hits = {}
EXPLORE_SPOTS_PER_HOUR = int(os.environ.get("DETOUR_EXPLORE_SPOTS_PER_HOUR", "60"))


@app.post("/api/explore/spots")
def explore_spots(body: ExploreSpotsRequest, request: Request, conn=Depends(get_conn)):
    """Places for an Explore search that asks for them ("tapas in Madrid", "Sagrada Familia"): {places: false} for a search
    for trips, else {places: true, title, city, country, food, spots, from_maps}. Food comes from Google Maps when it can
    (see explorespots.py). 503 when the AI is not set up, 429 for too many."""
    remembered = explorespots.kept(conn, body.text)
    if remembered is not None:
        return remembered
    maps = lambda: _within_limit(_find_hits, request, FIND_PER_HOUR)
    if not ai_content.configured() or not _within_limit(_spot_hits, request, EXPLORE_SPOTS_PER_HOUR) \
            or not _ai_room(conn, request):
        # without the AI, a search for food is still answered by Google Maps
        found = explorespots.from_maps_only(conn, body.text, allow=maps)
        if found:
            return found
        if not ai_content.configured():
            raise HTTPException(503, {"code": "not_configured", "message": "The AI is not set up on this server yet."})
        raise HTTPException(429, {"code": "rate", "message": "Try again in a little while."})
    ai_content._count(conn, 1, "chat")
    conn.commit()
    try:
        return explorespots.answer(conn, body.text, allow=maps)
    except explorespots.NoSpots as err:
        raise HTTPException(502, {"code": "upstream", "message": str(err)})


class ExploreSpotRequest(BaseModel):
    name: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    city: Annotated[str, StringConstraints(max_length=80)] = ""
    country: Annotated[str, StringConstraints(max_length=60)] = ""
    kind: Annotated[str, StringConstraints(max_length=20)] = ""
    area: Annotated[str, StringConstraints(max_length=120)] = ""
    place_id: Annotated[str, StringConstraints(max_length=200)] = ""
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lon: Optional[float] = Field(default=None, ge=-180, le=180)


@app.post("/api/explore/spot")
def explore_spot(body: ExploreSpotRequest, request: Request, conn=Depends(get_conn)):
    """More about one place Explore found, for the part of its card under the picture: {name, google (its Google Maps listing:
    hours, phone, website, menu link, reviews) or null, summary, loved, watch, picks, menu, tips, best_time, known, from_reviews}.
    See spotdetail.py. 503 when the AI is not set up and Google has nothing, 429 for too many."""
    remembered = spotdetail.kept(conn, body.name, body.city)
    if remembered is not None:
        return remembered
    maps = lambda: _within_limit(_find_hits, request, FIND_PER_HOUR)
    spot = body.model_dump()
    if not _within_limit(_spot_hits, request, EXPLORE_SPOTS_PER_HOUR) or not _ai_room(conn, request):
        raise HTTPException(429, {"code": "rate", "message": "Try again in a little while."})
    if ai_content.configured():
        ai_content._count(conn, 1, "chat")
        conn.commit()
    try:
        return spotdetail.detail(conn, spot, allow=maps)
    except spotdetail.NoDetail as err:
        raise HTTPException(503 if "set up" in str(err) else 502, {"code": "upstream", "message": str(err)})


class HeldVisaIn(BaseModel):
    """A visa someone holds: "Schengen" or a country, and the last month it is valid ("2028-12")."""
    zone: Annotated[str, StringConstraints(min_length=1, max_length=60)]
    until: Optional[Annotated[str, StringConstraints(pattern=r"^\d{4}-\d{2}$")]] = None


class RoamPerson(BaseModel):
    home: Optional[Annotated[str, StringConstraints(max_length=80)]] = Field(default=None, alias="from")
    passports: List[Annotated[str, StringConstraints(max_length=60)]] = Field(default_factory=list, max_length=4)
    name: Optional[Annotated[str, StringConstraints(max_length=40)]] = None
    visas: List["HeldVisaIn"] = Field(default_factory=list, max_length=8)


class RoamWorldRequest(BaseModel):
    people: List[RoamPerson] = Field(default_factory=list, max_length=12)
    depart: Optional[date] = None
    nights: int = Field(default=0, ge=0, le=60)


@app.post("/api/roam/world")
def roam_world(body: RoamWorldRequest, conn=Depends(get_conn)):
    """Roam's map: for every country, what the group needs to get in and what flying there costs each person (see roam.py)."""
    return roam.world(conn, [{"from": p.home, "passports": p.passports, "visas": [v.model_dump() for v in p.visas]} for p in body.people],
                      body.depart.isoformat() if body.depart else None, body.nights)


class RoamPlacesRequest(RoamWorldRequest):
    places: List[Annotated[str, StringConstraints(max_length=80)]] = Field(default_factory=list, max_length=40)


class RoamMeetRequest(RoamWorldRequest):
    country: Optional[Annotated[str, StringConstraints(max_length=80)]] = None


class RoamPairRequest(RoamWorldRequest):
    first: Annotated[str, StringConstraints(min_length=1, max_length=80)]


def _roam_people(body):
    return [{"from": p.home, "passports": p.passports, "name": p.name} for p in body.people]


@app.post("/api/roam/places")
def roam_places(body: RoamPlacesRequest, conn=Depends(get_conn)):
    """Prices for the group to a few places (the city dots of a country on Roam): {priced, places: {name: {each, total, people}}}."""
    return roam.place_prices(conn, _roam_people(body), body.places, body.depart.isoformat() if body.depart else None, body.nights)


@app.post("/api/roam/meet")
def roam_meet(body: RoamMeetRequest, conn=Depends(get_conn)):
    """Meet in the middle: the cities where the group gets together for the least (see roam.meet)."""
    try:
        return roam.meet(conn, _roam_people(body), body.depart.isoformat() if body.depart else None, body.nights, body.country)
    except ValueError as err:
        raise HTTPException(400, str(err))


@app.post("/api/roam/pair")
def roam_pair(body: RoamPairRequest, conn=Depends(get_conn)):
    """A second city to combine with a first one (see roam.pair)."""
    try:
        return roam.pair(conn, _roam_people(body), body.first, body.depart.isoformat() if body.depart else None, body.nights)
    except ValueError as err:
        raise HTTPException(400, str(err))


@app.get("/api/explore/shelves")
def explore_shelves(response: Response, limit: int = Query(default=10, ge=1, le=60), conn=Depends(get_conn)):
    """Explore's shelves from the hand-written trips, at once: {month, shelves: {best, beach, city, nature, food, cheap}}. The app asks
    for more than it shows and picks a different few each time it opens."""
    response.headers["Cache-Control"] = "public, max-age=3600"
    return exploretrips.shelves(conn, limit=limit)


class ExplorePlanStop(BaseModel):
    name: Annotated[str, StringConstraints(max_length=60)]
    nights: int = Field(ge=1, le=21)


class ExplorePlanRequest(BaseModel):
    title: Annotated[str, StringConstraints(max_length=60)] = ""
    country: Annotated[str, StringConstraints(max_length=60)] = ""
    summary: Annotated[str, StringConstraints(max_length=240)] = ""
    stops: List[ExplorePlanStop] = Field(min_length=1, max_length=6)
    origin: Optional[Annotated[str, StringConstraints(max_length=80)]] = None


_explore_plan_hits = {}
EXPLORE_PLANS_PER_HOUR = int(os.environ.get("DETOUR_EXPLORE_PLANS_PER_HOUR", "60"))


@app.post("/api/explore/plan")
def explore_plan(body: ExplorePlanRequest, request: Request, conn=Depends(get_conn)):
    """What you'd do each day on a trip found on Explore, written when the trip is opened: {plan: [{days, place, text}]}."""
    if not (ai_content.configured() and _within_limit(_explore_plan_hits, request, EXPLORE_PLANS_PER_HOUR)
            and _ai_room(conn, request)):
        raise HTTPException(503, "Day plans need Detour's AI, which is not available right now. Try again later.")
    ai_content._count(conn, 1, "chat")
    conn.commit()
    try:
        return {"plan": exploretrips.plan_for(body.model_dump(), body.origin)}
    except exploretrips.NoTrips as err:
        raise HTTPException(503, str(err))


class DayFillItem(BaseModel):
    slot: Annotated[str, StringConstraints(max_length=20)] = ""
    name: Annotated[str, StringConstraints(max_length=120)] = ""


class DayFillRequest(BaseModel):
    place: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    country: Annotated[str, StringConstraints(max_length=60)] = ""
    title: Annotated[str, StringConstraints(max_length=120)] = ""
    date: Annotated[str, StringConstraints(max_length=20)] = ""
    slots: List[Literal["Breakfast", "Morning", "Lunch", "Afternoon", "Dinner", "Night"]] = Field(min_length=1, max_length=6)
    day: List[DayFillItem] = Field(default_factory=list, max_length=30)
    avoid: List[Annotated[str, StringConstraints(max_length=120)]] = Field(default_factory=list, max_length=80)


_day_fill_hits = {}
DAY_FILLS_PER_HOUR = int(os.environ.get("DETOUR_DAY_FILLS_PER_HOUR", "60"))


@app.post("/api/day/fill")
def day_fill(body: DayFillRequest, request: Request, conn=Depends(get_conn)):
    """Things to do for a day's empty slots (the trip page's day editor): {items: [{slot, name, kind, area, note, hours}]}."""
    if not (ai_content.configured() and _within_limit(_day_fill_hits, request, DAY_FILLS_PER_HOUR)
            and _ai_room(conn, request)):
        raise HTTPException(503, "Filling the day needs Detour's AI, which is not available right now. Try again later.")
    ai_content._count(conn, 1, "chat")
    conn.commit()
    try:
        return {"items": dayfill.fill(body.model_dump())}
    except dayfill.NoFill as err:
        raise HTTPException(503, str(err))


class AdviceStop(BaseModel):
    name: Annotated[str, StringConstraints(max_length=80)]
    nights: int = Field(default=0, ge=0, le=90)


class AdviceDay(BaseModel):
    title: Annotated[str, StringConstraints(max_length=120)] = ""
    stop: Annotated[str, StringConstraints(max_length=80)] = ""
    items: List[Annotated[str, StringConstraints(max_length=120)]] = Field(default_factory=list, max_length=20)


class AdviceLiked(BaseModel):
    title: Annotated[str, StringConstraints(max_length=120)]
    lines: List[Annotated[str, StringConstraints(max_length=300)]] = Field(default_factory=list, max_length=12)


class AdviceRequest(BaseModel):
    title: Annotated[str, StringConstraints(max_length=120)] = ""
    destination: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    country: Annotated[str, StringConstraints(max_length=60)] = ""
    start: Annotated[str, StringConstraints(max_length=10)] = ""
    end: Annotated[str, StringConstraints(max_length=10)] = ""
    people: int = Field(default=1, ge=1, le=30)
    home: Annotated[str, StringConstraints(max_length=80)] = ""
    stops: List[AdviceStop] = Field(default_factory=list, max_length=12)
    days: List[AdviceDay] = Field(default_factory=list, max_length=30)
    places: List[Annotated[str, StringConstraints(max_length=120)]] = Field(default_factory=list, max_length=80)
    booked: List[Annotated[str, StringConstraints(max_length=120)]] = Field(default_factory=list, max_length=30)
    liked: List[AdviceLiked] = Field(default_factory=list, max_length=15)


class ArrangeThing(BaseModel):
    name: Annotated[str, StringConstraints(min_length=1, max_length=120)]
    place: Annotated[str, StringConstraints(max_length=80)] = ""
    kind: Annotated[str, StringConstraints(max_length=20)] = ""
    note: Annotated[str, StringConstraints(max_length=300)] = ""


class ArrangeRequest(AdviceRequest):
    things: List[ArrangeThing] = Field(min_length=1, max_length=30)


_advice_hits = {}
ADVICE_PER_HOUR = int(os.environ.get("DETOUR_TRIP_ADVICE_PER_HOUR", "30"))


def _advice_allowed(request, conn):
    if not (ai_content.configured() and _within_limit(_advice_hits, request, ADVICE_PER_HOUR)
            and _ai_room(conn, request)):
        raise HTTPException(503, "This needs Detour's AI, which is not available right now. Try again later.")
    ai_content._count(conn, 1, "chat")
    conn.commit()


@app.post("/api/trip/picks")
def trip_picks(body: AdviceRequest, request: Request, conn=Depends(get_conn)):
    """The trip page's Vision board: from what was liked on Explore, the things that fit this trip best.
    {line, picks: [{name, place, kind, part, why}]}"""
    if not (body.liked or body.places):
        raise HTTPException(400, "Like a few things on Explore first.")
    _advice_allowed(request, conn)
    try:
        return tripadvice.picks(body.model_dump())
    except tripadvice.NoAdvice as err:
        raise HTTPException(503, str(err))
    except ValueError as err:
        raise HTTPException(400, str(err))


@app.post("/api/trip/advice")
def trip_advice(body: AdviceRequest, request: Request, conn=Depends(get_conn)):
    """The trip page's For you tab: tips for that place at that time, and things the trip does not have yet.
    {tips: [{kind, title, text}], picks: [{name, place, kind, why}]}"""
    _advice_allowed(request, conn)
    try:
        return tripadvice.advice(body.model_dump())
    except tripadvice.NoAdvice as err:
        raise HTTPException(503, str(err))


@app.post("/api/trip/arrange")
def trip_arrange(body: ArrangeRequest, request: Request, conn=Depends(get_conn)):
    """The Vision board's "Let the AI fit them in": the day and part of the day for each saved thing. {placed: [{n, day, when, why}]}"""
    if not body.days:
        raise HTTPException(400, "Pick the trip's dates first, so it has days.")
    _advice_allowed(request, conn)
    try:
        return tripadvice.arrange(body.model_dump())
    except tripadvice.NoAdvice as err:
        raise HTTPException(503, str(err))
    except ValueError as err:
        raise HTTPException(400, str(err))


class BookingFile(BaseModel):
    type: Literal["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"]
    data: Annotated[str, StringConstraints(min_length=10, max_length=7_000_000)]      # base64: a file of about 5 MB


class BookingTrip(BaseModel):
    destination: Annotated[str, StringConstraints(max_length=80)] = ""
    start: Annotated[str, StringConstraints(max_length=10)] = ""
    end: Annotated[str, StringConstraints(max_length=10)] = ""


class BookingReadRequest(BaseModel):
    text: Annotated[str, StringConstraints(max_length=30000)] = ""
    files: List[BookingFile] = Field(default_factory=list, max_length=4)
    trip: BookingTrip = Field(default_factory=BookingTrip)


_booking_read_hits = {}
BOOKING_READS_PER_HOUR = int(os.environ.get("DETOUR_BOOKING_READS_PER_HOUR", "30"))


@app.post("/api/bookings/read")
def bookings_read(body: BookingReadRequest, request: Request, conn=Depends(get_conn)):
    """The bookings in a confirmation the traveller pasted or attached (email text, a PDF, a screenshot), for the trip's Bookings
    tab to show before anything is kept: {bookings: [{kind, title, from, to, date, time, until, code, price, currency, who, address,
    legs: [{dir, date, flightNo, from, to, dep, arr}], note}]}. Nothing is stored here."""
    if sum(len(f.data) for f in body.files) > 14_000_000:
        raise HTTPException(413, "Those files are too big together. Add one at a time.")
    if not (body.text.strip() or body.files):
        raise HTTPException(400, "Paste the confirmation or add a file.")
    if not (ai_content.configured() and _within_limit(_booking_read_hits, request, BOOKING_READS_PER_HOUR)
            and _ai_room(conn, request)):
        raise HTTPException(503, "Reading bookings needs Detour's AI, which is not available right now. Add it by hand for now.")
    ai_content._count(conn, 1, "chat")
    conn.commit()
    try:
        found = bookingread.read(body.text, [f.model_dump() for f in body.files], body.trip.model_dump())
    except bookingread.NoRead as err:
        raise HTTPException(503, str(err))
    except ValueError as err:
        raise HTTPException(400, str(err))
    return {"bookings": found}


class ScreenAction(BaseModel):
    name: Annotated[str, StringConstraints(min_length=1, max_length=40)]
    does: Annotated[str, StringConstraints(max_length=300)] = ""
    args: Annotated[str, StringConstraints(max_length=300)] = ""


class ScreenTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: Annotated[str, StringConstraints(max_length=2000)]


class ScreenAskRequest(BaseModel):
    screen: Annotated[str, StringConstraints(min_length=1, max_length=40)]
    about: Annotated[str, StringConstraints(max_length=400)] = ""
    state: Any = None
    actions: List[ScreenAction] = Field(default_factory=list, max_length=30)
    history: List[ScreenTurn] = Field(default_factory=list, max_length=16)
    text: Annotated[str, StringConstraints(min_length=1, max_length=1500)]
    today: Annotated[str, StringConstraints(max_length=20)] = ""


@app.post("/api/screen/ask")
def screen_ask(body: ScreenAskRequest, request: Request, conn=Depends(get_conn)):
    """The AI bar on any screen of the new app: {say, actions: [{name, args}]}, actions only among those the screen offered (see
    screenai.py). Errors carry detail.code: not_configured (503), rate or budget (429), upstream (502), bad_request (400)."""
    if len(json.dumps(body.state, default=str)) > screenai.MAX_STATE:
        raise HTTPException(400, {"code": "bad_request", "message": "There is too much on this screen to send."})
    if not ai_content.configured():
        raise HTTPException(503, {"code": "not_configured", "message": "The AI is not set up on this server yet."})
    if not _chat_allowed(request):
        raise HTTPException(429, {"code": "rate", "message": "That is a lot of questions. Try again in a little while."})
    if not _ai_room(conn, request):
        raise HTTPException(429, {"code": "budget", "message": "The AI has had its questions for today. Try again tomorrow."})
    ai_content._count(conn, 1, "chat")
    conn.commit()
    try:
        return screenai.ask(body.screen, body.about, body.state, [a.model_dump() for a in body.actions],
                            [t.model_dump() for t in body.history], body.text, today=body.today)
    except screenai.NoAnswer as err:
        raise HTTPException(502, {"code": "upstream", "message": str(err)})


_brief_hits = {}


@app.get("/api/activity/brief")
def activity_brief(request: Request, name: str = Query(..., min_length=1, max_length=100), city: str = Query(..., min_length=1, max_length=80),
                   country: str = Query("", max_length=60), kind: str = Query("", max_length=20), area: str = Query("", max_length=60),
                   note: str = Query("", max_length=240), conn=Depends(get_conn)):
    """The page about one thing to do: {about, highlights, tips, how_long, best_time, cost, good_for, nearby} (screenai.brief)."""
    if not ai_content.configured():
        raise HTTPException(503, {"code": "not_configured", "message": "The AI is not set up on this server yet."})
    if not _within_limit(_brief_hits, request, 120) or not _ai_room(conn, request):
        raise HTTPException(429, {"code": "rate", "message": "Try again in a little while."})
    ai_content._count(conn, 1, "chat")
    conn.commit()
    try:
        return screenai.brief(name, city, country, kind, area, note)
    except screenai.NoAnswer as err:
        raise HTTPException(502, {"code": "upstream", "message": str(err)})


class TripIdeasRequest(BaseModel):
    messages: List[TripIdeasMessage] = Field(default_factory=list, max_length=16)
    months: List[int] = Field(default_factory=list, max_length=12)
    start: Optional[date] = None
    end: Optional[date] = None
    origins: List[Annotated[str, StringConstraints(max_length=80)]] = Field(default_factory=list, max_length=12)
    people: int = Field(default=1, ge=1, le=30)
    ideas_now: bool = False
    exclude: List[Annotated[str, StringConstraints(max_length=60)]] = Field(default_factory=list, max_length=40)
    names: List[Annotated[str, StringConstraints(max_length=40)]] = Field(default_factory=list, max_length=12)
    occasion: Optional[Annotated[str, StringConstraints(max_length=60)]] = None


_ideas_hits = {}
TRIP_IDEAS_PER_HOUR = int(os.environ.get("DETOUR_TRIP_IDEAS_PER_HOUR", "60"))


@app.post("/api/trip-ideas")
def trip_ideas(body: TripIdeasRequest, request: Request, conn=Depends(get_conn)):
    """Finding a destination (the v2 app): one more question with answers to tap, or a few destinations with why each fits
    (server/tripideas.py). The model leads when it is set up and the budget allows; a scripted version answers otherwise."""
    use_ai = ai_content.configured() and _within_limit(_ideas_hits, request, TRIP_IDEAS_PER_HOUR) \
        and _ai_room(conn, request)
    if use_ai:
        ai_content._count(conn, 1, "chat")
        conn.commit()
    raw = body.model_dump()
    raw["start"] = body.start.isoformat() if body.start else None
    raw["end"] = body.end.isoformat() if body.end else None
    try:
        return tripideas.reply(conn, raw, use_ai=use_ai)
    except ValueError as err:
        raise HTTPException(400, str(err))


class LinkPlacesRequest(BaseModel):
    url: Annotated[str, StringConstraints(min_length=4, max_length=600)]
    cities: List[Annotated[str, StringConstraints(max_length=80)]] = Field(default_factory=list, max_length=8)


_link_hits = {}
LINK_PER_HOUR = int(os.environ.get("DETOUR_LINK_READS_PER_HOUR", "40"))


@app.post("/api/link/places")
def link_places(body: LinkPlacesRequest, request: Request, conn=Depends(get_conn)):
    """The places in a pasted link (a TikTok, YouTube, Instagram, Google Maps or any web page), for a trip's Places in the v2 app
    (server/linkread.py): {source, title, text, author, url, places: [{name, area, note}], by_ai}. Errors: 400 with what is wrong
    with the link, 429 for too many."""
    if not _within_limit(_link_hits, request, LINK_PER_HOUR):
        raise HTTPException(429, "That is a lot of links. Try again in a little while.")
    use_ai = ai_content.configured() and _ai_room(conn, request)
    if use_ai:
        ai_content._count(conn, 1, "chat")
        conn.commit()
    try:
        return linkread.reply(body.url, body.cities, use_ai=use_ai)
    except linkread.LinkError as err:
        raise HTTPException(400, err.message)


class LinkPreviewRequest(BaseModel):
    url: Annotated[str, StringConstraints(min_length=4, max_length=600)]
    fresh: bool = False          # the kept picture no longer loads (a TikTok cover's address expires): read the link again


_preview_hits = {}
PREVIEW_PER_HOUR = int(os.environ.get("DETOUR_LINK_PREVIEWS_PER_HOUR", "80"))


@app.post("/api/link/preview")
def link_preview(body: LinkPreviewRequest, request: Request, conn=Depends(get_conn)):
    """How a saved link looks on its card (the Vision board): {source, title, author, image, video, url}, the post's own picture
    when it has one. No model. Kept 30 days. Errors: 400 with what is wrong with the link, 429 for too many."""
    key = "link|" + body.url.strip()[:560]
    now = datetime.now(timezone.utc)
    row = None if body.fresh else conn.execute("SELECT payload, fetched_at FROM place_cache WHERE key = ?", (key,)).fetchone()
    if row:
        try:
            if now - datetime.fromisoformat(row["fetched_at"]) < timedelta(days=30):
                return json.loads(row["payload"])
        except ValueError:
            pass
    if not _within_limit(_preview_hits, request, PREVIEW_PER_HOUR):
        raise HTTPException(429, "That is a lot of links. Try again in a little while.")
    try:
        answer = linkread.preview(body.url)
    except linkread.LinkError as err:
        raise HTTPException(400, err.message)
    finder._keep(conn, key, answer, now)
    return answer


_photo_hits = {}
PHOTOS_PER_HOUR = int(os.environ.get("DETOUR_PLACE_PHOTOS_PER_HOUR", "60"))


@app.get("/api/find/photo")
def find_photo(request: Request, name: str = Query(min_length=2, max_length=100), city: str = Query(default="", max_length=80),
               lat: Optional[float] = Query(default=None, ge=-90, le=90), lon: Optional[float] = Query(default=None, ge=-180, le=180),
               conn=Depends(get_conn)):
    """The photo of one saved place from its Google Maps listing (through SerpApi): {photo, name, maps_url, cached}, photo ""
    when Google has none that fits. Kept 90 days; new ones are capped each month (see places.py)."""
    centre = (lat, lon) if lat is not None and lon is not None else None
    try:
        return finder.photo(conn, name, city, centre, allow=lambda: _within_limit(_photo_hits, request, PHOTOS_PER_HOUR))
    except finder.Refused as err:
        raise HTTPException(429, {"code": "rate", "message": err.message})
    except live.LiveError as err:
        status = 503 if err.code == "not_configured" else 429 if err.code == "budget" else 502
        raise HTTPException(status, {"code": err.code, "message": err.message})


@app.get("/api/dashboard/catalogue")
def dashboard_catalogue():
    """Every kind of card the dashboard can draw, with the settings each takes (server/dashcards.py)."""
    return {"cards": dashcards.CATALOGUE}


class DashCardRequest(BaseModel):
    text: str = Field(min_length=1, max_length=400)
    home: Optional[str] = Field(default=None, max_length=80)


_dash_hits = {}
DASH_CARD_PER_HOUR = int(os.environ.get("DETOUR_DASH_CARD_PER_HOUR", "60"))


@app.post("/api/dashboard/card")
def dashboard_card(body: DashCardRequest, request: Request, conn=Depends(get_conn)):
    """A dashboard card from a sentence typed in the AI bar: {card: {kind, title, params} or null, say, by_ai}. card is null when
    the sentence does not ask for a card (the page then lets the usual helper answer)."""
    use_ai = ai_content.configured() and _within_limit(_dash_hits, request, DASH_CARD_PER_HOUR) \
        and _ai_room(conn, request)
    if use_ai:
        ai_content._count(conn, 1, "chat")
        conn.commit()
    return dashcards.make(conn, body.text, body.home, use_ai=use_ai)


_dash_dates_hits = {}
DASH_DATES_PER_HOUR = int(os.environ.get("DETOUR_DASH_DATES_PER_HOUR", "20"))


@app.get("/api/dashboard/cheapest-dates")
def dashboard_cheapest_dates(request: Request, origin: str = Query(max_length=80), destination: str = Query(max_length=80),
                             nights: int = Query(default=3, ge=1, le=21), weekend: bool = False,
                             months: int = Query(default=3, ge=1, le=11), live: bool = True, conn=Depends(get_conn)):
    """The cheapest dates on one route for the dashboard's cheapest_dates card: live searches over a spread of dates when live
    prices are set up (a few per visitor an hour), else the usual fare for the route marked as an estimate."""
    use_live = live and _within_limit(_dash_dates_hits, request, DASH_DATES_PER_HOUR)
    try:
        return dashcards.cheapest_dates(conn, origin, destination, nights, weekend, months, use_live=use_live)
    except ValueError as err:
        raise HTTPException(400, str(err))


class RouteCheckRequest(BaseModel):
    origin: Optional[str] = Field(default=None, max_length=80)
    routes: List[List[Annotated[str, StringConstraints(max_length=80)]]] = Field(max_length=16)


_route_hits = {}   # client address -> times of its recent route checks
ROUTE_CHECK_PER_HOUR = int(os.environ.get("DETOUR_ROUTE_CHECK_PER_HOUR", "60"))


@app.post("/api/plan/route-check")
def route_check(body: RouteCheckRequest, request: Request, conn=Depends(get_conn)):
    """A second look at Plan my trip's multi-stop routes: distance rules always, and the AI when it is set up and today's
    helper budget allows. Returns {checked_by_ai, verdicts: [{ok, reason}]}, one verdict per route."""
    use_ai = ai_content.configured() and _within_limit(_route_hits, request, ROUTE_CHECK_PER_HOUR) \
        and _ai_room(conn, request)
    if use_ai:
        ai_content._count(conn, 1, "chat")
        conn.commit()
    return routecheck.review(conn, body.origin, body.routes, use_ai=use_ai)


class ItineraryChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=itinerary_chat.MAX_TEXT)


class ItineraryChatRequest(BaseModel):
    document: dict
    messages: List[ItineraryChatTurn] = Field(min_length=1, max_length=40)
    day: Optional[int] = Field(default=None, ge=1, le=30)      # the day open on screen, counted from 1; none on the overview


_itin_hits = {}   # client address -> times of its recent itinerary messages
ITIN_PER_HOUR = int(os.environ.get("DETOUR_AI_ITIN_PER_HOUR", "40"))
ITIN_DAILY_LIMIT = int(os.environ.get("DETOUR_AI_ITIN_DAILY_LIMIT", "300"))


def _itin_allowed(request: Request) -> bool:
    forwarded = request.headers.get("x-forwarded-for", "")
    who = forwarded.split(",")[0].strip() or (request.client.host if request.client else "unknown")
    now = time.time()
    recent = [t for t in _itin_hits.get(who, []) if now - t < 3600]
    allowed = len(recent) < ITIN_PER_HOUR
    if allowed:
        recent.append(now)
    _itin_hits[who] = recent
    return allowed


@app.post("/api/itinerary/chat")
def itinerary_chat_reply(body: ItineraryChatRequest, request: Request, conn=Depends(get_conn)):
    """The conversation about the itinerary on screen. The page sends the itinerary (the server keeps nothing), what has been said and
    the open day; the model asks a short question or proposes changes. Returns {say, suggestions, proposal}, where a proposal is
    {summary, ops} and each op was checked against that itinerary (see itinerary_chat.py). Nothing is changed here: the person applies
    a proposal on the page. Errors carry detail.code: not_configured (503), rate or budget (429), upstream (502), bad_request (400)."""
    if len(json.dumps(body.document)) > 400_000:
        raise HTTPException(400, {"code": "bad_request", "message": "That itinerary is too big."})
    if not ai_content.configured():
        raise HTTPException(503, {"code": "not_configured", "message": "The AI is not set up on this server yet."})
    if not _itin_allowed(request):
        raise HTTPException(429, {"code": "rate", "message": "That is a lot of messages. Try again in a little while."})
    if ai_content._used_today(conn, "itinerary") >= ITIN_DAILY_LIMIT:
        raise HTTPException(429, {"code": "budget", "message": "The itinerary AI has had its messages for today. You can still change the itinerary by hand."})
    try:
        # checked before it is counted, so a broken request does not use up a message
        itinerary_doc.clean_document(body.document)
        itinerary_chat.history([m.model_dump() for m in body.messages])
    except ValueError as err:
        raise HTTPException(400, {"code": "bad_request", "message": str(err)})
    ai_content._count(conn, 1, "itinerary")      # counted when asked, so a failing request cannot be retried without limit
    conn.commit()
    try:
        return itinerary_chat.reply(body.document, [m.model_dump() for m in body.messages], body.day)
    except ValueError as err:
        raise HTTPException(400, {"code": "bad_request", "message": str(err)})
    except ai_content.NotConfigured as err:
        raise HTTPException(503, {"code": err.code, "message": err.message})
    except ai_content.AiError as err:
        raise HTTPException(502, {"code": err.code, "message": err.message})


class PlannerTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=planner.MAX_TEXT)
    shown: List[Annotated[str, StringConstraints(max_length=300)]] = Field(default_factory=list, max_length=4)   # the cards under an answer, in words


class PlannerTraveller(BaseModel):
    name: Optional[str] = Field(default=None, max_length=40)
    origin: Optional[str] = Field(default="", max_length=60)
    passports: List[Annotated[str, StringConstraints(max_length=60)]] = Field(default_factory=list, max_length=4)
    you: bool = False                      # the person using the app: "me" in the conversation


class PlannerRequest(BaseModel):
    messages: List[PlannerTurn] = Field(min_length=1, max_length=40)
    travellers: List[PlannerTraveller] = Field(default_factory=list, max_length=planner.MAX_TRAVELLERS)
    itineraries: List[dict] = Field(default_factory=list, max_length=planner.MAX_ITINERARIES)     # the saved itineraries (newest first) the chat may change
    units: Optional[dict] = None     # {"temp": "C" | "F", "dist": "km" | "mi"}: how the person reads temperatures and distances


_planner_hits = {}   # client address -> times of its recent planner messages
PLANNER_PER_HOUR = int(os.environ.get("DETOUR_AI_PLANNER_PER_HOUR", "20"))
PLANNER_DAILY_LIMIT = int(os.environ.get("DETOUR_AI_PLANNER_DAILY_LIMIT", "150"))


def _planner_allowed(request: Request) -> bool:
    forwarded = request.headers.get("x-forwarded-for", "")
    who = forwarded.split(",")[0].strip() or (request.client.host if request.client else "unknown")
    now = time.time()
    recent = [t for t in _planner_hits.get(who, []) if now - t < 3600]
    allowed = len(recent) < PLANNER_PER_HOUR
    if allowed:
        recent.append(now)
    _planner_hits[who] = recent
    return allowed


@app.get("/api/holidays")
def public_holidays(country: str = Query(..., min_length=2, max_length=60), months: int = Query(12, ge=1, le=24), limit: int = Query(8, ge=1, le=20),
                    conn=Depends(get_conn)):
    """The next public holidays of a country (its name or ISO code), from the holidays table (see publicdays.py), which refreshes itself when a
    country is asked about and its stored year is older than DETOUR_HOLIDAYS_REFRESH_DAYS. {country, code, holidays: [{start, end, name,
    estimated}], source, updated}; `estimated` is true for a date that follows the moon and is not confirmed. 404 when nothing is known."""
    code = country.strip().upper() if re.fullmatch(r"[A-Za-z]{2}", country.strip()) else publicdays.country_in(conn, country)
    if not code or not conn.execute("SELECT 1 FROM countries WHERE code = ?", (code,)).fetchone():
        raise HTTPException(404, "Unknown country.")
    got = publicdays.upcoming(conn, code, months=months, limit=limit)
    if got is None:
        raise HTTPException(404, "No public holiday dates for that country.")
    return {"country": publicdays.country_name(conn, code), "code": code, **got}


@app.post("/api/planner/chat")
def planner_reply(body: PlannerRequest, request: Request, conn=Depends(get_conn)):
    """The AI planner chat. The page sends the conversation and the travellers (the server keeps nothing). The model may use Detour's own
    read-only tools (cached fares, visa table, stopovers); the answer is {say, cards}, where every card was built from a tool's result,
    never from the model's words (see planner.py). Errors carry detail.code: not_configured (503), rate or budget (429), upstream (502),
    bad_request (400)."""
    if not ai_content.configured():
        raise HTTPException(503, {"code": "not_configured", "message": "The AI planner is not set up on this server yet."})
    if not _planner_allowed(request):
        raise HTTPException(429, {"code": "rate", "message": "That is a lot of messages. Try again in a little while."})
    if ai_content._used_today(conn, "planner") >= PLANNER_DAILY_LIMIT:
        raise HTTPException(429, {"code": "budget", "message": "The AI planner has had its messages for today. You can still plan with the other tools."})
    messages = [m.model_dump() for m in body.messages]
    travellers = [t.model_dump() for t in body.travellers]
    if len(json.dumps(body.itineraries)) > 900_000:
        raise HTTPException(400, {"code": "bad_request", "message": "Those itineraries are too big."})
    try:
        # checked before it is counted, so a broken request does not use up a message
        planner.history(messages)
        planner.clean_travellers(travellers)
    except ValueError as err:
        raise HTTPException(400, {"code": "bad_request", "message": str(err)})
    ai_content._count(conn, 1, "planner")      # counted when asked, so a failing request cannot be retried without limit
    conn.commit()
    try:
        return planner.reply(conn, messages, travellers, itineraries=body.itineraries, **({"units": body.units} if body.units else {}))
    except ValueError as err:
        raise HTTPException(400, {"code": "bad_request", "message": str(err)})
    except ai_content.NotConfigured as err:
        raise HTTPException(503, {"code": err.code, "message": err.message})
    except ai_content.AiError as err:
        raise HTTPException(502, {"code": err.code, "message": err.message})


_live_hits = {}   # client address -> times of its recent live searches
LIVE_PER_HOUR = 20


def _live_allowed(request: Request) -> bool:
    """A visitor may ask for at most LIVE_PER_HOUR live searches an hour, so nobody can drain the monthly budget."""
    forwarded = request.headers.get("x-forwarded-for", "")
    who = forwarded.split(",")[0].strip() or (request.client.host if request.client else "unknown")
    now = time.time()
    recent = [t for t in _live_hits.get(who, []) if now - t < 3600]
    if len(recent) >= LIVE_PER_HOUR:
        _live_hits[who] = recent
        return False
    recent.append(now)
    _live_hits[who] = recent
    return True


@app.get("/api/flights/live")
def live_flights(request: Request, origin: str, destination: str, depart: str,
                 ret: Optional[str] = Query(default=None, alias="return"),
                 adults: int = Query(default=1, ge=1, le=9),
                 return_from: Optional[int] = Query(default=None, ge=0, le=23),
                 return_to: Optional[int] = Query(default=None, ge=1, le=24), conn=Depends(get_conn)):
    """Real flights and prices for one route and dates (Google Flights through SerpApi), for ONE adult, in euros.
    `return_from`/`return_to` (whole hours) keep only round trips whose flight back leaves in those hours.
    A return date makes it a round trip: the price is for both ways and the flights listed are the outbound ones.
    `adults` only changes the Google Flights link of each option (the prices are always for one adult)."""
    try:
        start = date.fromisoformat(depart)
        end = date.fromisoformat(ret) if ret else None
    except ValueError:
        raise HTTPException(400, {"code": "bad_dates", "message": "Dates must look like 2026-12-23."})
    if start < date.today() or (end is not None and end <= start):
        raise HTTPException(400, {"code": "bad_dates", "message": "Pick a departure in the future, and a return after it."})
    try:
        a, b = optimizer._place(conn, origin), optimizer._place(conn, destination)
    except ValueError as err:
        raise HTTPException(400, {"code": "unknown_place", "message": str(err)})
    codes = place_code(a), place_code(b)
    if not all(codes) or codes[0] == codes[1]:
        raise HTTPException(400, {"code": "unknown_place", "message": "There is no flight to look up between those two places."})
    if not live.configured():
        raise HTTPException(503, {"code": "not_configured", "message": "Live prices are not set up on this server yet."})
    if not _live_allowed(request):
        raise HTTPException(429, {"code": "rate", "message": "Too many live searches from here. Try again in a while."})
    try:
        hours = None
        if end is not None and (return_from is not None or return_to is not None):
            low, high = return_from or 0, return_to or 24
            if low >= high:
                raise HTTPException(400, {"code": "bad_dates", "message": "The return hours must start before they end."})
            hours = (low, high)
        found = live.search(conn, airports.place_airports(conn, a), airports.place_airports(conn, b), start, end,
                            return_hours=hours)
    except live.OverBudget as err:
        raise HTTPException(429, {"code": err.code, "message": err.message})
    except live.LiveError as err:
        raise HTTPException(503 if err.code == "not_configured" else 502, {"code": err.code, "message": err.message})
    options = [{**o, "google_url": gflights.option_url(o, start, end, adults) or found.get("google_url")}
               for o in found["options"]]
    return {"source": "live", "currency": "EUR", "per": "adult", "depart": start.isoformat(),
            "return": end.isoformat() if end else None, **{**found, "options": options}}


# Airlines people often write by name ("Emirates 201") rather than by code ("EK 201")
AIRLINE_NAMES = {
    "EMIRATES": "EK", "ROYALJORDANIAN": "RJ", "QATARAIRWAYS": "QR", "QATAR": "QR", "ETIHAD": "EY", "ETIHADAIRWAYS": "EY",
    "TURKISHAIRLINES": "TK", "TURKISH": "TK", "PEGASUS": "PC", "FLYDUBAI": "FZ", "AIRARABIA": "G9", "SAUDIA": "SV",
    "GULFAIR": "GF", "OMANAIR": "WY", "EGYPTAIR": "MS", "MIDDLEEASTAIRLINES": "ME", "MEA": "ME", "ROYALAIRMAROC": "AT",
    "LUFTHANSA": "LH", "AIRFRANCE": "AF", "KLM": "KL", "BRITISHAIRWAYS": "BA", "IBERIA": "IB", "VUELING": "VY",
    "RYANAIR": "FR", "EASYJET": "U2", "WIZZAIR": "W6", "WIZZ": "W6", "TAP": "TP", "TAPAIRPORTUGAL": "TP", "ITA": "AZ",
    "ITAAIRWAYS": "AZ", "SWISS": "LX", "AUSTRIAN": "OS", "AEGEAN": "A3", "SAS": "SK", "FINNAIR": "AY", "AIREUROPA": "UX",
    "UNITED": "UA", "DELTA": "DL", "AMERICAN": "AA", "AMERICANAIRLINES": "AA", "AIRCANADA": "AC", "AIRINDIA": "AI",
    "SINGAPOREAIRLINES": "SQ", "CATHAYPACIFIC": "CX", "QANTAS": "QF", "JAL": "JL", "ANA": "NH", "KOREANAIR": "KE",
    "UAE": "EK", "RJA": "RJ", "QTR": "QR", "ETD": "EY", "THY": "TK", "SVA": "SV",   # the codes on boarding passes and trackers
}


def _flight_no(text):
    """TP 1023 -> TP1023; Emirates 201 -> EK201."""
    raw = re.sub(r"[^A-Z0-9]", "", (text or "").upper())
    m = re.match(r"^([A-Z]{3,})(\d{1,4})$", raw)
    if m and m.group(1) in AIRLINE_NAMES:
        return AIRLINE_NAMES[m.group(1)] + m.group(2)
    return raw


def _parts(text):
    m = re.match(r"^([A-Z0-9]{2})0*(\d{1,4})$", _flight_no(text))
    return m.groups() if m else None


def _same_flight(a, b):
    """TP 1023, TP1023 and TP01023 are the same flight."""
    m1, m2 = _parts(a), _parts(b)
    return bool(m1 and m2 and m1 == m2)


def _squash(text):
    return re.sub(r"[^A-Z0-9]", "", (text or "").upper())


def _want(text):
    """What a traveller typed for one flight: its airline code, or the airline's name, or neither, and the number.
    "EK 201", "Emirates 201", "emirates201", "Royal Jordanian 112" and a bare "201" all work."""
    code = _parts(text)
    if code:
        return {"code": code[0], "name": None, "digits": code[1]}
    m = re.match(r"^(.*?)0*(\d{1,4})$", _squash(text))
    if not m:
        return None
    name = m.group(1) or None
    if name and len(name) == 2:
        return {"code": name, "name": None, "digits": m.group(2)}
    return {"code": None, "name": name, "digits": m.group(2)}


def _is_flight(want, seg):
    """Whether one flight of an option is the flight wanted: the same number, by the same airline when one was named
    (by its code, or by its name as the airline is called in the results)."""
    got = _parts(seg["number"])
    if not want or not got or got[1] != want["digits"]:
        return False
    if want["code"]:
        return got[0] == want["code"]
    if want["name"]:
        called = _squash(seg.get("airline"))
        return bool(called) and (called.startswith(want["name"]) or want["name"].startswith(called))
    return True


def _best_match(options, wanted):
    """The option holding the most of the flights wanted (fewer flights wins a tie), and how many it holds."""
    wants = [_want(w) for w in wanted]
    best, score = None, 0
    for o in options:
        hits = sum(1 for w in wants if any(_is_flight(w, s) for s in o["segments"]))
        if hits > score or (hits == score and best and hits and len(o["segments"]) < len(best["segments"])):
            best, score = o, hits
    return best, score


def _carriers(wanted, options):
    """The airline codes of the flights wanted, for a second search with only their flights: as typed, or, for an airline
    given by name, the code its flights carry in the results already found."""
    codes = []
    for w in map(_want, wanted):
        if not w:
            continue
        if w["code"]:
            codes.append(w["code"])
        elif w["name"]:
            for o in options:
                for s in o["segments"]:
                    called, got = _squash(s.get("airline")), _parts(s["number"])
                    if got and called and (called.startswith(w["name"]) or w["name"].startswith(called)):
                        codes.append(got[0])
    return ",".join(dict.fromkeys(codes))


@app.get("/api/flights/lookup")
def flight_lookup(request: Request, origin: str, destination: str, date_: str = Query(alias="date"),
                  numbers: str = Query(min_length=2, max_length=80), conn=Depends(get_conn)):
    """A booked flight looked up by its number (or numbers, comma separated, for a connection) on its date, on the route from the
    traveller's city to the trip: the airline and its logo, each flight's airports and times, and how long each stop is. Found in the
    day's flights on that route (Google Flights through SerpApi): {found, segments: [...], minutes} or {found: false}.
    The whole list is searched, not only the first options shown; when the flight is not there, once more with only its airline's
    flights (a connection on a big carrier can be far down a list led by cheaper and direct flights). A flight can be given as
    "EK 201", by the airline's name ("Emirates 201") or by its number alone ("201")."""
    wanted = [n for n in (x.strip() for x in numbers.split(",")) if n][:4]
    if not wanted:
        raise HTTPException(400, {"code": "bad_request", "message": "Give a flight number."})
    try:
        day = date.fromisoformat(date_)
        a, b = optimizer._place(conn, origin), optimizer._place(conn, destination)
    except ValueError as err:
        raise HTTPException(400, {"code": "bad_request", "message": str(err)})
    if not live.configured():
        raise HTTPException(503, {"code": "not_configured", "message": "Looking up flights is not set up on this server yet."})
    if not _live_allowed(request):
        raise HTTPException(429, {"code": "rate", "message": "Too many flight searches from here. Try again in a while."})
    here, there = airports.place_airports(conn, a), airports.place_airports(conn, b)
    best, score, seen = None, 0, []
    for second in (False, True):
        only = _carriers(wanted, seen) if second else None
        if second and (not only or score == len(wanted)):
            break
        try:
            found = live.search(conn, here, there, day, None, airlines=only)
        except live.OverBudget as err:
            if best:
                break
            raise HTTPException(429, {"code": err.code, "message": err.message})
        except live.LiveError as err:
            raise HTTPException(503 if err.code == "not_configured" else 502, {"code": err.code, "message": err.message})
        seen = found["options"] + found.get("more", [])
        option, hits = _best_match(seen, wanted)
        if hits > score:
            best, score = option, hits
    if not best:
        return {"found": False}
    return {"found": True, "matched": score, "minutes": best["minutes"], "segments": best["segments"], "details": best["details"]}


def _client_of(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    return forwarded.split(",")[0].strip() or (request.client.host if request.client else "unknown")


def _within_limit(hits: dict, request: Request, per_hour: int) -> bool:
    """True when this visitor has made fewer than `per_hour` requests of this kind in the last hour (and counts this one)."""
    who, now = _client_of(request), time.time()
    recent = [t for t in hits.get(who, []) if now - t < 3600]
    allowed = len(recent) < per_hour
    if allowed:
        recent.append(now)
    hits[who] = recent
    return allowed


_geo_hits = {}   # client address -> times of its recent place look-ups
GEO_PER_HOUR = int(os.environ.get("DETOUR_GEO_PER_HOUR", "400"))


@app.get("/api/geocode")
def geocode(request: Request, q: str = Query(min_length=2, max_length=160), lat: float = Query(ge=-90, le=90),
            lon: float = Query(ge=-180, le=180), wide: bool = False, conn=Depends(get_conn)):
    """Where one place is, near a city centre (lat, lon): {found, lat, lon, cached}. Answers are kept in the database, and
    OpenStreetMap is asked at most once a second for the whole site (see geo.py). `wide` is for a day trip. Errors carry
    detail.code: rate (429), busy (503), upstream (502)."""
    if not _within_limit(_geo_hits, request, GEO_PER_HOUR):
        raise HTTPException(429, {"code": "rate", "message": "That is a lot of map look-ups. Try again in a little while."})
    try:
        return geo.lookup(conn, q, (lat, lon), wide)
    except geo.GeoError as err:
        raise HTTPException(503 if err.code == "busy" else 502, {"code": err.code, "message": err.message})


def tile_config():
    """The map tiles the page should draw: the provider named in DETOUR_TILE_URL (a template with {z}/{x}/{y}, and {key} for
    DETOUR_TILE_KEY), or None, which means OpenStreetMap's own tiles. OpenStreetMap's tile servers are for light use; a site
    with real traffic should name a provider here (MapTiler, Stadia Maps, Thunderforest and the like have free plans)."""
    url = os.environ.get("DETOUR_TILE_URL", "").strip()
    key = os.environ.get("DETOUR_TILE_KEY", "").strip()
    if "{key}" in url:
        if not key:
            return None
        url = url.replace("{key}", key)
    if not url.startswith("https://") or not all(part in url for part in ("{z}", "{x}", "{y}")):
        return None
    attribution = os.environ.get("DETOUR_TILE_ATTRIBUTION", "").replace("<", "").replace(">", "").strip()
    try:
        zoom = max(5, min(20, int(os.environ.get("DETOUR_TILE_MAX_ZOOM", "19"))))
    except ValueError:
        zoom = 19
    return {"url": url, "attribution": attribution or "© OpenStreetMap contributors", "max_zoom": zoom}


@app.get("/api/map/config")
def map_config():
    """What the maps need to know: {tiles: {url, attribution, max_zoom} or null (use OpenStreetMap's)} for the itinerary map,
    and carto_key: the CARTO basemaps key (DETOUR_CARTO_KEY) the v2 app's maps add to CARTO's tiles, or null (it then uses
    tiles that need no key). CARTO's raster tiles draw "API key required" without one; a key is free from carto.com/basemaps.
    Like any tile key it is visible to whoever opens a map."""
    return {"tiles": tile_config(), "carto_key": os.environ.get("DETOUR_CARTO_KEY", "").strip() or None}


_find_hits = {}   # client address -> times of its recent restaurant and hotel searches that went out to SerpApi
FIND_PER_HOUR = int(os.environ.get("DETOUR_PLACES_PER_HOUR", "12"))


def _find(conn, request, run):
    """Runs a restaurant or hotel search and turns what can go wrong into the page's errors. The answer says how many of the
    month's searches are left. Errors carry detail.code: not_configured (503), budget or rate (429), bad_dates (400), upstream (502)."""
    try:
        answer = run(lambda: _within_limit(_find_hits, request, FIND_PER_HOUR))
    except finder.Refused as err:
        raise HTTPException(429, {"code": "rate", "message": err.message})
    except ValueError as err:
        raise HTTPException(400, {"code": "bad_dates", "message": str(err)})
    except live.LiveError as err:
        status = 503 if err.code == "not_configured" else 429 if err.code == "budget" else 502
        raise HTTPException(status, {"code": err.code, "message": err.message})
    return {**answer, "searches_left": finder.budget(conn)["left"]}


@app.get("/api/find/restaurants")
def find_restaurants(request: Request, city: str = Query(min_length=2, max_length=80), lat: float = Query(ge=-90, le=90),
                     lon: float = Query(ge=-180, le=180), q: str = Query(default="", max_length=80), conn=Depends(get_conn)):
    """Real restaurants near a city centre from Google Maps (through SerpApi), for what was typed or just "restaurants":
    {results: [{name, category, address, rating, reviews, price, snippet, lat, lon, maps_url}], fetched_at, cached, searches_left}.
    Kept 21 days; a search that is not kept uses one of the month's SerpApi searches (see places.py)."""
    return _find(conn, request, lambda allow: finder.restaurants(conn, city, (lat, lon), q, allow=allow))


@app.get("/api/find/hotels")
def find_hotels(request: Request, city: str = Query(min_length=2, max_length=80), lat: float = Query(ge=-90, le=90),
                lon: float = Query(ge=-180, le=180), checkin: date = Query(), checkout: date = Query(),
                adults: int = Query(default=2, ge=1, le=9), q: str = Query(default="", max_length=80),
                currency: str = Query(default="EUR", min_length=3, max_length=3), conn=Depends(get_conn)):
    """Real hotels for a city and dates from Google Hotels (through SerpApi), priced for `adults` in `currency`:
    {results: [{name, type, stars, rating, reviews, per_night, total, currency, lat, lon, maps_url}], google_url, fetched_at, cached,
    searches_left}. Prices are Google's estimates for those dates; kept 2 days."""
    return _find(conn, request, lambda allow: finder.hotels(conn, city, (lat, lon), checkin, checkout, adults, q, currency, allow=allow))


@app.get("/api/book/flight")
def book_flight(origin: str, destination: str, depart: Optional[str] = None, ret: Optional[str] = Query(default=None, alias="return"),
                adults: int = Query(default=1, ge=1, le=9), conn=Depends(get_conn)):
    """Where to book a flight: the Aviasales results page for these places and dates, with partner tracking."""
    try:
        a, b = optimizer._place(conn, origin), optimizer._place(conn, destination)
    except ValueError as err:
        raise HTTPException(400, str(err))
    codes = place_code(a), place_code(b)
    if not all(codes) or codes[0] == codes[1]:
        raise HTTPException(400, "There is no flight to look up between those two places.")
    start, end, dated = links.trip_dates(depart, ret)
    url, tracking_kind = links.with_tracking(links.flight_url(codes[0], codes[1], start, end, adults), "flight")
    return {"url": url, "tracking": tracking_kind, "assumed_date": not dated, "date": start.isoformat()}


@app.get("/api/book/stay")
def book_stay(city: str, checkin: Optional[str] = None, checkout: Optional[str] = None,
              adults: int = Query(default=1, ge=1, le=9), area: Optional[str] = Query(default=None, max_length=60),
              conn=Depends(get_conn)):
    """Where to book a stay: a Booking.com search for this city and dates, with partner tracking when it is set up.
    `area` (a neighbourhood from a city guide) narrows the search to it."""
    try:
        place = optimizer._place(conn, city)
    except ValueError as err:
        raise HTTPException(400, str(err))
    start, end, dated = links.trip_dates(checkin, checkout)
    if end is None:
        end = start + links.timedelta(days=2)
    where = airports.stay_search_text(conn, place)
    near = itinerary_doc.plain(area, 60) if area else ""
    if near:
        where = f"{near}, {where}"
    url, tracking_kind = links.with_tracking(links.stay_url(where, start, end, adults), "stay")
    return {"url": url, "tracking": tracking_kind, "assumed_date": not dated, "date": start.isoformat()}


@app.get("/api/visa/{passport}/{destination}")
def visa(passport: str, destination: str, residence: Optional[str] = None, conn=Depends(get_conn)):
    passport, destination = passport.upper(), destination.upper()
    row = conn.execute("SELECT * FROM visa_rules WHERE passport = ? AND destination = ?",
                       (passport, destination)).fetchone()
    rules = {passport: {destination: (row["status"], row["days"])}} if row else {}
    check = passport_check(rules, passport, destination, residence.upper() if residence else None)
    if not check:
        raise HTTPException(404, "No visa data for that passport and destination")
    return {
        "passport": passport, "destination": destination, **check,
        "label": STATUS_LABEL[check["status"]], "group": STATUS_GROUP[check["status"]],
        "source": row["source"] if row else "Residence rule",
        "verified_date": row["verified_date"] if row else None,
        "disclaimer": optimizer.DISCLAIMER,
    }


@app.post("/api/search")
def search(req: SearchRequest, conn=Depends(get_conn)):
    try:
        return optimizer.search(
            conn, [t.model_dump() for t in req.travellers], nights=req.nights,
            budget_per_person=req.budget_per_person, max_friction=req.max_friction,
            sort=req.sort, limit=req.limit,
            depart=req.depart.isoformat() if req.depart else None, flex=req.flex,
        )
    except ValueError as err:
        raise HTTPException(400, str(err))


# Shared itineraries and travel documents (routes in sharing_routes.py, rules in shared.py)
from . import sharing_routes  # noqa: E402

sharing_routes.register(app, get_conn, current_user)


# The app: the React app in web/, built with `npm run build` into web/dist and served from the site's root. Any path that is not
# one of its files is one of its screens, so it gets the app's index.html (the app reads the path itself). The app used to live
# at /v2/: those addresses go to the same screen here. Only files inside web/dist are ever served, so server code, the database
# and .git are never exposed.
WEB_DIST = ROOT / "web" / "dist"

app.mount("/data", StaticFiles(directory=ROOT / "data"), name="data")
app.mount("/icons", StaticFiles(directory=ROOT / "icons"), name="icons")


@app.get("/v2", include_in_schema=False)
@app.get("/v2/{path:path}", include_in_schema=False)
def old_v2(path: str = ""):
    return RedirectResponse(f"/{path}", status_code=301)


@app.get("/", include_in_schema=False)
@app.get("/{path:path}", include_in_schema=False)
def web_app(path: str = ""):
    if path == "api" or path.startswith("api/"):
        raise HTTPException(404)
    index = WEB_DIST / "index.html"
    if not index.is_file():
        return PlainTextResponse("The app is not built here. Run: cd web && npm ci && npm run build", status_code=503)
    file = (WEB_DIST / path).resolve()
    if path and file.is_file() and WEB_DIST.resolve() in file.parents:
        # Built files have a hash in their name, so they can be kept for a long time; the rest (the service worker, the
        # manifest) are asked for fresh each time
        cache = "public, max-age=31536000, immutable" if "/assets/" in f"/{path}" else "no-cache"
        if file.suffix == ".webmanifest":
            return FileResponse(file, media_type="application/manifest+json", headers={"Cache-Control": cache})
        return FileResponse(file, headers={"Cache-Control": cache})
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
