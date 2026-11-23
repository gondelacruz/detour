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
- `POST /api/search`: the group destination finder. Body: `travellers` (each with `passports` and `origin`), `nights`, optional `budget_per_person`, `max_friction` (`free`, `electronic`, `visa`, `banned`), `sort` (`cost` or `friction`), `limit`

Prices are an estimate from a distance model until a real flight source is connected. Every result carries `is_estimate`, `snapshot_at` and `sources`.

## Server files

- `server/app.py`: routes, and serves the site (only html, js and css in the repo root)
- `server/optimizer.py`: prices each traveller from their own origin, checks visas, ranks destinations
- `server/visa.py`: group visa rules (a port of `visa.js`)
- `server/schema.sql`, `server/db.py`, `server/seed.py`: database
- `tools/export_data.js`: turns the JS data files into the JSON the seed reads

## Files

- `index.html`: page structure, the top bar, the home page, the two pages with side menus, and the helper
- `styles.css`: palette, fonts and layout (off-white page, Newsreader titles and tabs, DETOUR logo)
- `app.js`: page switching through the URL hash (`#home`, `#plan`, `#review`) and the helper

## Planned

- Each booked trip gets its own side menu and an insights section: best time to visit, geopolitical situation, weather.
- The helper takes real actions (opening pages, filling in forms, running searches) once it has been given permission.

## Deploy (Render)

`render.yaml` describes one free web service. In Render: New > Blueprint > pick this repo. The seed data in `server/seed/` is committed, so the
host does not need node; regenerate it with `node tools/export_data.js` whenever the JS data files change. The free plan sleeps after 15 minutes
without traffic (the first request after that takes about a minute) and its disk is temporary, so the SQLite database is rebuilt on every start.
Anything that must survive restarts (accounts, favorites, real fares) needs a Postgres database or a paid disk.
