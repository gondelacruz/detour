# Detour

Group trip planner for students and budget travelers. Current state: the app shell with a home page, two pages (Plan a trip, Review my plans) with side menus, and the floating helper button. Features come next.

## Run it

The site is now served by a small Python server (FastAPI + SQLite), which also hosts the API. From this folder:

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r server/requirements.txt
python -m server.seed                      # builds server/detour.db from the front-end data files (needs node)
uvicorn server.app:app --reload --port 8000
```

Then open http://localhost:8000. Run the tests with `python -m unittest discover -s server/tests -t .`

## API

- `GET /api/health`: is the database seeded
- `GET /api/places?destinations_only=true`: cities and origin countries
- `GET /api/visa/{passport}/{destination}?residence=ES`: one visa answer, with its source and verified date
- `GET /api/fares?origin=Dubai&nights=5&depart=2026-12-21&flex=3`: flight price to every destination, plus `stay` (a night), `food` and `transport` (a day), all estimates from the destination's price level (see Trip cost). With `depart`, a real price for a day within `flex` days of it wins, and each fare says `on_dates`. Each carries `kind` (`real`, `via_hub` or `estimate`), `snapshot_at`, and for real fares a `link` to that fare on Aviasales
- `GET /api/layover?origin=&destination=`: direct fare and the fare in and out of each possible stop city
- Accounts: `POST /api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `GET /api/me`, `GET /api/me/data`, `PUT /api/me/data/{key}` (keys: account, saved, booked, tracked, currency), `POST /api/me/password`, `DELETE /api/me`
- Price tracking (needs an account): `GET/POST /api/tracking`, `PATCH/DELETE /api/tracking/{id}`. Free accounts track up to 5 routes. Each route returns its real price history, status (`waiting`, `new`, `flat`, `down`, `up`), change since the last check and in the last week, and whether it is below the person's target
- `GET /api/flights/live?origin=Dubai&destination=Baku&depart=2026-12-23&return=2026-12-30&adults=2`: real flights and prices for those dates (Google Flights through SerpApi), for one adult, in euros: airline, flight numbers, local times, stops and waits, CO2, and Google's verdict on the price. A return date makes the price cover both ways; the flights listed are the outbound ones. Each option carries `google_url`, a Google Flights page narrowed to that flight's airports, dates, passengers, airlines and number of stops (`adults` only shapes these links). Answers are kept 15 minutes. Errors carry `detail.code`: `not_configured` (503), `budget` or `rate` (429), `upstream` (502), `bad_dates` or `unknown_place` (400)
- Booking: `GET /api/book/flight?origin=Spain&destination=Rome&depart=2026-12-21&return=2026-12-28&adults=2` returns the Aviasales results page for those places and dates; `GET /api/book/stay?city=Lisbon&checkin=&checkout=&adults=` returns a Booking.com search. Both say how the link is tracked (`partner`, `marker` or `none`) and whether a date was assumed because none (or a past one) was given
- `POST /api/trip-cost`: what a trip costs one person, line by line. Body: `stops` (`[{name, nights}]`), optional `flight` (`{eur, basis: live|cached|estimate, source, checked_at, detail}`, the per-person price the screen already shows) and `travellers` (`[{name, passports, origin}]`, passports as codes or country names, for visa fees). Returns `lines` (flights, stay, food, transport, visa; each with `eur`, `basis` and `detail`), `total_eur`, `complete`, `unpriced`, and each traveller's own visa items with the page the fee came from
- `POST /api/search`: the group destination finder. Body: `travellers` (each with `passports` and `origin`), `nights`, optional `budget_per_person`, `max_friction` (`free`, `electronic`, `visa`, `banned`), `sort` (`cost` or `friction`), `limit`

Flight prices are real where `python -m server.ingest_fares` has stored one (Aviasales cached prices) and an estimate from a distance model elsewhere. Every result carries `is_estimate`, `snapshot_at`, `sources`, `real_fares` and `total_fares`; a real price always wins over an estimate for the same route.

## Server files

