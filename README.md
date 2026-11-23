# Detour

Group trip planner for students and budget travelers. Current state: the app shell with a home page, two pages (Plan a trip, Review my plans) with side menus, and the floating helper button. Features come next.

## Run it

No install step. From this folder:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000 in your browser.

## Files

- `index.html`: page structure, the top bar, the home page, the two pages with side menus, and the helper
- `styles.css`: palette, fonts and layout (off-white page, Newsreader titles and tabs, DETOUR logo)
- `app.js`: page switching through the URL hash (`#home`, `#plan`, `#review`) and the helper

## Planned

- Each booked trip gets its own side menu and an insights section: best time to visit, geopolitical situation, weather.
- The helper takes real actions (opening pages, filling in forms, running searches) once it has been given permission.
