"""The Detour server. Serves the existing site and the API.   Run from the repo root:
    uvicorn server.app:app --reload --port 8000
"""
from pathlib import Path
from datetime import date
from typing import List, Literal, Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import optimizer
from .db import connect, create_schema
from .seed import seed
from .visa import STATUS_GROUP, STATUS_LABEL, passport_check

ROOT = Path(__file__).resolve().parent.parent
SITE_SUFFIXES = {".html", ".js", ".css"}

app = FastAPI(title="Detour")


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


@app.get("/api/health")
def health(conn=Depends(get_conn)):
    places = conn.execute("SELECT COUNT(*) AS n FROM places").fetchone()["n"]
    return {"ok": True, "seeded": places > 0, "hint": None if places else "Run: python -m server.seed"}


@app.get("/api/places")
def places(destinations_only: bool = False, conn=Depends(get_conn)):
    sql = "SELECT name, kind, country_code, lat, lon, region, is_destination FROM places"
    if destinations_only:
        sql += " WHERE is_destination = 1"
    return [dict(r) for r in conn.execute(sql + " ORDER BY name")]


@app.get("/api/fares")
def fares(origin: str, nights: int = Query(default=0, ge=0, le=60),
          depart: Optional[date] = None, flex: int = Query(default=3, ge=0, le=14), conn=Depends(get_conn)):
    """Flight and nightly stay prices from one origin to every destination (used by Find destinations).
    With depart (YYYY-MM-DD), a real price for a day within flex days of it wins; each fare says on_dates."""
    try:
        return optimizer.fares_from(conn, origin, nights, depart.isoformat() if depart else None, flex)
    except ValueError as err:
        raise HTTPException(400, str(err))


@app.get("/api/layover")
def layover(origin: str, destination: str, conn=Depends(get_conn)):
    """Direct fare and the fare in and out of every possible stop city (used by Find me a layover)."""
    try:
        return optimizer.layover_options(conn, origin, destination)
    except ValueError as err:
        raise HTTPException(400, str(err))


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


# The site itself. Only html, js and css files directly in the repo root are served, so server code,
# the database and .git are never exposed.
@app.get("/")
def index():
    return FileResponse(ROOT / "index.html")


app.mount("/data", StaticFiles(directory=ROOT / "data"), name="data")


@app.get("/{filename}")
def site_file(filename: str):
    path = ROOT / filename
    if path.parent != ROOT or path.suffix not in SITE_SUFFIXES or not path.is_file():
        raise HTTPException(404)
    return FileResponse(path)