- `server/app.py`: routes, and serves the site (only html, js and css in the repo root)
- `server/optimizer.py`: prices each traveller from their own origin, checks visas, ranks destinations, and builds the trip cost for a list of stops
- `server/costs.py`: the price-level model for stay, food and transport, the visa-fee table, and the per-person breakdown
- `server/visa.py`: group visa rules (a port of `visa.js`)
- `server/schema.sqlite.sql`, `server/schema.postgres.sql`, `server/db.py`, `server/seed.py`: database (SQLite by default, Postgres when `DATABASE_URL` is set). Seeding refreshes places, visa rules and estimated fares and never touches real fares
- `server/ingest_fares.py`: the price job, see below
- `tools/export_data.js`: turns the JS data files into the JSON the seed reads

## Files

- `index.html`: page structure, the top bar, the home page, the two pages with side menus, and the helper
- `styles.css`: palette, fonts and layout (off-white page, Newsreader titles and tabs, DETOUR logo)
- `app.js`: page switching through the URL hash (`#home`, `#plan`, `#review`) and the helper

## Planned

- Each booked trip gets its own side menu and an insights section: best time to visit, geopolitical situation, weather.
- The helper takes real actions (opening pages, filling in forms, running searches) once it has been given permission.

## Accounts

Email and password. Passwords are stored as scrypt hashes, sessions as a random token in an HttpOnly cookie (only its hash is stored),
and 5 wrong passwords in 15 minutes lock a log-in for a while. The browser keeps a local copy of saved trips, travellers, loyalty and
discounts, trackers and currency (`auth.js`) and sends changes to the server while someone is signed in; the last change wins if two
devices disagree. Logging out clears those copies from the browser. There is no password reset or email check yet (they need an email
service). Try the browser side against a running server with `node tools/check_auth_flow.js`.

## Database

