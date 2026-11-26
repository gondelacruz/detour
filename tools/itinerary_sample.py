"""Prints the server's itinerary plans as JSON, for tools/check_itinerary_page.js.
    python -m tools.itinerary_sample > /tmp/itin.json
two: Berlin (marked as written by an AI model) then Prague (hand-written), 3 and 2 nights, dated.
solo: three nights in Istanbul, no dates, hand-written guide.
doc_two, doc_solo: the same plans as saveable itinerary documents (for tools/check_workspace.js).
"""
import json
import tempfile
from datetime import date
from pathlib import Path
from unittest import mock

from server import db, deck, itinerary, seed

with tempfile.TemporaryDirectory() as tmp, mock.patch.object(db, "DB_PATH", Path(tmp) / "sample.db"):
    conn = db.connect()
    seed.seed(conn)
    guides = {name: dict(g) for name, g in deck.things().items()}
    guides["Berlin"].update(source="ai", model="claude-haiku-5-5", generated_at="2026-11-25T10:00:00+00:00")
    two = deck.build_itinerary(conn, {"stops": [{"name": "Berlin", "nights": 3}, {"name": "Prague", "nights": 2}],
                                      "depart": date(2027, 3, 30)}, guides=guides)
    solo = deck.build_itinerary(conn, {"stops": [{"name": "Istanbul", "nights": 3}], "depart": None}, guides=guides)
    stops_two = [{"name": "Berlin", "nights": 3, "lat": 52.52, "lon": 13.405}, {"name": "Prague", "nights": 2, "lat": 50.0755, "lon": 14.4378}]
    doc_two = itinerary.document_from_plan(two, "trip-x", stops_two, None, 2, "2027-03-30")
    doc_solo = itinerary.document_from_plan(solo, "trip-x", [{"name": "Istanbul", "nights": 3, "lat": 41.0082, "lon": 28.9784}], None, 1, None)
    print(json.dumps({"two": two, "solo": solo, "doc_two": doc_two, "doc_solo": doc_solo}))
