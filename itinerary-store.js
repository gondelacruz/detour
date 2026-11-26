/* Detour: the saved itineraries.

   An itinerary is a document kept per trip (see server/itinerary.py for its shape). It lives in this browser's storage
   under 'detour.itineraries' as { trip id: itinerary }; for a signed-in person auth.js also keeps it in their account, so the
   same code that saves trips saves this. Every read goes to the storage, never to a copy in memory, because signing in can
   replace what is stored (syncPull). Every change goes through itinPut, which stamps it and saves it.

   Nothing here draws anything. workspace.js draws; this file holds the rules for changing a document. */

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
  return doc && Array.isArray(doc.days) ? doc : null;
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
function itinAddItem(doc, dayIndex, fields) {
  const next = itinClone(doc);
  const day = next.days[dayIndex];
  if (!day || day.items.length >= ITIN_MAX_ITEMS) return null;
  const kind = fields.kind || 'sight';
  day.items.push({
    id: itinNewId(),
    when: ITIN_WHENS.includes(fields.when) ? fields.when : itinDefaultWhen(kind),
    kind,
    name: String(fields.name || '').trim().slice(0, 80),
    area: String(fields.area || '').trim().slice(0, 60),
    hours: Number.isFinite(fields.hours) ? Math.max(0, Math.min(12, Math.round(fields.hours))) : 0,
    note: String(fields.note || '').trim().slice(0, 240),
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
  return next;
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