Local: SQLite file `server/detour.db`, nothing to set up. Production: Postgres on [Neon](https://neon.com) (free tier, does not expire),
selected by the `DATABASE_URL` environment variable (use the pooled connection string, it ends in `?sslmode=require`).

## Real prices

`python -m server.ingest_fares` asks the Aviasales Data API (Travelpayouts) for the cheapest cached one-way price of every route
for two months (default: from next month, `--months` changes it) and stores the cheapest overall plus the cheapest per departure day, with `is_estimate = 0`. Needs `TRAVELPAYOUTS_TOKEN` (environment or `.env`) and
`DATABASE_URL` for the production database. Options: `--month 2027-01`, `--origins Spain,Dubai`, `--dry-run`.
`.github/workflows/refresh-fares.yml` runs it every Monday and can be started by hand from the Actions tab. Its secrets are
`DATABASE_URL` and `TRAVELPAYOUTS_TOKEN`. A route with no cached price is built from two real legs through a hub city when one makes sense (shown as `via_hub`, never a detour of more than 1.6x the direct distance), and only then falls back to the estimate. Set `AVIASALES_MARKER` to your Travelpayouts partner id to add it to the fare links. Stays are still modelled.

Price tracking: the weekly job also adds one history point per route and month (`fare_history`), and
`.github/workflows/track-prices.yml` runs `python -m server.ingest_fares --tracked` every day, re-checking only the routes
people follow (one request per route and month, shared between people tracking the same route). The Flight tracker draws only
real prices; a route with none yet says so. A person sees a target alert as a green card in the tracker; there are no emails yet.

Tests: `python -m unittest discover -s server/tests -t .` (`pip install py-pglite` also runs the checks on a real Postgres).

## Deploy (Render)

`render.yaml` describes one free web service. In Render: New > Blueprint > pick this repo. The seed data in `server/seed/` is committed, so the
host does not need node; regenerate it with `node tools/export_data.js` whenever the JS data files change. The free plan sleeps after 15 minutes
without traffic (the first request after that takes about a minute) and its disk is temporary. Set `DATABASE_URL` (Neon) in the service's
Environment tab and everything persists, real fares included; without it the SQLite database is rebuilt on every start.

### Trip cost

Per person: flights + stay + food + local transport + visa fee, each line labelled by how sure it is. `server/costs.py` is the only place that works it out; screens only draw it (`costs.js`).

- **Flights**: `live` (Google Flights through SerpApi), `cached` (a real fare seen in other people's Aviasales searches, with the day it was seen) or `estimate`. The screen sends the price it already shows; the server labels it.
- **Stay, food, transport**: always `estimate`. One formula on the World Bank price level index (International Comparison Program 2021, world average = 100, read from Wikipedia's "List of countries by price level" on 2026-11-24 and checked on 7 countries): stay = 6 + 0.25 × level euros a night (a bed in a budget shared room), food = 5 + 0.22 × level a day, transport = 2 + 0.06 × level a day. Food and transport count per night of the stay. The model knows the country, not the city or the season, so expect roughly ±35%. A destination country missing from `PRICE_LEVEL` silently gets the world average; a test fails when a new destination has no level.
- **Visa fee**: `published`, from `VISA_FEES` in `server/costs.py`: only fees checked against a page, each with its link, the day it was checked (`FEES_CHECKED`) and what it was checked with. Visa free is `none` (€0). Any other case is `unknown` ("not priced yet"), left out of the total and named in `unpriced`; nothing is guessed. A Schengen visa is charged once per trip. ETIAS (€20) is not charged: the EU says it is not in operation. Fees are converted at the same fixed example rates the app uses (`PER_EURO`).
- **To update a fee**: change its entry in `VISA_FEES`, set `FEES_CHECKED`, and re-read the page. Fees checked on 2026-11-24: Schengen €90, UK ETA £20 and Standard Visitor visa £135, Kenya eTA $30, Egypt $30, Jordan 40 JOD, Azerbaijan e-Visa $25, Japan ¥15,000 (since 1 July 2026). Egypt and Jordan rest on travel sites or news reports of the official page, and say so.
- **Where it shows**: Book flights (a panel under the price note, using the cheapest flight on the page; no visa fee there because that form has no passports), the Book this trip page (every traveller's own visa fee, with links), and every card and total that adds up a trip (now flights + stay + food + transport, without visa fees).

The stay stored in `fares.stay_nightly_eur` is no longer read: `fares_from` and `search` take every daily cost from `costs.py`, so real-fare rows that were ingested earlier do not need reseeding.

### Booking links and commission

Detour sends people to Aviasales (flights) and Booking.com (stays) and earns commission on bookings made through its links. Flight links need only
`AVIASALES_MARKER` (the Travelpayouts partner id) on Render. Stay links are plain Booking.com searches, which earn nothing, until Booking.com is joined
in Travelpayouts and these are set on Render as well: `TRAVELPAYOUTS_TOKEN` (the API token) and `TRAVELPAYOUTS_TRS` (the project id, a number shown in the
project's settings). The server then turns each link into a Travelpayouts partner link through their links API (cached 12 hours, falls back to the plain
link if the service says no). Check it works: open a Book button, and the flight address should contain `marker=` plus your id; clicks then show in the Travelpayouts statistics.

### Live flight prices (Book flights)

The cached prices (Aviasales Data API) are other people's old searches, so they only rank places. The Book flights screen asks for the real
thing: `server/live.py` searches Google Flights through [SerpApi](https://serpapi.com) for the exact route and dates and the page draws real
airlines, times and stops. Set on Render:

- `SERPAPI_KEY`: your SerpApi API key. Without it the screen falls back to the cached fare and says so. `GET /api/health` shows `"live_prices": true` when it is set.
- `SERPAPI_MONTHLY_LIMIT` (default 240): searches Detour may pay for in a month. The free plan has 250 a month and 50 an hour, a Starter plan 1,000 for $25. Spent searches are counted in the `live_usage` table, so a restart does not reset the count. Reusing a result (15 minutes, `SERPAPI_CACHE_MINUTES`) is free.
- `SERPAPI_DEEP_SEARCH` (default 1): matches what Google Flights shows in a browser but is slower; set 0 for faster, less exact results.

One visitor can make 20 live searches an hour. Clicking a flight on Book flights opens it on Google Flights (`server/gflights.py` builds the address; Google has no per-flight link, so the page is filtered to that airline and stops). Aviasales links with your partner marker are still used on the Book this trip page.
Check pages without a browser: `tools/check_live_flights.js` (the card logic) and `tools/check_flight_page.js` (the real page in jsdom).
