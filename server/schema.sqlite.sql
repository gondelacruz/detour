-- Detour database. SQLite for the MVP; the same tables move to Postgres later.

CREATE TABLE IF NOT EXISTS countries (
  code TEXT PRIMARY KEY,          -- ISO 3166-1 alpha-2, upper case
  name TEXT NOT NULL UNIQUE
);

-- Every place a traveller can start from or go to. Cities can be both; origin countries start from their capital.
CREATE TABLE IF NOT EXISTS places (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('city', 'country')),
  country_code TEXT NOT NULL REFERENCES countries(code),
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  region TEXT,
  wiki TEXT,
  highlights TEXT,                -- JSON list
  is_destination INTEGER NOT NULL DEFAULT 0
);

-- Visa status for one passport at one destination country, with where it came from and when it was checked.
CREATE TABLE IF NOT EXISTS visa_rules (
  passport TEXT NOT NULL REFERENCES countries(code),
  destination TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('S', 'F', 'V', 'A', 'E', 'R', 'X')),
  days INTEGER,
  source TEXT NOT NULL,
  verified_date TEXT NOT NULL,
  PRIMARY KEY (passport, destination)
);

-- One snapshot of a price. flight_eur is a one-way base fare per person; stay_nightly_eur is per person per night.
-- is_estimate = 1 means the flight price is modelled. travel_date stays NULL until fares are date-specific.
-- For every route the optimizer uses the newest real price, and falls back to the newest estimate.
CREATE TABLE IF NOT EXISTS fares (
  id INTEGER PRIMARY KEY,
  origin_id INTEGER NOT NULL REFERENCES places(id),
  destination_id INTEGER NOT NULL REFERENCES places(id),
  travel_date TEXT,
  flight_eur REAL NOT NULL,
  stay_nightly_eur REAL NOT NULL,
  source TEXT NOT NULL,
  is_estimate INTEGER NOT NULL DEFAULT 1,       -- 1: the flight price is modelled, 0: a price someone found
  snapshot_at TEXT NOT NULL,
  departs_on TEXT,                              -- departure date of the ticket behind a real price
  transfers INTEGER,                            -- stops on that ticket
  stay_is_estimate INTEGER NOT NULL DEFAULT 1   -- stays are always modelled for now, even with a real flight price
);
CREATE INDEX IF NOT EXISTS fares_route ON fares (origin_id, destination_id, snapshot_at);

-- Accounts. Passwords are stored only as scrypt hashes; a session token is stored only as its sha256.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

-- What a signed-in person keeps: saved trips, travellers, loyalty, trackers... one JSON text per key.
CREATE TABLE IF NOT EXISTS user_data (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- The cheapest real price found for a route and departure month, one point per day it was checked.
-- Append-only: this is what the price tracker draws.
CREATE TABLE IF NOT EXISTS fare_history (
  origin_id INTEGER NOT NULL REFERENCES places(id),
  destination_id INTEGER NOT NULL REFERENCES places(id),
  month TEXT NOT NULL,              -- departure month, YYYY-MM
  day TEXT NOT NULL,                -- the day it was checked, YYYY-MM-DD
  flight_eur REAL NOT NULL,
  departs_on TEXT,
  source TEXT NOT NULL,
  snapshot_at TEXT NOT NULL,
  PRIMARY KEY (origin_id, destination_id, month, day)
);

-- Routes people follow. Only these are re-checked every day.
CREATE TABLE IF NOT EXISTS tracked_routes (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  origin_id INTEGER NOT NULL REFERENCES places(id),
  destination_id INTEGER NOT NULL REFERENCES places(id),
  month TEXT NOT NULL,
  target_eur REAL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, origin_id, destination_id, month)
);

-- How many live flight searches were paid for each day (keeps the monthly budget across restarts).
CREATE TABLE IF NOT EXISTS live_usage (
  day TEXT PRIMARY KEY,             -- YYYY-MM-DD
  searches INTEGER NOT NULL
);
