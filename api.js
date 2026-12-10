/* Talks to the Detour server (server/app.py).
   Every call falls back to the mock data when the server cannot be reached, so the site still works when it
   is opened without the server, for example with python3 -m http.server. */

const API_TIMEOUT_MS = 4000;

/* Leaving a screen stops what it was waiting for: a flight search, or the AI thinking. A screen is a tab of the app (Book
   flights with its maps is one screen), so a search that moves from the list to the map goes on. A request made on a screen
   passes its controller to screenWatch; when the person goes elsewhere it is aborted and marked `left`, and its caller
   never hears back (screenGone), so nothing turns up later on the screen they left. The 'detour:screen-left' event lets
   a screen clear its own "Searching" and "Thinking" signs. */
const SCREEN_NOW = { ctrl: new AbortController(), group: null };
function screenGroup() {
  const [key, sub] = location.hash.replace('#', '').split('/');
  if (typeof pnTabOf === 'function') { const tab = pnTabOf({ key: key || 'home', sub: sub || '' }); if (tab) return tab; }
  return `${key || 'home'}/${sub || ''}`;
}
SCREEN_NOW.group = screenGroup();
// the tabs are known once every script has run (appnav.js comes later)
document.addEventListener('DOMContentLoaded', () => { SCREEN_NOW.group = screenGroup(); });
window.addEventListener('hashchange', () => {
  const group = screenGroup();
  if (group === SCREEN_NOW.group) return;
  const left = SCREEN_NOW.group;
  SCREEN_NOW.group = group;
  SCREEN_NOW.ctrl.abort();
  SCREEN_NOW.ctrl = new AbortController();
  document.dispatchEvent(new CustomEvent('detour:screen-left', { detail: { left, now: group } }));
});
function screenWatch(controller) {
  const signal = SCREEN_NOW.ctrl.signal;
  const stop = () => { controller.left = true; controller.abort(); };
  signal.addEventListener('abort', stop, { once: true });
  return () => signal.removeEventListener('abort', stop);
}
const screenGone = () => new Promise(() => {});

