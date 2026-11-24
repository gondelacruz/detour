"""Prints what the server would send for a live search, from a fixed SerpApi-shaped answer (for tools/check_live_flights.js)."""
import json

from server import live
from server.tests.test_live import ANSWER

print(json.dumps({"source": "live", "currency": "EUR", "per": "adult", **live.parse(ANSWER)}))
