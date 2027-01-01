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
  is_destination INTEGER NOT NULL DEFAULT 0,
  iata TEXT,                      -- the code a flight search uses (an airport, or an Aviasales city code)
  airport_type TEXT,              -- L, M, S or W (large, medium, small airport, seaplane base): set only on places made from an airport
  norm TEXT,                      -- the name without accents, lower case: what a search matches first
  search TEXT,                    -- name, country, airport names and codes without accents: what a search matches
  intl INTEGER NOT NULL DEFAULT 0 -- 1: an airport place with scheduled flights to another country (server/seed/international.json); it is a destination in Find destinations and the AI planner without being one of the curated pool
);

-- Every airport with scheduled passenger service. An airport belongs to one place: a place of its own, or a curated
-- city that covers several airports (London: LHR, LGW, STN, LTN, LCY).
CREATE TABLE IF NOT EXISTS airports (
  iata TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT,
  country_code TEXT NOT NULL REFERENCES countries(code),
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  size TEXT NOT NULL,             -- L, M, S or W
  place_id INTEGER NOT NULL REFERENCES places(id)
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

-- One-time links for choosing a new password. Only the sha256 of the token is stored; a link works once and for an hour.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS password_resets_user ON password_resets (user_id);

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

-- Flights a person asked Detour to watch (server/flightwatch.py): spec is the search as JSON, advice the latest call (JSON).
CREATE TABLE IF NOT EXISTS flight_watches (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  spec TEXT NOT NULL,
  target_eur REAL,
  created_at TEXT NOT NULL,
  checked_at TEXT,
  advice TEXT,
  notified_at TEXT,
  notified_eur REAL
);

-- One point per check of a watch: the cheapest price for the whole group, and the dates and legs behind it.
CREATE TABLE IF NOT EXISTS watch_prices (
  watch_id INTEGER NOT NULL REFERENCES flight_watches(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  total_eur REAL NOT NULL,
  depart TEXT,
  ret TEXT,
  legs TEXT NOT NULL,
  source TEXT NOT NULL,
  PRIMARY KEY (watch_id, at)
);
-- What a watch's price did before it began: Google Flights' history for the exact flights, or the weekly fares Detour recorded.
CREATE TABLE IF NOT EXISTS watch_history (
  watch_id INTEGER NOT NULL REFERENCES flight_watches(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  total_eur REAL NOT NULL,
  source TEXT NOT NULL,             -- google or route
  PRIMARY KEY (watch_id, day, source)
);
CREATE INDEX IF NOT EXISTS flight_watches_user ON flight_watches (user_id);

-- How many live flight searches were paid for each day (keeps the monthly budget across restarts).
CREATE TABLE IF NOT EXISTS live_usage (
  day TEXT PRIMARY KEY,             -- YYYY-MM-DD
  searches INTEGER NOT NULL
);

-- A city's guide (places, areas to stay, a tip) written by an AI model. One row per place, reused by every trip until it
-- is old (see ai_content.py). The content is the JSON of {items, stay, tip}.
CREATE TABLE IF NOT EXISTS city_content (
  name TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  model TEXT NOT NULL,
  generated_at TEXT NOT NULL
);

-- How many AI requests were paid for each day (keeps the daily limit across restarts).
CREATE TABLE IF NOT EXISTS ai_usage (
  day TEXT PRIMARY KEY,             -- YYYY-MM-DD for city guides, "chat YYYY-MM-DD" for the helper
  calls INTEGER NOT NULL
);

-- Where a place is, as OpenStreetMap's Nominatim answered (see geo.py). A row with no position is a place it could not find.
CREATE TABLE IF NOT EXISTS geo_cache (
  key TEXT PRIMARY KEY,
  lat REAL,
  lon REAL,
  asked_at TEXT NOT NULL
);

-- Restaurant and hotel searches (see places.py): the answer of each search, kept so the same search is not paid for twice.
CREATE TABLE IF NOT EXISTS place_cache (
  key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

-- How many of those searches were paid for each day (keeps the monthly limit for places across restarts).
CREATE TABLE IF NOT EXISTS place_usage (
  day TEXT PRIMARY KEY,
  searches INTEGER NOT NULL
);

-- Public holidays (see publicdays.py): one row per country and day, refreshed from a source every few weeks, so a moving holiday such as Eid
-- is stored for the year it falls in and updated when its date is announced. `estimated` is 1 when the date follows the moon and is not confirmed.
CREATE TABLE IF NOT EXISTS public_holidays (
  country TEXT NOT NULL,
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  estimated INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (country, day, name)
);

-- When each country's year was last refreshed, and from where ("calendarific", "package", or "none" when nothing could be found).
CREATE TABLE IF NOT EXISTS holiday_sync (
  country TEXT NOT NULL,
  year INTEGER NOT NULL,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (country, year)
);

-- Typical weather by month for a place (see climate.py): one row for each half-degree cell, kept a year.
CREATE TABLE IF NOT EXISTS climate_cache (
  key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

-- Shared itineraries: one JSON document everyone with the link can edit, who is in it, what changed, and the travel documents
-- (boarding passes, tickets, codes) attached to a trip. A shared trip is merged field by field when two people save at once;
-- the last versions are kept so a save can be merged against the version the person started from.
CREATE TABLE IF NOT EXISTS shared_trips (
  id TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invite TEXT NOT NULL UNIQUE,
  doc TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shared_trips_owner ON shared_trips (owner_id);

CREATE TABLE IF NOT EXISTS shared_members (
  trip_id TEXT NOT NULL REFERENCES shared_trips(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (trip_id, user_id)
);
CREATE INDEX IF NOT EXISTS shared_members_user ON shared_members (user_id);

CREATE TABLE IF NOT EXISTS shared_versions (
  trip_id TEXT NOT NULL REFERENCES shared_trips(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  doc TEXT NOT NULL,
  PRIMARY KEY (trip_id, version)
);

CREATE TABLE IF NOT EXISTS shared_activity (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES shared_trips(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  text TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shared_activity_trip ON shared_activity (trip_id, at);

CREATE TABLE IF NOT EXISTS trip_files (
  id TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trip_key TEXT NOT NULL,
  shared_id TEXT REFERENCES shared_trips(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  label TEXT NOT NULL,
  code TEXT NOT NULL,
  note TEXT NOT NULL,
  day_id TEXT NOT NULL,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  data BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS trip_files_shared ON trip_files (shared_id);
CREATE INDEX IF NOT EXISTS trip_files_owner ON trip_files (owner_id, trip_key);

-- Trip reminders already emailed (the list itself is the "reminders" item of user_data, worked out by the app)
CREATE TABLE IF NOT EXISTS reminders_sent (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- The v2 app's trips, one row each, so a change to one trip is saved on its own (once the "trips" item of user_data, all in one).
-- edited_at is the trip's own updatedAt as the app stamped it: the copy edited last wins.
CREATE TABLE IF NOT EXISTS user_trips (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trip_id TEXT NOT NULL,
  value TEXT NOT NULL,
  edited_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, trip_id)
);

-- What people tell the team from the app (a problem, an idea), and script errors the app met on someone's device
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  page TEXT NOT NULL,
  contact TEXT NOT NULL,
  agent TEXT NOT NULL,
  created_at TEXT NOT NULL
);
