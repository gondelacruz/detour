"""Prints the server's answers for Find me a layover as JSON, for tools/check_layover_page.js.
    python -m tools.layover_sample > /tmp/layover.json
Dubai to Madrid on the seeded (estimated) fares: a Spanish and an Algerian traveller for a night in the stop, the same
group for a same-day change, and nobody's passports.
"""
import json
import tempfile
from pathlib import Path
from unittest import mock

from server import db, optimizer, seed

with tempfile.TemporaryDirectory() as tmp, mock.patch.object(db, "DB_PATH", Path(tmp) / "sample.db"):
    conn = db.connect()
    seed.seed(conn)
    ask = lambda **kw: optimizer.layover_options(conn, "Dubai", "Madrid", **kw)
    print(json.dumps({
        "mixed": ask(nights=1, passports=["ES", "DZ"]),
        "same_day": ask(nights=0, passports=["ES", "DZ"]),
        "nobody": ask(nights=1),
    }))
