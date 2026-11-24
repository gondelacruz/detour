import unittest

from server import db, ingest_fares, optimizer, seed


def fake_fetch(prices):
    """prices: {(origin_code, dest_code): euros}. Anything else has no cached price."""
    def fetch(origin, dest, month):
        if (origin, dest) not in prices:
            return None
        return {"price": prices[(origin, dest)], "currency": "eur", "departs_on": f"{month}-14", "transfers": 1}
    return fetch


class IngestChecks:
    """The same checks run on SQLite and on Postgres."""

    def fresh(self):
        raise NotImplementedError

    def test_real_prices_beat_estimates_and_survive_reseeding(self):
        conn = self.fresh()
        seed.seed(conn)
        estimate = optimizer.fares_from(conn, "Spain", 0)
        self.assertEqual(estimate["prices"]["real_fares"], 0)
        self.assertTrue(estimate["prices"]["is_estimate"])

        counts = ingest_fares.ingest(conn, fake_fetch({("MAD", "ROM"): 41, ("MAD", "PAR"): 59}), "2026-12",
                                     origins=["Spain"], pause=0, log=lambda *_: None)
        self.assertEqual((counts["stored"], counts["errors"]), (2, 0))
        fares = optimizer.fares_from(conn, "Spain", 0)
        self.assertEqual(fares["fares"]["Rome"]["flight"], 41)
        self.assertEqual(fares["fares"]["Paris"]["flight"], 59)
        self.assertNotEqual(fares["fares"]["Berlin"]["flight"], 41)  # no real price: the estimate is still there
        self.assertEqual(fares["prices"]["real_fares"], 2)
        self.assertEqual(fares["fares"]["Rome"]["stay"], estimate["fares"]["Rome"]["stay"])

        # Re-seeding (a server restart on a fresh deploy) rebuilds estimates but keeps the real prices.
        seed.seed(conn)
        again = optimizer.fares_from(conn, "Spain", 0)
        self.assertEqual(again["fares"]["Rome"]["flight"], 41)
        self.assertEqual(again["prices"]["real_fares"], 2)

        # Running the job again replaces the old real price, not add to it.
        ingest_fares.ingest(conn, fake_fetch({("MAD", "ROM"): 38}), "2026-12", origins=["Spain"], pause=0,
                            log=lambda *_: None)
        rows = conn.execute("SELECT flight_eur FROM fares f JOIN places o ON o.id = f.origin_id "
                            "JOIN places d ON d.id = f.destination_id "
                            "WHERE o.name = 'Spain' AND d.name = 'Rome' AND f.is_estimate = 0 AND f.travel_date IS NULL").fetchall()
        self.assertEqual([r["flight_eur"] for r in rows], [38])
        self.assertEqual(optimizer.fares_from(conn, "Spain", 0)["fares"]["Paris"]["flight"], 59)  # kept

    def test_search_uses_real_price(self):
        conn = self.fresh()
        seed.seed(conn)
        ingest_fares.ingest(conn, fake_fetch({("MAD", "ROM"): 41}), "2026-12", origins=["Spain"], pause=0,
                            log=lambda *_: None)
        out = optimizer.search(conn, [{"name": "A", "passports": ["ES"], "origin": "Spain"}], nights=0)
        rome = next(r for r in out["results"] if r["destination"]["name"] == "Rome")
        self.assertEqual(rome["travellers"][0]["flight_eur"], 41)

    def test_missing_route_is_built_from_two_real_legs(self):
        conn = self.fresh()
        seed.seed(conn)
        # Spain -> Barcelona and Barcelona -> Rome are real, Spain -> Rome has no real price.
        ingest_fares.ingest(conn, fake_fetch({("MAD", "BCN"): 50}), "2026-12", origins=["Spain"], pause=0,
                            log=lambda *_: None)
        ingest_fares.ingest(conn, fake_fetch({("BCN", "ROM"): 30}), "2026-12", origins=["Barcelona"], pause=0,
                            log=lambda *_: None)
        fares = optimizer.fares_from(conn, "Spain", 0)
        self.assertEqual(fares["fares"]["Barcelona"]["kind"], "real")
        rome = fares["fares"]["Rome"]
        self.assertEqual((rome["kind"], rome["via"], rome["flight"]), ("via_hub", "Barcelona", 80))
        self.assertEqual(fares["prices"]["via_hub_fares"], 1)
        # a direct real price takes over as soon as there is one
        ingest_fares.ingest(conn, fake_fetch({("MAD", "ROM"): 45}), "2026-12", origins=["Spain"], pause=0,
                            log=lambda *_: None)
        self.assertEqual(optimizer.fares_from(conn, "Spain", 0)["fares"]["Rome"]["kind"], "real")

    def test_prices_for_the_chosen_days_win(self):
        conn = self.fresh()
        seed.seed(conn)

        def fetch(origin, dest, month):
            if (origin, dest) != ("MAD", "ROM"):
                return []
            return [{"price": 30, "currency": "eur", "departs_on": "2026-12-03", "transfers": 0},
                    {"price": 55, "currency": "eur", "departs_on": "2026-12-20", "transfers": 0},
                    {"price": 48, "currency": "eur", "departs_on": "2026-12-21", "transfers": 1},
                    {"price": 99, "currency": "eur", "departs_on": "2026-12-20", "transfers": 1}]
        counts = ingest_fares.ingest(conn, fetch, "2026-12", origins=["Spain"], pause=0, log=lambda *_: None)
        self.assertEqual((counts["stored"], counts["dated_rows"]), (1, 3))  # one cheapest per day
        # Nothing asked: the cheapest ticket of the month
        general = optimizer.fares_from(conn, "Spain", 0)["fares"]["Rome"]
        self.assertEqual((general["flight"], general["on_dates"]), (30, False))
        self.assertEqual(general["transfers"], 0)                      # the cheapest ticket is a direct one
        # Leaving around the 21st: the cheapest day within 3 days of it
        near = optimizer.fares_from(conn, "Spain", 0, depart="2026-12-21", flex=3)
        self.assertEqual((near["fares"]["Rome"]["flight"], near["fares"]["Rome"]["on_dates"]), (48, True))
        self.assertEqual(near["fares"]["Rome"]["departs_on"], "2026-12-21")
        self.assertEqual(near["fares"]["Rome"]["transfers"], 1)        # and that day's cheapest has a stop
        self.assertEqual(near["prices"]["on_dates_fares"], 1)
        # Dates with no ticket nearby: the month's cheapest, and it says so
        far = optimizer.fares_from(conn, "Spain", 0, depart="2026-12-10", flex=1)["fares"]["Rome"]
        self.assertEqual((far["flight"], far["on_dates"]), (30, False))
        # A second run replaces the rows instead of piling up
        ingest_fares.ingest(conn, fetch, "2026-12", origins=["Spain"], pause=0, log=lambda *_: None)
        n = conn.execute("SELECT COUNT(*) AS n FROM fares WHERE is_estimate = 0").fetchone()["n"]
        self.assertEqual(n, 4)

    def test_real_fare_carries_a_live_search_link(self):
        conn = self.fresh()
        seed.seed(conn)
        ingest_fares.ingest(conn, fake_fetch({("MAD", "ROM"): 41}), "2026-12", origins=["Spain"], pause=0,
                            log=lambda *_: None)
        rome = optimizer.fares_from(conn, "Spain", 0)["fares"]["Rome"]
        self.assertEqual(rome["link"], "https://www.aviasales.com/search/MAD1412ROM1")

    def test_other_currency_is_never_stored(self):
        conn = self.fresh()
        seed.seed(conn)
        fetch = lambda o, d, m: {"price": 99, "currency": "usd", "departs_on": None, "transfers": 0}
        counts = ingest_fares.ingest(conn, fetch, "2026-12", origins=["Spain"], pause=0, log=lambda *_: None)
        self.assertEqual(counts["stored"], 0)
        self.assertGreater(counts["wrong_currency"], 0)


class SqliteIngest(IngestChecks, unittest.TestCase):
    def fresh(self):
        conn = db.memory()
        db.create_schema(conn)
        return conn


try:
    from py_pglite import PGliteManager
    import psycopg  # noqa: F401
    HAVE_PG = True
except ImportError:
    HAVE_PG = False


@unittest.skipUnless(HAVE_PG, "py-pglite is not installed (optional: a throwaway real Postgres for tests)")
class PostgresIngest(IngestChecks, unittest.TestCase):
    # A new throwaway Postgres for every test: the in-process one runs out of memory after several big seeds.
    def fresh(self):
        manager = PGliteManager()
        manager.start()
        self.addCleanup(manager.stop)
        conn = db.connect(url=manager.get_dsn())
        db.create_schema(conn)
        self.addCleanup(conn.close)
        return conn


if __name__ == "__main__":
    unittest.main()
