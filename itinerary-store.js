/* Detour: the saved itineraries.

   An itinerary is a document kept per trip (see server/itinerary.py for its shape). It lives in this browser's storage
   under 'detour.itineraries' as { trip id: itinerary }; for a signed-in person auth.js also keeps it in their account, so the
   same code that saves trips saves this. Every read goes to the storage, never to a copy in memory, because signing in can
   replace what is stored (syncPull). Every change goes through itinPut, which stamps it and saves it.

   Nothing here draws anything. workspace*.js draw; this file holds the rules for changing a document, the flights and
   hotels a person adds, and the lookup that puts a place on the map. */

const ITINERARY_KEY = 'detour.itineraries';
const ITIN_WHENS = ['Morning', 'Afternoon', 'Late afternoon', 'Evening', 'All day'];
const ITIN_MAX_ITEMS = 12;      // per day (the server refuses more)
const ITIN_MAX_DAYS = 30;

/* ---------- reading and saving ---------- */

// A trip's id as the name its itinerary is kept under: letters, digits and _ . : - only (the server's rule)
function itinDocKey(tripId) {
  return String(tripId || '').replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 120) || 'trip';
}

function itinAll() {
  const stored = readStore(ITINERARY_KEY, {});
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

/* The example trips shown to a first visitor are not kept: their itineraries live in memory for this visit only, so they
   are never saved to the account or left behind in storage. */
const itinMemory = new Map();
const ITIN_KEEP = 24;           // the server keeps at most 30; older itineraries of trips that no longer exist go first

function itinGet(tripId) {
  const key = itinDocKey(tripId);
  const doc = itinMemory.get(key) || itinAll()[key];
  if (!doc || !Array.isArray(doc.days)) return null;
  // the first versions had no flights, hotels or positions of places
  ['flights', 'hotels', 'stay', 'tips'].forEach((k) => { if (!Array.isArray(doc[k])) doc[k] = []; });
  if (!doc.pool || typeof doc.pool !== 'object') doc.pool = {};
  if (!doc.guide || typeof doc.guide !== 'object') doc.guide = { ai: [], curated: [], none: [] };
  return doc;
}

// Saves a changed itinerary (a new revision, stamped now). `inMemory` is for an example trip. Returns the saved copy.
function itinPut(doc, inMemory = false) {
  const saved = { ...doc, rev: (doc.rev || 0) + 1, updated: new Date().toISOString() };
  if (inMemory) {
    itinMemory.set(saved.id, saved);
    return saved;
  }
  const all = itinAll();
  all[saved.id] = saved;
  itinPrune(all, saved.id);
  writeStore(ITINERARY_KEY, all);
  return saved;
}

// Makes room: drops the oldest itineraries whose trip is gone, but only once the store is nearly full
function itinPrune(all, keepId) {
  const ids = Object.keys(all);
  if (ids.length <= ITIN_KEEP || typeof allTrips !== 'function') return;
  const live = new Set(allTrips().map((t) => itinDocKey(t.id)));
  ids.filter((id) => id !== keepId && !live.has(id))
    .sort((a, b) => String(all[a].updated || '').localeCompare(String(all[b].updated || '')))
    .slice(0, ids.length - ITIN_KEEP)
    .forEach((id) => delete all[id]);
}

function itinRemove(tripId) {
  const key = itinDocKey(tripId);
  itinMemory.delete(key);
  const all = itinAll();
  if (!(key in all)) return;
  delete all[key];
  writeStore(ITINERARY_KEY, all);
}

/* ---------- ids ---------- */

function itinNewId(prefix = 'i') {
  const bytes = new Uint8Array(4);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
  else bytes.forEach((_, k) => { bytes[k] = Math.floor(Math.random() * 256); });
  return `${prefix}_${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/* ---------- what is in a document ---------- */

const ITIN_REAL = (item) => item.kind !== 'travel' && item.kind !== 'free' && item.kind !== 'note';

function itinPlaceCount(doc) {
  return doc.days.reduce((n, d) => n + d.items.filter(ITIN_REAL).length, 0);
}

// Days that fall in each stop, in order: [{ stop, days: [dayIndex...] }]
function itinStopsOf(doc) {
  const groups = [];
  doc.days.forEach((d, i) => {
    const last = groups[groups.length - 1];
    if (last && last.stop === d.stop) last.days.push(i);
    else groups.push({ stop: d.stop, days: [i] });
  });
  return groups;
}

// The town in a place's name: "Katowice (KTW)" is Katowice
function itinTown(name) {
  return String(name || '').replace(/\s*\([A-Z]{3}\)\s*$/, '');
}

// The part of the day an item of this kind usually goes in
function itinDefaultWhen(kind) {
  if (kind === 'food') return 'Evening';
  if (kind === 'trip') return 'All day';
  if (kind === 'market') return 'Morning';
  return 'Afternoon';
}

// Places in a stop's guide that are not in any day yet: what the + button offers without asking a model
function itinIdeas(doc, stop) {
  const used = new Set();
  doc.days.forEach((d) => d.items.forEach((i) => used.add(i.name.toLowerCase())));
  return (doc.pool[stop] || []).filter((p) => !used.has(p.name.toLowerCase()));
}

/* ---------- changing a document (each returns the changed copy; nothing is saved until itinPut) ---------- */

function itinClone(doc) {
  return JSON.parse(JSON.stringify(doc));
}

function itinWhenOrder(when) {
  const k = ITIN_WHENS.indexOf(when);
  return k < 0 ? 1 : k;
}

// Items stay in the order of the day: by part of the day, and in the order they were put in within it
function itinSortDay(day) {
  day.items = day.items
    .map((item, k) => ({ item, k }))
    .sort((a, b) => itinWhenOrder(a.item.when) - itinWhenOrder(b.item.when) || a.k - b.k)
    .map((x) => x.item);
}

// A new item for a day. Returns the new document, or null when the day is full.
// Tidies text that was typed in: one line, no markup tags and no angle brackets (the server also removes angle brackets), so what is shown is what is kept
function itinPlain(value, max) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function itinAddItem(doc, dayIndex, fields) {
  const next = itinClone(doc);
  const day = next.days[dayIndex];
  if (!day || day.items.length >= ITIN_MAX_ITEMS) return null;
  const kind = fields.kind || 'sight';
  day.items.push({
    id: itinNewId(),
    when: ITIN_WHENS.includes(fields.when) ? fields.when : itinDefaultWhen(kind),
    kind,
    name: itinPlain(fields.name, 80),
    area: itinPlain(fields.area, 60),
    hours: Number.isFinite(fields.hours) ? Math.max(0, Math.min(12, Math.round(fields.hours))) : 0,
    note: itinPlain(fields.note, 240),
    source: fields.source || 'manual',
    ai: fields.ai === true,
  });
  itinSortDay(day);
  return next;
}

function itinRemoveItem(doc, dayIndex, itemId) {
  const next = itinClone(doc);
  const day = next.days[dayIndex];
  if (!day) return doc;
  day.items = day.items.filter((i) => i.id !== itemId);
  return itinKeepTitles(doc, next);
}

/* Up or down one place in the day. Next to an item of another part of the day it joins that part: "up" from the first of
   the afternoon makes it the last of the morning. */
function itinMoveItem(doc, dayIndex, itemId, step) {
  const next = itinClone(doc);
  const day = next.days[dayIndex];
  if (!day) return doc;
  const at = day.items.findIndex((i) => i.id === itemId);
  const to = at + step;
  if (at < 0 || to < 0 || to >= day.items.length) return doc;
  const item = day.items[at];
  const neighbour = day.items[to];
  if (neighbour.when !== item.when) item.when = neighbour.when;
  else [day.items[at], day.items[to]] = [day.items[to], day.items[at]];
  itinSortDay(day);
  return next;
}

function itinSetWhen(doc, dayIndex, itemId, when) {
  const next = itinClone(doc);
  const item = next.days[dayIndex] && next.days[dayIndex].items.find((i) => i.id === itemId);
  if (!item || !ITIN_WHENS.includes(when)) return doc;
  item.when = when;
  itinSortDay(next.days[dayIndex]);
  return next;
}

// Moves an item to another day (the end of its part of the day there). Returns null when that day is full.
function itinMoveToDay(doc, fromDay, itemId, toDay) {
  const next = itinClone(doc);
  const from = next.days[fromDay];
  const to = next.days[toDay];
  if (!from || !to || fromDay === toDay || to.items.length >= ITIN_MAX_ITEMS) return null;
  const at = from.items.findIndex((i) => i.id === itemId);
  if (at < 0) return null;
  to.items.push(from.items.splice(at, 1)[0]);
  itinSortDay(to);
  return itinKeepTitles(doc, next);
}

const ITIN_NOT_A_PLACE = ['travel', 'free', 'note', 'stay', 'flight'];

/* A day is usually titled with the name of its main place (the day planner does it). When that place is no longer in the day and
   nothing renamed the day, the day is titled after what is first in it now, so "Egyptian Museum" does not stay on a day the museum
   was taken out of. The server does the same to an AI proposal (server/itinerary_chat.py, follow_titles). */
function itinAutoTitle(items) {
  const first = items.map((item, k) => ({ item, k }))
    .sort((a, b) => itinWhenOrder(a.item.when) - itinWhenOrder(b.item.when) || a.k - b.k)
    .map((x) => x.item)
    .find((item) => !ITIN_NOT_A_PLACE.includes(item.kind));
  return first ? first.name.slice(0, 80) : 'Free day';
}

// `after` is a changed copy of `before`: gives it the new titles that follow from the places that left their days. Returns `after`.
function itinKeepTitles(before, after) {
  after.days.forEach((day, n) => {
    const was = before.days[n];
    if (!was) return;
    const old = String(was.title || '').toLowerCase();
    if (day.title.toLowerCase() === old && was.items.some((i) => i.name.toLowerCase() === old) && !day.items.some((i) => i.name.toLowerCase() === old)) {
      day.title = itinAutoTitle(day.items);
    }
  });
  return after;
}

/* Changes what the person typed for one place: any of name, area, note, hours, when. A new name makes it the person's own place (no AI mark);
   the day's title follows the name when it was the place's. Returns the changed copy, or null when there is no such place or no name. */
function itinEditItem(doc, dayIndex, itemId, fields) {
  const next = itinClone(doc);
  const day = next.days[dayIndex];
  const item = day && day.items.find((i) => i.id === itemId);
  if (!item) return null;
  const name = itinPlain(fields.name !== undefined ? fields.name : item.name, 80);
  if (!name) return null;
  if (name !== item.name) {
    if (day.title.toLowerCase() === item.name.toLowerCase()) day.title = name;
    Object.assign(item, { name, source: 'manual', ai: false });
    delete item.lat;
    delete item.lon;                       // a new name is a new place to look up
  }
  if (fields.area !== undefined) item.area = itinPlain(fields.area, 60);
  if (fields.note !== undefined) item.note = itinPlain(fields.note, 240);
  if (fields.hours !== undefined) item.hours = Number.isFinite(Number(fields.hours)) ? Math.max(0, Math.min(12, Math.round(Number(fields.hours)))) : item.hours;
  if (fields.when !== undefined && ITIN_WHENS.includes(fields.when)) item.when = fields.when;
  itinSortDay(day);
  return next;
}

/* ---------- tips and food the person adds ---------- */

const ITIN_MAX_TIPS = 24;
const ITIN_MAX_POOL = 30;

function itinAddTip(doc, stop, text) {
  const clean = itinPlain(text, 260);
  if (!clean || doc.tips.length >= ITIN_MAX_TIPS || !doc.stops.some((s) => s.name === stop)) return null;
  const next = itinClone(doc);
  next.tips.push({ stop, text: clean, ai: false });
  return next;
}

function itinRemoveTip(doc, index) {
  if (!doc.tips[index]) return doc;
  const next = itinClone(doc);
  next.tips.splice(index, 1);
  return next;
}

// A place to eat or a market in a city's list (the + button offers it for a day too). Returns null for no name, a full list or a repeat.
function itinAddFood(doc, stop, name, kind) {
  const clean = itinPlain(name, 80);
  const list = doc.pool[stop] || [];
  const planned = doc.days.some((d) => d.items.some((i) => i.name.toLowerCase() === clean.toLowerCase()));
  if (!clean || !doc.stops.some((s) => s.name === stop) || list.length >= ITIN_MAX_POOL || planned || list.some((p) => p.name.toLowerCase() === clean.toLowerCase())) return null;
  const next = itinClone(doc);
  next.pool[stop] = [...(next.pool[stop] || []), { name: clean, kind: kind === 'market' ? 'market' : 'food', area: '', hours: 0, note: '' }];
  return next;
}

function itinRemoveFood(doc, stop, name) {
  const next = itinClone(doc);
  next.pool[stop] = (next.pool[stop] || []).filter((p) => p.name.toLowerCase() !== String(name).toLowerCase());
  return next;
}

/* ---------- links out ---------- */

// Google Maps' own search address: the place by name and town, or by position when it has been checked
function itinMapsLink(item, town) {
  const query = Number.isFinite(item.lat) && Number.isFinite(item.lon) ? `${item.lat},${item.lon}` : [item.name, item.area, town].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

// A web search for tickets (no partner is set up yet, so this is an ordinary search, not a booking)
function itinTicketsLink(item, town) {
  return `https://www.google.com/search?q=${encodeURIComponent(`${item.name} ${town} tickets`)}`;
}

const ITIN_TICKET_KINDS = ['sight', 'museum', 'trip', 'view'];

/* ---------- making one ---------- */

// The nights each place of a trip gets: the trip's own split when it has one, else the total shared out evenly
function itinStopsForTrip(trip, nights) {
  const names = trip.stops.map((s) => s.name);
  const split = itinNights(names.length, nights, itinStopNights(trip));
  return names.map((name, k) => ({ name, nights: split[k] }));
}

/* Asks the server for a new itinerary for a trip (POST /api/itinerary/document). Never throws: { ok: true, doc } or
   { ok: false, message }. A city nobody has asked for yet has its guide written first, which can take up to a minute. */
async function itinCreate(item) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 75000);
  try {
    const from = item.trip.dates && item.trip.dates.from;
    const depart = from ? (typeof from === 'string' ? from : isoDay(from)) : null;
    const request = { trip_id: itinDocKey(item.id), title: item.title, stops: itinStopsForTrip(item.trip, item.nights), people: Math.max(1, Math.min(30, item.people || 1)) };
    if (depart) request.depart = depart;
    const response = await fetch('/api/itinerary/document', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, message: typeof body.detail === 'string' ? body.detail : `The server answered ${response.status}` };
    if (!body || !Array.isArray(body.days) || !body.days.length) return { ok: false, message: 'The server sent no days.' };
    return { ok: true, doc: body };
  } catch (error) {
    return { ok: false, message: error.name === 'AbortError' ? 'The itinerary took too long to write.' : 'Could not reach the server.' };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- dates ---------- */

// The date of a day of the trip (a Date), or null when the trip has no start date
function itinDayDate(doc, index) {
  const start = doc.depart ? parseIso(doc.depart) : null;
  return start && !Number.isNaN(start.getTime()) ? addDays(start, index) : null;
}

// Each place with its nights and, when the trip has a date, the dates of the stay: [{ name, nights, checkin, checkout }]
function itinStayDates(doc) {
  const start = doc.depart ? parseIso(doc.depart) : null;
  let used = 0;
  return doc.stops.map((s) => {
    const row = { name: s.name, nights: s.nights, checkin: null, checkout: null };
    if (start && !Number.isNaN(start.getTime()) && s.nights > 0) {
      row.checkin = isoDay(addDays(start, used));
      row.checkout = isoDay(addDays(start, used + s.nights));
    }
    used += s.nights;
    return row;
  });
}

/* ---------- hotels (typed by the person; Detour looks nothing up) ---------- */

function itinHotel(doc, stop) {
  return doc.hotels.find((h) => h.stop === stop) || null;
}

// Where they stay in a place. An empty name takes it away.
function itinSetHotel(doc, stop, fields) {
  const next = itinClone(doc);
  next.hotels = next.hotels.filter((h) => h.stop !== stop);
  const name = itinPlain(fields.name, 80);
  if (name) next.hotels.push({ stop, name, address: itinPlain(fields.address, 120), note: itinPlain(fields.note, 160) });
  return next;
}

/* ---------- flights, added by their code ---------- */

const ITIN_MAX_FLIGHTS = 12;
// The airlines people are most likely to fly. A code that is not here is still kept; it just has no name next to it.
const ITIN_AIRLINES = {
  EK: 'Emirates', EY: 'Etihad', QR: 'Qatar Airways', TK: 'Turkish Airlines', PC: 'Pegasus', XQ: 'SunExpress', FZ: 'flydubai', G9: 'Air Arabia',
  WY: 'Oman Air', GF: 'Gulf Air', KU: 'Kuwait Airways', SV: 'Saudia', RJ: 'Royal Jordanian', MS: 'EgyptAir', AT: 'Royal Air Maroc',
  LH: 'Lufthansa', BA: 'British Airways', AF: 'Air France', KL: 'KLM', IB: 'Iberia', UX: 'Air Europa', VY: 'Vueling', TP: 'TAP Air Portugal',
  AZ: 'ITA Airways', LX: 'Swiss', OS: 'Austrian', SN: 'Brussels Airlines', SK: 'SAS', AY: 'Finnair', DY: 'Norwegian', EI: 'Aer Lingus',
  LO: 'LOT Polish', OK: 'Czech Airlines', A3: 'Aegean', OU: 'Croatia Airlines', JU: 'Air Serbia', BT: 'airBaltic', FR: 'Ryanair', U2: 'easyJet',
  W6: 'Wizz Air', HV: 'Transavia', TO: 'Transavia France', J2: 'AZAL Azerbaijan Airlines', KC: 'Air Astana', HY: 'Uzbekistan Airways',
  AI: 'Air India', '6E': 'IndiGo', SQ: 'Singapore Airlines', CX: 'Cathay Pacific', NH: 'ANA', JL: 'Japan Airlines', KE: 'Korean Air',
  TG: 'Thai Airways', MH: 'Malaysia Airlines', GA: 'Garuda Indonesia', QF: 'Qantas', AA: 'American Airlines', DL: 'Delta', UA: 'United',
  AC: 'Air Canada', AM: 'Aeroméxico', LA: 'LATAM', AV: 'Avianca', ET: 'Ethiopian Airlines', KQ: 'Kenya Airways', SA: 'South African Airways',
};

// "ek-0924" -> "EK 924"; null when it is not an airline's two characters and a number
function itinFlightCode(text) {
  const found = /^([A-Z0-9]{2})0*([0-9]{1,4})([A-Z]?)$/.exec(String(text || '').toUpperCase().replace(/[\s-]+/g, ''));
  return found && found[2].replace(/0/g, '') ? `${found[1]} ${found[2]}${found[3]}` : null;
}

function itinAirline(code) {
  return ITIN_AIRLINES[String(code || '').slice(0, 2)] || '';
}

/* Adds a flight. `fields`: { code, date (YYYY-MM-DD), from, to (airport codes, optional), dep, arr (HH:MM, optional), arr_days }.
   Returns { doc } or { error }. Nothing is looked up: what is shown is what was typed. */
function itinAddFlight(doc, fields) {
  const code = itinFlightCode(fields.code);
  if (!code) return { error: "A flight code is the airline's two letters and the number, for example EK 924." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fields.date || '')) || Number.isNaN(parseIso(fields.date).getTime())) return { error: 'Pick the date of the flight.' };
  if (doc.flights.length >= ITIN_MAX_FLIGHTS) return { error: `An itinerary can hold ${ITIN_MAX_FLIGHTS} flights.` };
  const airport = (text) => (/^[A-Za-z]{3}$/.test(String(text || '').trim()) ? String(text).trim().toUpperCase() : '');
  const clock = (text) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(text || '')) ? text : '');
  if (String(fields.from || '').trim() && !airport(fields.from)) return { error: 'An airport is its three letters, for example DXB.' };
  if (String(fields.to || '').trim() && !airport(fields.to)) return { error: 'An airport is its three letters, for example CAI.' };
  const next = itinClone(doc);
  next.flights.push({
    id: itinNewId('f'), code, from: airport(fields.from), to: airport(fields.to), date: fields.date, dep: clock(fields.dep), arr: clock(fields.arr),
    arr_days: Math.max(0, Math.min(2, Math.round(Number(fields.arr_days) || 0))), note: '',
  });
  next.flights.sort((a, b) => (a.date + a.dep).localeCompare(b.date + b.dep));
  return { doc: next };
}

