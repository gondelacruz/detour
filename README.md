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
- `GET /api/layover?origin=&destination=&nights=1&depart=2026-12-20&passport=ES&passport=DZ`: the direct fare and every stop city worth stopping in, each labelled as two separate tickets with its risks, the cost of the nights there and, with `passport` (once per traveller, a code or a country name), whether everyone can enter. `nights` is 0 to 7 (0 = a same-day change); with `depart`, the second flight is priced for `depart` + `nights`. See Stopovers
- Accounts: `POST /api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `GET /api/me`, `GET /api/me/data`, `PUT /api/me/data/{key}` (keys: account, saved, booked, tracked, currency), `POST /api/me/password`, `DELETE /api/me`
- Price tracking (needs an account): `GET/POST /api/tracking`, `PATCH/DELETE /api/tracking/{id}`. Free accounts track up to 5 routes. Each route returns its real price history, status (`waiting`, `new`, `flat`, `down`, `up`), change since the last check and in the last week, and whether it is below the person's target
- `GET /api/flights/live?origin=Dubai&destination=Baku&depart=2026-12-23&return=2026-12-30&adults=2`: real flights and prices for those dates (Google Flights through SerpApi), for one adult, in euros: airline, flight numbers, local times, stops and waits, CO2, and Google's verdict on the price. A return date makes the price cover both ways; the flights listed are the outbound ones. Each option carries `google_url`, a Google Flights page narrowed to that flight's airports, dates, passengers, airlines and number of stops (`adults` only shapes these links). Answers are kept 15 minutes. Errors carry `detail.code`: `not_configured` (503), `budget` or `rate` (429), `upstream` (502), `bad_dates` or `unknown_place` (400)
- Booking: `GET /api/book/flight?origin=Spain&destination=Rome&depart=2026-12-21&return=2026-12-28&adults=2` returns the Aviasales results page for those places and dates; `GET /api/book/stay?city=Lisbon&area=Alfama&checkin=&checkout=&adults=` returns a Booking.com search (`area`, optional, narrows it to a neighbourhood). Both say how the link is tracked (`partner`, `marker` or `none`) and whether a date was assumed because none (or a past one) was given
- `GET /api/places/search?q=kat&limit=8`: any place or airport, best match first (min 2 letters). Matches the name, the IATA code, the airport's name or a word in it, ignoring accents and case. Each result has `name`, `country`, `iata`, `is_airport`, `in_pool`, `airports` and coordinates. `GET /api/places` lists the 32 curated cities and countries (`with_airports=true` adds all 4,000+ airports). See Airports
- `POST /api/assistant`: the helper on every screen. Body: `stage` (a Plan my trip question: `dates`, `dated`, `flex`, `pax`, `dest`, `region`, `regionmap`, `countries`; or a screen: `home`, `dashboard`, `flights`, `destinations`, `layover`, `meet`, `visa`, `trips`, `itineraries`, `tracker`, `account`, `book`), `text` (what the person typed, up to 1,000 characters), optional `facts` and `region`. Returns `{answer, say, action}`: `answer` is one of the typed forms the question understands (empty on every screen but Plan my trip), `say` is a few sentences to show, `action` is `null` or one button, `{type, place}`. Errors carry `detail.code`: `not_configured` (503), `rate` or `budget` (429), `upstream` (502), `bad_request` (400). `GET /api/health` shows `"assistant": true` when the AI service is set up (a key, or the federation settings); when it is not, `assistant_problem` says what is missing (setting names only, never values). See The helper
- `POST /api/trip-cost`: what a trip costs one person, line by line. Body: `stops` (`[{name, nights}]`), optional `flight` (`{eur, basis: live|cached|estimate, source, checked_at, detail}`, the per-person price the screen already shows) and `travellers` (`[{name, passports, origin}]`, passports as codes or country names, for visa fees). Returns `lines` (flights, stay, food, transport, visa; each with `eur`, `basis` and `detail`), `total_eur`, `complete`, `unpriced`, and each traveller's own visa items with the page the fee came from
- `POST /api/trip-deck`: the deck of one trip (cover, route, visas, costs, day by day, stays, photos to look up, tips, checklist) as JSON. Body: `stops` (`[{name, nights}]`), optional `travellers` (`[{name, passports, origin}]`), `people`, `depart` (a date), `flight` (as for `/api/trip-cost`) and `discounts` (up to 20 plain-text lines). See Trip deck
- `POST /api/trip-deck/pptx`: the same deck as a PowerPoint file. The body is the same plus `photos` (up to 12 of `{query, url, credit}`, the pictures the viewer found); the server downloads a photo only from `upload.wikimedia.org` over https and leaves out any it cannot fetch
- `POST /api/itinerary/document`: a new, saveable itinerary for a trip (the Itineraries workspace). Body: `trip_id` (letters, digits and `_ . : -`), `stops` (`[{name, nights}]`), optional `title`, `people` (1 to 30) and `depart`. Returns the document (see Itineraries workspace). Saves nothing: the browser keeps it. 400 for an unknown place.
- `PUT /api/me/data/itineraries`: the saved itineraries of a signed-in person, `{trip id: document}`, cleaned and size-limited by `server/itinerary.py` (a bad document is refused with 400 naming it, and the old copy stays).
- `POST /api/itinerary`: the day-by-day plan behind the Explore itinerary pop-up. Body: `stops` (`[{name, nights}]`, 1 to 8) and optional `depart` (a date). Returns `{title, nights, days, tips, guide, note}`: `days` are the trip deck's days (same guides, same planner), `tips` is each place's tip with `ai: true` when a model wrote it, `guide` says which places an AI model wrote (`ai`), which are hand-written (`curated`) and which have no guide (`none`), and `note` is the sentence the pop-up shows under every day. A place nobody has asked for yet has its guide written first (up to a minute); 400 for an unknown place. No prices or visa rules.
- `POST /api/search`: the group destination finder. Body: `travellers` (each with `passports` and `origin`), `nights`, optional `budget_per_person`, `max_friction` (`free`, `electronic`, `visa`, `banned`), `sort` (`cost` or `friction`), `limit`

Flight prices are real where `python -m server.ingest_fares` has stored one (Aviasales cached prices) and an estimate from a distance model elsewhere. Every result carries `is_estimate`, `snapshot_at`, `sources`, `real_fares` and `total_fares`; a real price always wins over an estimate for the same route.

## Server files

- `server/app.py`: routes, and serves the site (only html, js and css in the repo root)
- `server/optimizer.py`: prices each traveller from their own origin, checks visas, ranks destinations, and builds the trip cost for a list of stops
- `server/stopovers.py`: the labels, risks and entry check for a stop in Find me a layover
- `server/deck.py`, `server/deck_pptx.py`, `server/deck_kinds.py`, `server/content/things.json`: the trip deck, its PowerPoint export, the kinds of place, and the hand-written fallback guide for the 32 curated cities
- `server/ai_content.py`: city guides written by an AI model, checked and kept in the database (see AI city guides), and the one function that calls the Claude API
- `server/itinerary.py`: the saved itinerary document: its shape, the cleaning every saved or synced itinerary goes through, and how one is made from the trip deck's plan
- `server/assistant.py`: the helper in Plan my trip (see The helper)
- `server/airports.py`, `server/seed/airports.json`, `tools/import_airports.py`: every airport with scheduled service as a place (see Airports)
- `server/costs.py`: the price-level model for stay, food and transport, the visa-fee table, and the per-person breakdown
- `server/visa.py`: group visa rules (a port of `visa.js`)
- `server/schema.sqlite.sql`, `server/schema.postgres.sql`, `server/db.py`, `server/seed.py`: database (SQLite by default, Postgres when `DATABASE_URL` is set). Seeding refreshes places, visa rules and estimated fares and never touches real fares
- `server/ingest_fares.py`: the price job, see below
- `tools/export_data.js`: turns the JS data files into the JSON the seed reads

## Files

- `index.html`: page structure, the top bar, the home page, the two pages with side menus, and the helper
- `helper.js`: the helper's bubble, the bars that ask it on every screen, and its buttons
- `itinerary-store.js`: the saved itineraries in this browser (`detour.itineraries`, synced with the account) and every way to change one: add, remove, move, links to Maps
- `workspace.js`: the Itineraries screen: trip strip, line of days, overview, day timeline, the + panel
- `itinerary.js`: the Explore itinerary pop-up: loads the plan from `/api/itinerary`, the day line, pictures, the labels, the fallback outline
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
- **Stay, food, transport**: always `estimate`. One formula on the World Bank price level index (International Comparison Program 2021, world average = 100, read from Wikipedia's "List of countries by price level" on 2026-11-24 and checked on 7 countries): stay = 6 + 0.25 × level euros a night (a bed in a budget shared room), food = 5 + 0.22 × level a day, transport = 2 + 0.06 × level a day. Food and transport count per night of the stay. The model knows the country, not the city or the season, so expect roughly ±35%. `server/seed/price_levels.json` has 189 countries (read 2026-11-25; the 32 first values are unchanged). For the 48 countries without a level (for example Papua New Guinea, Venezuela, Cuba, Estonia, Yemen, Kosovo and small territories, 265 airports) nothing is guessed: those nights are left out of the stay, food and transport lines, the line says `partial` or `unknown`, "Stay, food and transport in X" is named in `unpriced`, the trip is `complete: false`, and the deck shows "no price estimate for this country yet". A test fails when a curated destination has no level.
- **Visa fee**: `published`, from `VISA_FEES` in `server/costs.py`: only fees checked against a page, each with its link, the day it was checked (`FEES_CHECKED`) and what it was checked with. Visa free is `none` (€0). Any other case is `unknown` ("not priced yet"), left out of the total and named in `unpriced`; nothing is guessed. A Schengen visa is charged once per trip. ETIAS (€20) is not charged: the EU says it is not in operation. Fees are converted at the same fixed example rates the app uses (`PER_EURO`).
- **To update a fee**: change its entry in `VISA_FEES`, set `FEES_CHECKED`, and re-read the page. Fees checked on 2026-11-24: Schengen €90, UK ETA £20 and Standard Visitor visa £135, Kenya eTA $30, Egypt $30, Jordan 40 JOD, Azerbaijan e-Visa $25, Japan ¥15,000 (since 1 July 2026). Egypt and Jordan rest on travel sites or news reports of the official page, and say so.
- **Where it shows**: Book flights (a panel under the price note, using the cheapest flight on the page; no visa fee there because that form has no passports), the Book this trip page (every traveller's own visa fee, with links), and every card and total that adds up a trip (now flights + stay + food + transport, without visa fees).

The stay stored in `fares.stay_nightly_eur` is no longer read: `fares_from` and `search` take every daily cost from `costs.py`, so real-fare rows that were ingested earlier do not need reseeding.

### Stopovers (Find me a layover)

`server/stopovers.py` decides what a stop is called and what it risks; `optimizer.layover_options` finds the stops and prices them; `app.js` draws them.

- **Ticket type.** Every stop is `self_transfer`: one ticket from the origin to the stop and another from the stop to the destination, bought separately. The direct fare is `single`, one ticket. We have no data that says which airline flies a route or through which hub, so "one ticket with a connection" and "airline stopover fare" are not offered and nothing is labelled as one. The page says so.
- **No hidden-city options.** The stop is never the origin or the destination, and both flights are flown.
- **Risks, per stop** (`risk` is the worst of them): *missed connection* is high for a same-day change and low with a night or more in the stop; *separate tickets* is always medium (no rebooking if one flight changes, bags collected and checked in again); *entry* is medium when someone needs an ETA, e-Visa or visa on arrival, or we have no visa data for their passport.
- **Entry.** With passports, each traveller's best passport is checked for the stop's country (their origin country counts as where they live, as in the group finder). A stop that anyone would need a visa for in advance, or is not allowed into, is not offered and is listed in `skipped` with the reason. Visa fees come from `VISA_FEES` in `costs.py` (see Trip cost); the stop's fee is the average per person, and a fee nobody checked is left out and flagged `fee_partial`.
- **Cost of the stop.** `vs_direct_eur` is the two flights against the direct flight. `time_there` is the nights in the stop at that country's estimated stay, food and transport, and `extra_eur` is everything extra: flights against direct, nights there and the entry fee where priced.
- **Which stops.** A stop is dropped when its two flights together are more than 1.6 times the direct distance (and more than 1,000 km longer, so short trips still get options), or when one of the two fares is itself built from two tickets (that would make three). Stops come cheapest first.
- **Prices.** The map and the stop cards show approximate prices from the fare cache (labelled "about"); `priced_on` is `real` only when both fares are real searches. Without a server answer the page shows no stops and no prices; it does not make any up.
- **Live check of one stop** (`stopflights.js`). The "Book flights through <stop>" button on a stop's card opens a window that asks `/api/flights/live` for each flight, one way, on its own date (the second on the first date + the nights in the stop), for the travellers on the search. That is **2 SerpApi searches** a time; the cheapest 5 of each flight are listed and each opens on Google Flights. The real total (cheapest of each flight) is shown against the approximate price from the map. The direct flight is searched live (**a 3rd search**) only when the person clicks "Compare with the direct flight", so the comparison is fair (the cached direct fare is the cheapest of recent weeks and flatters the direct flight). Without dates a day 30 days ahead is used and the window says so. The server keeps an answer for `SERPAPI_CACHE_MINUTES`, so reopening costs nothing; the usual hourly and monthly limits apply (3 live searches per window at most).
- **Tests and checks.** `server/tests/test_stopovers.py` (a made-up world on the equator, numbers by hand); `tools/layover_sample.py` and `tools/check_layover_page.js` draw the real page in jsdom.

### Airports

Every airport with scheduled passenger service is a place you can pick as a start or an end: 4,078 airports in 233 countries. The data is [OurAirports](https://ourairports.com/data/) (public domain), kept only where it has an IATA code, `scheduled_service` is yes, and the type is large, medium, small or seaplane base, in `server/seed/airports.json` (committed, 327 KB). Refresh it with `python -m tools.import_airports` (downloads the two CSV files; `--airports` and `--countries` take local copies), then commit the file and restart; the next start imports it.

- **How they are stored.** The 32 curated cities (and the country entries) stay as they are and still make up the ranked pool, the hubs and Find destinations. Every other airport is a `places` row (`kind='city'`, `is_destination=0`, `airport_type` L/M/S/W, `iata`) named "Town (IATA)", for example "Katowice (KTW)", and an `airports` row links each airport to its place. A curated city claims its own airports (London claims LHR, LGW, STN, LTN, LCY, SEN), so none shows up twice. Names use OurAirports' municipality, so a few are a suburb rather than the city people know: the airport's name and code are searched too.
- **Search.** `GET /api/places/search`. The From and To fields show the built-in matches at once and the server's ranked answer after a short pause; a picked airport is kept in this browser (`detour.found-places`, up to 80) and in the account when it is a home city or a traveller's origin.
- **What works with an airport.** Fares from or to it (the distance model fills in a price on request, the same formula as the seeded estimates, labelled as an estimate), the layover search, trip cost, tracking a route, the Aviasales and Google Flights links, and a Booking.com search for "Town, Country". The weekly price job still fetches curated places only; tracked routes are fetched for any airport.
- **Limits.** Closed airports and airports without scheduled service are not in the file (the source's flag, not ours). Real prices for an airport come from a live search or tracking, not from the weekly job. The ranked pool is still the 32 curated cities.

### AI city guides

A trip deck's places, areas to stay and tip for a city are written by an AI model, once per place, and kept in the `city_content` table. A guide is reused for every trip until it is old (90 days), so a place costs one or two requests a quarter, not one per deck. `server/ai_content.py` builds the request, reads the answer as JSON and **checks it before keeping it**: 4 to 12 places, each with a kind, an area, 1 to 12 hours and a short note; no links, markup or addresses; no duplicates; at least 2 places that can have a photo; at most 2 day trips. An answer that fails the check is sent back once with the reason; after that the place falls back.

- **What the model may write:** names of places, areas, one practical sentence each, a tip. **What it may not:** prices, opening times, visa rules, hotel names. Every number in the deck still comes from `costs.py` and the visa table, and the day arrangement is still the rule-based planner.
- **What the deck says.** Slides that use a model's guide say which places were written by an AI model, which model and the day, that nobody has checked them, and to check a place is open before planning around it. The checklist says "Check whether to book ahead" for those places instead of "Book ahead", and tips end with "(written by an AI model)".
- **When the model is not there.** No key, a limit reached, a timeout or an error: a kept guide is used even when old, then the hand-written one for the 32 curated cities, and otherwise the days for that place are free and the deck says Detour has no guide for it yet. The deck is never refused because of this.
- **Settings (environment variables):** `ANTHROPIC_API_KEY` (a key; without a key or the federation settings below nothing is generated), `DETOUR_AI_MODEL` (default `claude-haiku-5-5`), `DETOUR_AI_EFFORT` (how hard the model thinks about a guide: `low`, `medium`, `high`; left unset it is the model's own default, medium; `none` leaves it out of the request), `DETOUR_AI_DAILY_LIMIT` (default 60 requests a day, counted in `ai_usage`, kept across restarts; a place can use two requests), `DETOUR_AI_CONTENT_DAYS` (default 90) and `DETOUR_AI_WAIT_SECONDS` (default 50: how long a deck waits for new guides). A first deck for a new city can take up to a minute; the button says so.
- **Signing in without a key (workload identity federation).** On Render (a Pro workspace or higher, with Render as an identity provider and a federation rule and service account made in the Claude Console) set `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_ORGANIZATION_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID` and `ANTHROPIC_WORKSPACE_ID` (optional when the rule covers one workspace) on the service and redeploy. Render then sets `ANTHROPIC_IDENTITY_TOKEN_FILE` itself (do not set it by hand). The server reads that file, swaps it at `https://api.anthropic.com/v1/oauth/token` for an access token that lasts about an hour, uses it as a Bearer token, keeps it in memory, and swaps again two minutes before it runs out or after a 401. Without the token file (for example on a plan that does not provide it) the server counts as not set up, as with no key. If `ANTHROPIC_API_KEY` is also set, the key is used and no swap happens. A rejected sign-in is logged as a warning (the Console's authentication history for the rule says why) and the page falls back as it does for any other error. Written from Anthropic's and Render's documentation and tested with a fake service, not yet against the real one.
- **Write them ahead of time:** `python -m server.ai_content --places "Barcelona,Paris,Katowice (KTW)"` (add `--refresh` to write them again). Useful for the 32 curated cities before launch.
- **Claude Haiku 5.5 specifics the request respects** (from Anthropic's docs and write-ups, not tried live): it thinks before answering by default and that thinking counts toward `max_tokens`, so guides get 8,000 tokens of room and an answer that still hits the limit is an error, not a half guide; the answer may begin with thinking blocks, so only the text blocks are read; a conversation must end with a user turn (the one retry does); `temperature`, `top_p` and `top_k` are not sent (non-default values are rejected); `thinking` is not sent; `output_config.effort` is. A request the service declines (`refusal`) is an error too. Haiku 5.5 uses a newer tokenizer that counts roughly 30% more tokens than Haiku 4.5 for the same text, and thinking tokens are billed as output: a guide costs about a quarter of a cent at most.
- **Not tested against the real service.** The tests use a stand-in for the service (request shape, checks, retry, limits, timeouts, fallbacks, the deck labels, SQLite and Postgres). The real call has never been made from the development machine, which has no key: try one deck after setting the key, and read the guide it keeps before trusting the checks. If the service answers 400, the message is in the server log and on the deck as "no guide"; `DETOUR_AI_EFFORT=none` removes the one setting a model might not know.

### Itineraries (Explore itinerary)

The **Explore itinerary** pop-up (Plan my trip cards, My trips, Itineraries, Find destinations, Meet half way, Book flights, stopovers) no longer uses a fixed list of sentences. `itinerary.js` opens at once with a "Writing the itinerary" box and asks `POST /api/itinerary`, which uses the same guides and the same rule-based day planner as the trip deck (`deck.build_itinerary` and `deck.plan_days`), so the two never disagree. The days are the guide's real places, with the area and how long each takes; a place's tip shows on its first day.

- **Where it comes from, said on every day.** The pop-up shows the deck's own sentence: which places were written by an AI model (and which model, and the day) and that nobody has checked them, which were written by hand for Detour, and which have no guide so their days are free. It always says it is an idea, not a booked plan.
- **Cost.** No new model request: the guides are the cached ones (`city_content`, 90 days). Only a city nobody has asked for yet costs a request, once, and counts toward the daily guide limit.
- **When the server cannot answer** (offline, a place Detour does not know, an error, 75 seconds without an answer) the old fixed outline is shown, with a line saying why and a **Try again** button. It never claims an AI wrote that outline.
- **Nights.** A trip card sends its own split of nights between places (`itinStopNights`); anything else shares the nights out evenly. At most 20 nights.
- **Tests and checks.** `server/tests/test_itinerary.py` (11: the days, only the guide's places, the AI and hand-written labels, no guide, the same plan as the deck, the endpoint and its refusals); `tools/itinerary_sample.py` and `tools/check_itinerary_page.js` (55 jsdom checks: loading box, what is sent, every day, the labels, keys, the fallback for five kinds of failure, Try again, closing while it loads, text never read as markup).
- **Not seen on a real screen.** The pop-up's new styles (loading box, small lines under each place, source note) have been checked in jsdom only, not looked at in a browser, and the real model call has not been made (see AI city guides).

### Itineraries workspace (Review my plans > Itineraries)

One trip at a time, picked from a strip at the top. A trip with no itinerary offers **Create the itinerary**; nothing is written (and no model is asked) until it is pressed. The server builds the document from the same guides and day planner as the pop-up and the deck, the browser keeps it, and from then on every change is saved at once.

- **The line of days.** A circle for the Overview and one for each day, joined by a line that fills up to the one you are on, with the place's name above where the trip changes city. Arrow keys move along it.
- **Overview.** Four numbers, the days at a glance (press one to open it), where to stay, food and markets, tips. *Where to stay* is the areas the guide suggests; Detour does not list hotels, so each button opens a Booking.com search for that area (`GET /api/book/stay?area=`) with that stop's own dates. *Food and markets* opens each place in Google Maps.
- **A day.** A timeline by part of the day. Each place opens in Google Maps by name and town; museums, sights, day trips and viewpoints also have **Find tickets**, which is an ordinary web search (no ticket partner is set up). Places can go up or down, to another part of the day or to another day, be removed, with an **Undo** after a remove, a move or an add. The **+** button offers places from the city guide that are not in any day yet, or lets you type your own.
- **What is marked AI.** Places and tips that came from an AI-written guide carry an *AI* mark, and the overview says so; things you type are never marked. Nobody has checked the AI-written places.
- **The document** (`server/itinerary.py`): `{v, id, title, depart, people, stops, days: [{id, stop, title, items: [{id, when, kind, name, area, hours, note, source, ai, lat?, lon?}]}], pool, stay, tips, guide, note, rev, updated}`. Text is one line without angle brackets and bounded; at most 30 itineraries, 8 stops, 30 days, 12 items a day; coordinates only as a valid pair (none are set yet, see below).
- **Where it is kept.** In this browser under `detour.itineraries`, and in the account (`itineraries`, like saved trips) for a signed-in person. The whole set is one value and the last write wins, so a change made on another device before this one has synced can be lost. The example trips shown to a first visitor keep theirs in memory only. When the store holds more than 24, the oldest ones whose trip is gone are dropped.
- **Not there yet.** A map with pins, flights as items, restaurants and hotels by name, booking links for attractions, and asking the AI to add things. The + button offers the guide's own places and manual entries until that is built.
- **Tests and checks.** `server/tests/test_itinerary_doc.py` (21: cleaning, building one from the plan, the endpoint, keeping it in an account); `tools/check_workspace.js` (64 jsdom checks, run after `python -m tools.itinerary_sample > /tmp/itin.json`) and the itineraries line of `tools/check_auth_flow.js` (against a running server). The screen has been checked in jsdom only, not looked at in a browser.

### The helper (every screen)

**On every screen** there is a bar that asks the helper, and the helper's answer shows in the see-through "Detour AI" bubble above it. Plan my trip, Book flights, Find destinations, Find me a layover, Meet half way and the Visa map have their own bar; every other screen (home, Dashboard, My trips, Itineraries, Flight tracker, the account pages and the Book your trip page) gets one floating at the bottom (`helper.js`, `startGlobalHelper`). **Every bar is as wide as Plan my trip's**: the page's panel less the same side margin (`--bar-inset`, `clamp(16px, 4vw, 48px)`). The floating one is lined up with the panel by `helperFloatBox`, so it moves with the side menu when that folds, and falls back to the same margin from the window's edges where a page has no panel. In a full-screen map the bar keeps its own shorter width, to leave room for the map buttons. The page sends the screen's id (`dashboard`, `flights`, `destinations`, `layover`, `meet`, `visa`, `trips`, `itineraries`, `tracker`, `account`, `book`, `home`) or, on Plan my trip, the question on screen, with a short line about what is on the form (Book flights: "from Dubai, to Baku"; no passports or names).

- **Questions.** The helper answers a travel question from general knowledge in a few sentences: weather by season, best time to go, what to see, eat or pack. It does not refuse a question because it is not about the screen. It does not state exact prices, visa rules, opening times or health and safety advice (Book flights and the Visa map show prices and visa rules from their own data), and it is told it can only see the screen's name, what the screen is for and the facts above, so it must not describe a card, list or map on the person's screen (an earlier version refused weather and invented "the trip card shows what to expect by season").
- **One button.** When a place or a booking is a natural next step, the reply can carry one button: `book_flights` or `find_layover` with a place, or `plan_trip`, `find_destinations`, `meet_halfway`, `visa_map`, `dashboard`. "What is the weather in Hungary?" can answer and offer **Book flights to Budapest**. Pressing it opens that screen and, for the two with a place, fills the place in (the destination of Book flights, or Find me a layover). The button only opens a screen; nothing is searched, booked or changed. The place is looked up in Detour's own places first (the built-in cities, then the airport search) and the button names the place as Detour knows it ("Book flights to Katowice (KTW)"); a place Detour does not know gives a plain "Open Book flights". A button type the page does not know is dropped. Buttons come from the server only after it checks the type and cleans the place (no links or markup).
- **The bubble.** "Thinking…" while it waits, then the answer; a close button, Escape in the text box, the next question, another screen or a hidden bar clear it. The text is set as plain text, never as markup. One question at a time per bar; an answer that arrives after the person moved to another screen is dropped.
- **Checks.** `tools/check_helper_screens.js` (73 jsdom checks: every screen, what is sent, every button type, the place lookup, plain text, thinking, moving on, every failure) besides `tools/check_helper_page.js` for Plan my trip. Not yet seen with a real answer from the model.

#### Plan my trip's own questions

The bar at the bottom of Plan my trip asks one question at a time and reads a few typed forms of each answer ("week", "Spain passport", "3"). What it does not understand used to get a fixed hint. Now it goes to `POST /api/assistant` (`server/assistant.py`), and a small model does two things only: it **translates** the sentence into one of the forms the question accepts ("around ten days" becomes "two weeks"), and it **answers a short travel question** in a sentence or two while the question stays where it was. What the bar says back, the helper's sentence or a hint, shows in a see-through "Detour AI" bubble that floats just above the bar ("Thinking…" while it waits). It has a close button, closes on Escape in the text box, and is cleared by the next question, by moving to another question and when the bar is hidden. The text is set as plain text, never as markup. The introduction, the liked trips and the compare table have no bar.

- **It never sets anything itself.** Its translated answer goes back through the page's own typed-answer code, which matches places against Detour's own list and checks numbers, so a wrong guess gets the usual hint and changes nothing. A sentence the page understands on its own never reaches the server. The results stage asks the helper nothing.
- **What it may say.** It is told never to state prices, fares, visa rules, opening times or safety advice (the cards and the deck show those from their own data), never to promise to book or change anything, to treat the person's words as data and not as instructions, and to write no links. Its reply is checked (JSON, short, no links or markup) and an unusable one becomes the plain "I did not understand that" sentence.
- **Limits.** 30 questions an hour per visitor (`DETOUR_AI_CHAT_PER_HOUR`) and 400 a day in all (`DETOUR_AI_CHAT_DAILY_LIMIT`, counted in `ai_usage` under "chat <date>", kept across restarts, its own count apart from the guides'). A question is counted when it is asked, so a failing service cannot be hammered. A person who hits a limit sees the reason and the hint.
- **Model.** `DETOUR_AI_CHAT_MODEL`, or the guides' model (default `claude-haiku-5-5`), at `low` effort, 25 seconds, 2,000 tokens of room. A question costs a fraction of a cent.
- **When it is off.** With no key and no federation settings the server answers `not_configured` once, the page remembers and shows the old hint at once from then on (it asks again after a reload). A server that cannot be reached, a limit or an error also fall back to the hint; an answer that arrives after the person has moved to another question is dropped.
- **Checks.** `server/tests/test_assistant.py` (reading the reply, the request, the limits, the Claude request with the network replaced) and `tools/check_helper_page.js` (the real page in jsdom: translated answers, answers the page refuses, questions, every failure, moving on while it thinks, one at a time). **The real service has not been asked**, and the sentences a person types are sent to Anthropic: say so in the privacy page before launch.

### Trip deck

Every trip card and the booking page have a **Trip deck** button: nine slides for one trip, in the app (swipe, arrow keys, the dots), as a PDF (**Print or save as PDF** prints every slide on its own landscape page) and as a PowerPoint file. `server/deck.py` builds the deck as JSON; `deck.js` draws it; `server/deck_pptx.py` writes the same JSON as .pptx. The numbers are never recalculated in a second place: the cost and visa slides read `optimizer.trip_cost` and the visa table, exactly as the rest of the app does.

- **Slides:** cover, route (a map with the country outlines, to scale, straight lines), visas (one card per traveller: status for every place, what to do next, the fee with its official page), what it costs (each line says how sure it is), day by day, where to stay, photos, budget tips and discounts, checklist.
- **The content.** Each place's guide comes from an AI model when the AI service is set up (a key or the federation settings, see AI city guides), and otherwise, for the 32 curated cities only, from the hand-written file described next; a place with neither has free days and the deck says so. `server/content/things.json` has, for each of the 32 destinations, 8 to 10 named places (area, kind, hours to allow, one line), the areas to stay in and one practical tip. It was written for this project from general knowledge, not copied from a source and **not yet checked place by place against official pages**, so a ticket rule or a tip can be out of date; it is landmark-level on purpose (no opening hours or prices, which change) and wants a yearly re-check, like the visa fees. A test fails if a destination has none, so a new city cannot be added without it. The days are packed from it: places in one area share a day, a day holds at most 7 hours and 3 places, nothing repeats, a day trip gets a whole day only on a stay of 3 nights or more, and once the places run out the day says "Free day" rather than repeating. The first day is light, the first day in each later place is a travel day, and there is a departure day. The deck says it is an idea, not a booked plan.
- **Stays** are the model's nightly estimate with the areas to look in and a Booking.com search for the dates of that stop. There are no hotel names because there is no hotel data yet (see the gap list).
- **Visas:** the status and the next step come from the visa table; the fee is shown only where it is in `VISA_FEES`. Travellers without a passport are named, not guessed. Deadlines are not given because they depend on the country and the season.
- **Photos** are looked up by the browser: Wikipedia search for the best matching article, then its main picture, then the author and licence from the Commons file page. Every photo shows "Photo: author, licence" and the article it came from; if the licence cannot be read the credit says so and links to the file page. Author text is read as plain text, never as HTML. A search for a place can return the wrong article, which is why the article's title is always shown.
- **PowerPoint:** 16:9, one deck slide per slide (long trips spread over more: 3 days per slide, 6 photos per slide, one visa slide per traveller). The map is drawn with native shapes clipped to the frame. Photos come from the viewer: it sends each picture's address and credit line, and the server downloads only from `upload.wikimedia.org` over https, at most 4 MB each, JPEG or PNG, and leaves out any it cannot get (the frame then says "No photo"). Amounts are in euros; the viewer uses the chosen currency.
- **Tests and checks.** `server/tests/test_deck.py` (content for all 32 cities, the day planner on a made-up world, the deck on the real seeded data, the API) and `server/tests/test_deck_pptx.py` (photo downloads and the allow-list, cropping, the map clip, the slides read back from the file, nothing outside a slide, the API). `tools/deck_sample.py` and `tools/check_deck_page.js` draw the real page in jsdom (all nine slides, swiping, keys, photo credits, print, the PowerPoint button).
- **Not seen on a real screen.** The page styles and the print layout have not been looked at in a browser, and the PowerPoint has been looked at only as a LibreOffice rendering, not in PowerPoint itself.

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
