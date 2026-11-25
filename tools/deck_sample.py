"""Prints the server's trip decks as JSON, for tools/check_deck_page.js.
    python -m tools.deck_sample > /tmp/deck.json
group: Berlin then Prague for a Spanish traveller from Dubai and an Egyptian one from Cairo, dated, with a cached flight.
solo: three nights in Istanbul for a Spanish traveller, no dates and no flight price (so the cost is incomplete).
"""
import json
import tempfile
from datetime import date
from pathlib import Path
from unittest import mock

from server import db, deck, seed

with tempfile.TemporaryDirectory() as tmp, mock.patch.object(db, "DB_PATH", Path(tmp) / "sample.db"):
    conn = db.connect()
    seed.seed(conn)
    group = deck.build_deck(conn, {
        "stops": [{"name": "Berlin", "nights": 3}, {"name": "Prague", "nights": 2}],
        "travellers": [{"name": "Gon", "passports": ["ES"], "origin": "Dubai"},
                       {"name": "Omar", "passports": ["EG"], "origin": "Cairo"},
                       {"name": "Sam", "passports": [], "origin": "Madrid"}],
        "depart": date(2027, 3, 30),
        "flight": {"eur": 300, "basis": "cached", "detail": "Average of everyone's flights"},
        "discounts": ["10% off, Emirates, from Dubai"]})
    solo = deck.build_deck(conn, {"stops": [{"name": "Istanbul", "nights": 3}],
                                  "travellers": [{"name": "Gon", "passports": ["ES"], "origin": "Madrid"}]})
    print(json.dumps({"group": group, "solo": solo}))