function itinRemoveFlight(doc, flightId) {
  const next = itinClone(doc);
  next.flights = next.flights.filter((f) => f.id !== flightId);
  return next;
}

// The flights that leave on a day of the trip
function itinFlightsOn(doc, dayIndex) {
  const date = itinDayDate(doc, dayIndex);
  return date ? doc.flights.filter((f) => f.date === isoDay(date)) : [];
}

/* ---------- the map: where each place is ---------- */

const ITIN_NO_PIN = ['travel', 'free', 'stay', 'flight', 'note', 'relax'];     // rest has a Maps search but no pin of its own
const itinMissed = new Set();      // places looked up without luck during this visit, so they are not asked again
let ITIN_PAUSE = 1100;             // milliseconds between two look-ups: the map service allows one a second
let itinPlacing = 0;               // which run of lookups is current; starting another stops the one before

const itinKm = (a, b) => {
  const rad = (x) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

const itinPinKey = (item, stop) => `${stop}|${item.name}`.toLowerCase();
const itinWantsPin = (item) => !ITIN_NO_PIN.includes(item.kind) && !(Number.isFinite(item.lat) && Number.isFinite(item.lon));

/* One look-up at OpenStreetMap's Nominatim, only inside a box around the place (a day trip gets a wider one), so a name that
   exists in another country can never land on the map. Returns { lat, lon } or null for no answer; throws when the service
   cannot be reached. */
async function itinGeocode(query, centre, wide) {
  const span = wide ? 1.2 : 0.45;
  const lonSpan = span / Math.max(0.2, Math.cos((centre.lat * Math.PI) / 180));
  const params = new URLSearchParams({
    format: 'jsonv2', limit: '1', bounded: '1', 'accept-language': 'en', q: query,
    viewbox: `${centre.lon - lonSpan},${centre.lat + span},${centre.lon + lonSpan},${centre.lat - span}`,
  });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`);
  if (!response.ok) throw new Error(`The map service answered ${response.status}`);
  const rows = await response.json();
  const hit = Array.isArray(rows) ? rows[0] : null;
  const point = hit ? { lat: Number(hit.lat), lon: Number(hit.lon) } : null;
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) return null;
  return itinKm(centre, point) <= (wide ? 140 : 60) ? point : null;
}

// Keeps a found position on the item, in whatever the itinerary is in now (it may have been edited meanwhile)
function itinSetPin(docId, itemId, point) {
  const doc = itinGet(docId);
  if (!doc) return false;
  let done = false;
  doc.days.forEach((d) => d.items.forEach((i) => { if (i.id === itemId) { i.lat = Math.round(point.lat * 1e5) / 1e5; i.lon = Math.round(point.lon * 1e5) / 1e5; done = true; } }));
  if (done) itinPut(doc, itinMemory.has(doc.id));
  return done;
}

/* Puts the places of an itinerary on the map, one look-up a second (the service's rule), the days in `order` first.
   hooks: centre(stop) -> { lat, lon } | null, found(item, point), progress(done, total), stopped(reason) with 'offline' or 'done'.
   Starting a new run ends the one before. Nothing is asked for a place that already has a position. */
async function itinPlaceAll(docId, order, hooks, pause = ITIN_PAUSE) {
  const run = ++itinPlacing;
  const doc = itinGet(docId);
  if (!doc) return;
  const todo = [];
  order.forEach((d) => (doc.days[d] ? doc.days[d].items : []).forEach((i) => {
    if (itinWantsPin(i) && !itinMissed.has(itinPinKey(i, doc.days[d].stop))) todo.push({ item: i, stop: doc.days[d].stop, day: d });
  }));
  let done = 0;
  let failures = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  hooks.progress(0, todo.length);
  for (const t of todo) {
    if (run !== itinPlacing) return;
    const centre = await hooks.centre(t.stop);
    let point = null;
    if (centre) {
      const town = itinTown(t.stop);
      const asks = [`${t.item.name}, ${town}`];
      if (t.item.area) asks.push(`${t.item.name}, ${t.item.area}, ${town}`);
      try {
        for (const q of asks) {
          point = await itinGeocode(q, centre, t.item.kind === 'trip');
          if (run !== itinPlacing) return;
          if (point) break;
          await wait(pause);
        }
        failures = 0;
      } catch (error) {
        failures += 1;
        if (failures >= 3) { hooks.stopped('offline'); return; }
      }
    }
    if (run !== itinPlacing) return;
    if (point) {
      if (itinSetPin(docId, t.item.id, point)) hooks.found(t.item, point);
    } else if (centre) {
      itinMissed.add(itinPinKey(t.item, t.stop));
    }
    done += 1;
    hooks.progress(done, todo.length);
    if (done < todo.length) await wait(pause);
  }
  if (run === itinPlacing) hooks.stopped('done');
}

function itinStopPlacing() {
  itinPlacing += 1;
}

// Google Maps directions through a day's places, in order (it takes at most 10 stops); null when there are fewer than two
function itinDayRouteLink(doc, dayIndex) {
  const day = doc.days[dayIndex];
  const town = itinTown(day.stop);
  const stops = day.items.filter((i) => !ITIN_NO_PIN.includes(i.kind)).slice(0, 10)
    .map((i) => (Number.isFinite(i.lat) && Number.isFinite(i.lon) ? `${i.lat},${i.lon}` : [i.name, town].join(', ')));
  if (stops.length < 2) return null;
  const params = new URLSearchParams({ api: '1', origin: stops[0], destination: stops[stops.length - 1], travelmode: 'walking' });
  if (stops.length > 2) params.set('waypoints', stops.slice(1, -1).join('|'));
  return `https://www.google.com/maps/dir/?${params}`;
}
