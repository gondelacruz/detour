"""Booking link-outs. Detour does not sell anything: it sends people to Aviasales (flights) and Booking.com (stays),
with the partner's tracking so a booking can earn commission.

Settings (environment variables on Render, none of them secret except the token):
  AVIASALES_MARKER      the Travelpayouts partner id. Flight links carry it as ?marker=.
  TRAVELPAYOUTS_TOKEN   the API token, with TRAVELPAYOUTS_TRS (the project id): turns a link into a proper Travelpayouts
                        partner link, which is needed for Booking.com. Without both, stay links are plain links.
"""
import json
import os
import ssl
import time
import urllib.error
import urllib.request
from datetime import date, timedelta
from urllib.parse import quote, urlencode

API = "https://api.travelpayouts.com/links/v1/create"
CACHE_SECONDS = 12 * 3600
_cache = {}   # plain url -> (time, partner url)


def _ssl_context():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def clean_date(text, fallback):
    """An ISO date, or the fallback (and False) when it is missing, malformed or in the past."""
    try:
        day = date.fromisoformat(text)
        if day >= date.today():
            return day, True
    except (TypeError, ValueError):
        pass
    return fallback, False


def flight_url(origin_code, dest_code, depart, ret=None, adults=1):
    """The Aviasales results page: ORIGIN DDMM DESTINATION [DDMM] PASSENGERS, for example DXB2312MAD30121."""
    path = f"{origin_code}{depart:%d%m}{dest_code}" + (f"{ret:%d%m}" if ret else "") + str(max(1, min(9, adults)))
    return f"https://www.aviasales.com/search/{path}"


def stay_url(city, checkin, checkout, adults=1):
    """A Booking.com search for a city and dates."""
    query = urlencode({"ss": city, "checkin": checkin.isoformat(), "checkout": checkout.isoformat(),
                       "group_adults": max(1, min(9, adults)), "no_rooms": 1}, quote_via=quote)
    return f"https://www.booking.com/searchresults.html?{query}"


def _partner_link(url, sub_id):
    """The Travelpayouts partner version of a link, or None when it is not set up or the service says no."""
    token, trs, marker = (os.environ.get(k) for k in ("TRAVELPAYOUTS_TOKEN", "TRAVELPAYOUTS_TRS", "AVIASALES_MARKER"))
    if not (token and trs and marker and trs.isdigit() and marker.isdigit()):
        return None
    hit = _cache.get(url)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]
    body = json.dumps({"trs": int(trs), "marker": int(marker), "shorten": False,
                       "links": [{"url": url, "sub_id": sub_id}]}).encode()
    request = urllib.request.Request(API, data=body, method="POST",
                                     headers={"Content-Type": "application/json", "X-Access-Token": token})
    try:
        with urllib.request.urlopen(request, timeout=5, context=_ssl_context()) as response:
            link = json.loads(response.read().decode())["result"]["links"][0]
    except (urllib.error.URLError, OSError, ValueError, KeyError, IndexError):
        return None
    if link.get("code") != "success" or not link.get("partner_url"):
        return None
    _cache[url] = (time.time(), link["partner_url"])
    return link["partner_url"]


def with_tracking(url, kind):
    """Returns (url to open, how it is tracked): 'partner' (proper Travelpayouts link), 'marker' or 'none'."""
    partner = _partner_link(url, f"detour-{kind}")
    if partner:
        return partner, "partner"
    marker = os.environ.get("AVIASALES_MARKER")
    if kind == "flight" and marker:
        return f"{url}?marker={marker}", "marker"
    return url, "none"


def trip_dates(depart, ret, default_days_ahead=30):
    """Dates for a link. A missing or past date becomes a day about a month away, and assumed says so."""
    start, ok = clean_date(depart, date.today() + timedelta(days=default_days_ahead))
    end = None
    if ret:
        end, ok_end = clean_date(ret, None)
        if end is not None and end <= start:
            end = None
    return start, end, ok