async function apiGet(path, params) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(`/api/${path}?${new URLSearchParams(params)}`, { signal: controller.signal });
    if (!response.ok) throw new Error(`The server answered ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/* Flight and nightly stay price for every destination from one origin.
   Returns { fares: Map(city name -> { flight, stay }), info } where info.source is 'api' or 'mock'.
   Real server prices come with isEstimate and snapshotAt; mock prices have neither. */
async function loadFares(origin, nights, depart = null) {
  try {
    const data = await apiGet('fares', depart ? { origin: origin.name, nights, depart } : { origin: origin.name, nights });
    const fares = new Map(Object.entries(data.fares));
    if (!fares.size) throw new Error('The server has no fares from here');
    return {
      fares,
      info: { source: 'api', isEstimate: data.prices.is_estimate, snapshotAt: data.prices.snapshot_at,
               realFares: data.prices.real_fares || 0, viaHubFares: data.prices.via_hub_fares || 0, onDatesFares: data.prices.on_dates_fares || 0, askedDate: depart,
               totalFares: data.prices.total_fares || 0 },
    };
  } catch (error) {
    console.warn(`Detour server not used, showing mock fares instead (${error.message})`);
    return { fares: randomFares(origin, CITIES), info: { source: 'mock' } };
  }
}

/* Places that match what someone typed, from the server's list of every airport with scheduled flights: a city, an
   airport's name or code, or a country. Returns [{ name, country, lat, lon, iata, airports, kind, is_airport }], best
   first, or [] when the server cannot be reached (the pickers then use the built-in list alone). */
async function searchPlaces(query) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  try {
    const data = await apiGet('places/search', { q, limit: 10 });
    const results = Array.isArray(data.results) ? data.results : [];
    // Cities and countries only: a place found only through one of its airports' names ("beij" finding Luoyang, whose airport is
    // "Luoyang Beijiao") is left out. Typing an airport code still finds its city ("PEK" is Beijing).
    const fold = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const asked = fold(q);
    const code = /^[a-z]{3}$/i.test(q) ? q.toUpperCase() : '';
    return results.filter((r) => {
      const words = `${fold(r.name)} ${fold(r.country)}`;
      if (words.split(/[\s,()-]+/).some((w) => w.startsWith(asked)) || words.includes(asked)) return true;
      return !!code && (r.iata === code || (r.airports || []).some((a) => a.iata === code));
    }).slice(0, 8);
  } catch (error) {
    return [];
  }
}

/* Every airport that flies to another country (beyond the built-in cities), once per page: [{ name, country, lat, lon, iata }] in
   POOL_EXTRA, in the shape of a found place. Quietly stays empty when the server cannot be reached. Resolves to how many it added. */
let poolRequest = null;
function loadPool() {
  if (!poolRequest) {
    poolRequest = apiGet('destinations', {}).then((data) => {
      const fields = Array.isArray(data.fields) ? data.fields : [];
      const at = (key) => fields.indexOf(key);
      const taken = new Set(CITIES.map((c) => c.name.toLowerCase()));
      (Array.isArray(data.places) ? data.places : []).forEach((row) => {
        const reach = at('reach') >= 0 ? Number(row[at('reach')]) || 0 : 0;
        if (row[at('curated')]) {
          const own = CITIES.find((c) => c.name.toLowerCase() === String(row[at('name')]).toLowerCase());
          if (own) own.reach = reach;       // how well connected the hand-written city is: part of how Find destinations ranks it
          return;
        }
        if (taken.has(String(row[at('name')]).toLowerCase())) return;
        const place = foundPlace({ name: row[at('name')], country: row[at('country')], lat: row[at('lat')], lon: row[at('lon')], iata: row[at('iata')] });
        if (!place || POOL_BY_NAME.has(place.name.toLowerCase())) return;
        place.pool = true;
        place.reach = reach;
        if (at('region') >= 0 && row[at('region')]) place.region = String(row[at('region')]);
        POOL_EXTRA.push(place);
        POOL_BY_NAME.set(place.name.toLowerCase(), place);
      });
      return POOL_EXTRA.length;
    }).catch(() => {
      poolRequest = null;     // try again next time
      return 0;
    });
  }
  return poolRequest;
}

/* The helper on every screen: asks the server's model to answer a short travel question, to offer one button (action:
   { type, place } or null) and, on Plan my trip, to turn a typed sentence into an answer the current question
   understands. `stage` is a Plan my trip question or a screen's id. Never throws: { ok: true, answer, say, action, tune } or
   { ok: false, code, message } (code is the server's: not_configured, rate, budget, upstream, or 'offline'). */
async function askAssistant(stage, text, facts = '', region = '', history = []) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const unwatch = screenWatch(controller);
  try {
    const response = await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage, text, facts, region, history: history.slice(-12) }),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = body && typeof body.detail === 'object' && body.detail ? body.detail : {};
      return { ok: false, code: detail.code || 'upstream', message: detail.message || '' };
    }
    const offered = body && body.action;
    const action = offered && typeof offered.type === 'string' ? { type: offered.type, place: String(offered.place || '') } : null;
    return { ok: true, answer: String(body.answer || ''), say: String(body.say || ''), action, tune: body.tune && typeof body.tune === 'object' ? body.tune : null, visit: body.visit && typeof body.visit === 'object' ? body.visit : null };
  } catch (error) {
    if (controller.left) return screenGone();
    return { ok: false, code: 'offline', message: '' };
  } finally {
    clearTimeout(timer);
    unwatch();
  }
}

/* Fares per origin for the group maps, which read them without waiting. ensureFares fills the cache first
   (the map waits for it when a passenger is added); fares that came from the server are kept for the session. */
const apiFareCache = new Map();

async function ensureFares(origin, nights = 5) {
  if (apiFareCache.has(origin.name)) return apiFareCache.get(origin.name);
  const loaded = await loadFares(origin, nights);
  if (loaded.info.source === 'api') apiFareCache.set(origin.name, loaded);
  return loaded;
}

/* A short line saying where prices come from, or '' for mock prices. For example: "estimated fares, 23 Nov, 14:20". */
function fareLabel(info) {
  if (!info || info.source !== 'api') return '';
  let kind = info.isEstimate ? 'estimated fares' : 'fares';
  const live = (info.realFares || 0) + (info.viaHubFares || 0);
  const dates = info.askedDate && info.onDatesFares ? ` · ${info.onDatesFares} for your dates` : '';
  if (live > 0 && live < info.totalFares) kind = `${live} of ${info.totalFares} fares from real searches, rest estimated`;
  else if (live > 0) kind = 'fares from real searches';
  if (!info.snapshotAt) return kind;
  const when = new Date(info.snapshotAt);
  const day = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const time = when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${kind}${dates}, ${day}, ${time}`;
}


