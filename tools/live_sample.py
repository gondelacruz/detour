"""Prints what the server would send for a live search, from a fixed SerpApi-shaped answer (for tools/check_live_flights.js)."""
import json
from datetime import date

from server import gflights, live
from server.tests.test_live import ANSWER

found = live.parse(ANSWER)
options = [{**o, "google_url": gflights.option_url(o, date(2026, 12, 23), date(2026, 12, 30), 2)} for o in found["options"]]
print(json.dumps({"source": "live", "currency": "EUR", "per": "adult", **{**found, "options": options}}))