/* Opens a booking page in a new tab: kind is 'flight' or 'stay', params are what /api/book/<kind> asks for.
   The tab is opened straight away, inside the click, so the browser does not block it, and pointed at the
   partner link once the server has built it. Returns { url, assumed_date } or null when no link could be made. */
async function openBooking(kind, params) {
  const tab = window.open('', '_blank');
  try {
    const data = await apiGet(`book/${kind}`, params);
    if (tab) {
      tab.opener = null;
      tab.location.href = data.url;
    } else {
      window.open(data.url, '_blank', 'noopener');
    }
    return data;
  } catch (error) {
    if (tab) tab.close();
    console.warn(`No booking link (${error.message})`);
    return null;
  }
}

/* A button that opens a booking page. A small line under it (the note, a returned element) tells what happened:
   a date was assumed, or the link could not be made. */
function bookingButton(text, kind, params, className = 'book-link') {
  const wrap = document.createElement('div');
  wrap.className = 'book-link-wrap';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = text;
  const note = document.createElement('small');
  note.className = 'book-link-note';
  note.hidden = true;
  button.addEventListener('click', async () => {
    button.disabled = true;
    note.hidden = true;
    const data = await openBooking(kind, typeof params === 'function' ? params() : params);
    button.disabled = false;
    if (!data) note.textContent = 'Could not make a booking link for this one. Try again in a moment.';
    else if (data.assumed_date) note.textContent = 'You have not set dates, so the page opened with a date about a month away. Change it there.';
    else return;
    note.hidden = false;
  });
  wrap.append(button, note);
  return wrap;
}


/* Live flights for one route and dates (Google Flights through the server), for one adult, in euros.
   Never throws: { ok: true, data } or { ok: false, code, message }. A deep search can take half a minute. */
const LIVE_TIMEOUT_MS = 70000;

async function loadLiveFlights(from, to, depart, back, adults = 1, backHours = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIVE_TIMEOUT_MS);
  const unwatch = screenWatch(controller);
  try {
    const params = { origin: from, destination: to, depart, adults };
    if (back) params.return = back;
    // the hours the flight back may leave in (Dynamic dates), only when they are narrower than the whole day
    if (back && backHours && (backHours.from > 0 || backHours.to < 24)) { params.return_from = backHours.from; params.return_to = backHours.to; }
    const response = await fetch(`/api/flights/live?${new URLSearchParams(params)}`, { signal: controller.signal });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = body.detail && typeof body.detail === 'object' ? body.detail : {};
      return { ok: false, code: detail.code || 'error', message: detail.message || `The server answered ${response.status}` };
    }
    return { ok: true, data: body };
  } catch (error) {
    if (controller.left) return screenGone();
    const slow = error.name === 'AbortError';
    return { ok: false, code: slow ? 'slow' : 'offline', message: slow ? 'The live search took too long.' : 'Could not reach the server.' };
  } finally {
    clearTimeout(timer);
    unwatch();
  }
}
