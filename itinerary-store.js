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

// Keeps a document as it is (no new revision). Sharing uses this to take the server's copy.
function itinStore(doc) {
  const all = itinAll();
  all[doc.id] = doc;
  itinPrune(all, doc.id);
  writeStore(ITINERARY_KEY, all);
  return doc;
}

// Saves a changed itinerary (a new revision, stamped now). `inMemory` is for an example trip. Returns the saved copy.
// A shared itinerary is also marked as having changes the server has not seen, and collab.js sends them a moment later.
function itinPut(doc, inMemory = false) {
  const saved = { ...doc, rev: (doc.rev || 0) + 1, updated: new Date().toISOString() };
  if (inMemory) {
    itinMemory.set(saved.id, saved);
    return saved;
  }
  // sharing is a fact about the stored copy: a document made elsewhere (written again, an undo) does not undo it
  const before = itinAll()[saved.id];
  if (before && before.shared) saved.shared = { ...before.shared, dirty: true };
  else delete saved.shared;
  itinStore(saved);
  if (saved.shared && typeof collabQueue === 'function') collabQueue(saved.id);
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
/* An exact time (a reservation: "11:45") belongs to a part of the day; `when` always says which, so everything that only knows
   the parts of the day (the AI, the sorting, the other screens) keeps working. */
const ITIN_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const itinPartOfTime = (time) => (time < '12:00' ? 'Morning' : time < '16:00' ? 'Afternoon' : time < '19:00' ? 'Late afternoon' : 'Evening');
const itinBand = (item) => (item.time ? itinPartOfTime(item.time) : item.when);

/* A day's order: by part of the day, and what the person put first stays first. Places with an exact time keep to time order
   among themselves (they trade places with each other, never with the places that have none). */
function itinSortDay(day) {
  day.items.forEach((i) => { if (i.time) i.when = itinPartOfTime(i.time); });
  const banded = day.items
    .map((item, k) => ({ item, k }))
    .sort((a, b) => itinWhenOrder(itinBand(a.item)) - itinWhenOrder(itinBand(b.item)) || a.k - b.k)
    .map((x) => x.item);
  let from = 0;
  while (from < banded.length) {
    let to = from;
    while (to < banded.length && itinBand(banded[to]) === itinBand(banded[from])) to += 1;
    const slots = [];
    for (let k = from; k < to; k += 1) if (banded[k].time) slots.push(k);
    const timed = slots.map((k) => banded[k]).sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    slots.forEach((k, n) => { banded[k] = timed[n]; });
    from = to;
  }
  day.items = banded;
}

const ITIN_MEALS = ['breakfast', 'lunch', 'dinner'];
const ITIN_MEAL_WHEN = { breakfast: 'Morning', lunch: 'Afternoon', dinner: 'Evening' };
const ITIN_MAPS_LINK = /^https:\/\/(www\.google\.[a-z.]+\/maps(\/|\?)|maps\.google\.[a-z.]+\/|maps\.app\.goo\.gl\/|goo\.gl\/maps\/)[^\s<>"']*$/;

// A link pasted for a place: only a Google Maps address is kept (the server checks the same)
function itinCleanUrl(value) {
  const text = String(value || '').trim();
  return text.length <= 300 && ITIN_MAPS_LINK.test(text) ? text : '';
}

// The position inside a long Google Maps link (@lat,lon or !3d..!4d.. or ?q=lat,lon), or null (a short link has none)
function itinLinkPoint(url) {
  const text = decodeURIComponent(String(url || '').replace(/%(?![0-9a-f]{2})/gi, '%25'));
  const found = text.match(/!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/) || text.match(/@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/) || text.match(/[?&](?:q|query|ll)=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/);
  if (!found) return null;
  const point = { lat: Number(found[1]), lon: Number(found[2]) };
  return Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180 ? point : null;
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
  const item = {
    id: itinNewId(),
    when: ITIN_WHENS.includes(fields.when) ? fields.when : itinDefaultWhen(kind),
    kind,
    name: itinPlain(fields.name, 80),
    area: itinPlain(fields.area, 60),
    hours: Number.isFinite(fields.hours) ? Math.max(0, Math.min(12, Math.round(fields.hours))) : 0,
    note: itinPlain(fields.note, 240),
    source: fields.source || 'manual',
    ai: fields.ai === true,
    ...(ITIN_MEALS.includes(fields.meal) ? { meal: fields.meal } : {}),
    ...(typeof fields.time === 'string' && ITIN_TIME_RE.test(fields.time.trim()) ? { time: fields.time.trim() } : {}),
    ...(itinCleanUrl(fields.url) ? { url: itinCleanUrl(fields.url) } : {}),
    ...(typeof itinCleanPhoto === 'function' && itinCleanPhoto(fields.photo) ? { photo: itinCleanPhoto(fields.photo) } : {}),
    ...(Number.isFinite(fields.lat) && Number.isFinite(fields.lon) ? { lat: Math.round(fields.lat * 1e5) / 1e5, lon: Math.round(fields.lon * 1e5) / 1e5 } : {}),
  };
  if (item.time) {
    day.items.push(item);
    itinPlaceByTime(day, item, item.time);        // an exact time: the start of its part of the day, among the timed places by time
  } else if (item.meal) {
    // a meal with no time goes where its slot is shown: the start of its part of the day
    const at = day.items.findIndex((i) => itinWhenOrder(itinBand(i)) >= itinWhenOrder(item.when));
    day.items.splice(at < 0 ? day.items.length : at, 0, item);
  } else {
    day.items.push(item);
  }
  itinSortDay(day);
  return next;
}

// Where a meal's "+ Add" slot is shown in a day (its index in the list of places): before the first place of its part of the day or later
function itinMealSlot(day, meal) {
  const order = itinWhenOrder(ITIN_MEAL_WHEN[meal]);
  const at = day.items.findIndex((i) => itinWhenOrder(itinBand(i)) >= order);
  return at < 0 ? day.items.length : at;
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
  if (neighbour.when !== item.when) { item.when = neighbour.when; delete item.time; }
  else if (item.time && neighbour.time) { /* two fixed times keep their own order */ return doc; }
  else [day.items[at], day.items[to]] = [day.items[to], day.items[at]];
  itinSortDay(day);
  return next;
}

function itinSetWhen(doc, dayIndex, itemId, when) {
  const next = itinClone(doc);
  const item = next.days[dayIndex] && next.days[dayIndex].items.find((i) => i.id === itemId);
  if (!item || !ITIN_WHENS.includes(when)) return doc;
  item.when = when;
  if (item.time && itinPartOfTime(item.time) !== when) delete item.time;      // a time that no longer fits the part of the day goes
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
  return first ? first.name.slice(0, 80) : 'A slow day';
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
  if (fields.when !== undefined && ITIN_WHENS.includes(fields.when)) {
    item.when = fields.when;
    if (item.time && itinPartOfTime(item.time) !== fields.when && fields.time === undefined) delete item.time;
  }
  if (fields.url !== undefined) {
    const url = itinCleanUrl(fields.url);
    if (url) {
      item.url = url;
      const point = itinLinkPoint(url);
      if (point) { item.lat = Math.round(point.lat * 1e5) / 1e5; item.lon = Math.round(point.lon * 1e5) / 1e5; }
    } else delete item.url;
  }
  if (fields.meal !== undefined) { if (ITIN_MEALS.includes(fields.meal)) item.meal = fields.meal; else delete item.meal; }
  if (fields.time !== undefined) itinPlaceByTime(day, item, String(fields.time).trim());
  itinSortDay(day);
  return next;
}

/* Gives a place an exact time ("11:45"), or takes it away (""): the place goes to the start of its part of the day, then
   among the other timed places by time. An invalid text changes nothing. */
function itinPlaceByTime(day, item, time) {
  if (time === '') { delete item.time; return; }
  if (!ITIN_TIME_RE.test(time)) return;
  item.time = time;
  item.when = itinPartOfTime(time);
  const rest = day.items.filter((i) => i !== item);
  let at = rest.findIndex((i) => itinBand(i) === item.when);
  if (at < 0) at = rest.length;
  else while (at < rest.length && itinBand(rest[at]) === item.when && rest[at].time && rest[at].time <= time) at += 1;
  rest.splice(at, 0, item);
  day.items = rest;
}

function itinSetTime(doc, dayIndex, itemId, time) {
  const next = itinClone(doc);
  const day = next.days[dayIndex];
  const item = day && day.items.find((i) => i.id === itemId);
  if (!item || (time !== '' && !ITIN_TIME_RE.test(String(time).trim()))) return null;
  itinPlaceByTime(day, item, String(time).trim());
  itinSortDay(day);
  return next;
}

/* Drag and drop: the place goes to position `to` (counted in the day as it is now). It takes the part of the day of the place it
   was dropped next to. A place with an exact time that would end up out of time order loses the time (said in `cleared`).
   Returns { doc, cleared } or null when nothing changes. */
/* Where a place was dropped among the meals: before lunch is the morning, between lunch and dinner the afternoon (or the late
   afternoon, if it was dropped among late-afternoon places), after dinner the evening. `region` is 'morning', 'afternoon',
   'evening' or null (no meal to go by: the place it passed decides). A meal itself keeps its own part of the day. */
function itinRegionBand(region, passed) {
  if (region === 'morning') return 'Morning';
  if (region === 'evening') return 'Evening';
  if (region === 'afternoon') return passed === 'Late afternoon' ? 'Late afternoon' : 'Afternoon';
  return passed;
}

function itinReorder(doc, dayIndex, itemId, to, region = null) {
  const next = itinClone(doc);
  const day = next.days[dayIndex];
  if (!day) return null;
  const at = day.items.findIndex((i) => i.id === itemId);
  if (at < 0 || !Number.isInteger(to) || to < 0 || to >= day.items.length || (to === at && !region)) return null;
  const item = day.items.splice(at, 1)[0];
  day.items.splice(to, 0, item);
  const beside = to > at ? day.items[to - 1] : to < at ? day.items[to + 1] : null;     // the place it passed
  let band = beside ? itinBand(beside) : itinBand(item);
  if (region && !item.meal) band = itinRegionBand(region, band);
  if (to === at && band === itinBand(item)) return null;
  let cleared = '';
  item.when = band;
  if (item.time) {
    const above = day.items.slice(0, to).reverse().find((i) => i.time);
    const below = day.items.slice(to + 1).find((i) => i.time);
    if (itinPartOfTime(item.time) !== band || (above && above.time > item.time) || (below && below.time < item.time)) {
      cleared = item.time;
      delete item.time;
    }
  }
  itinSortDay(day);
  return { doc: next, cleared };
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
function itinAddFood(doc, stop, name, kind, extra = {}) {
  const clean = itinPlain(name, 80);
  const list = doc.pool[stop] || [];
  const planned = doc.days.some((d) => d.items.some((i) => i.name.toLowerCase() === clean.toLowerCase()));
  if (!clean || !doc.stops.some((s) => s.name === stop) || list.length >= ITIN_MAX_POOL || planned || list.some((p) => p.name.toLowerCase() === clean.toLowerCase())) return null;
  const next = itinClone(doc);
  next.pool[stop] = [...(next.pool[stop] || []), { name: clean, kind: kind === 'market' ? 'market' : 'food', area: itinPlain(extra.area, 60), hours: 0, note: itinPlain(extra.note, 240) }];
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
  if (item.url && itinCleanUrl(item.url)) return item.url;                 // the link the person pasted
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
// A picture address is kept only when it is on Google's own image servers (what a hotel search gives); the server checks the same
const ITIN_PHOTO = /^https:\/\/[a-z0-9-]+\.(googleusercontent\.com|ggpht\.com|gstatic\.com)\/[^\s<>"']+$/;
const itinCleanPhoto = (value) => (typeof value === 'string' && value.trim().length <= 500 && ITIN_PHOTO.test(value.trim()) ? value.trim() : '');

const ITIN_STAY_KINDS = ['hotel', 'rental', 'friend', 'home', 'other'];

// A web address a person typed for a stay (an Airbnb listing, a booking): kept only when it is a plain https address
function itinCleanLink(value) {
  const text = String(value || '').trim();
  if (!/^https:\/\/[^\s<>"']+$/i.test(text) || text.length > 400) return '';
  try { return new URL(text).protocol === 'https:' ? text : ''; } catch (error) { return ''; }
}

// fields: { kind, name, address, link, note, photo }. kind is hotel (the default), rental, friend, home or other.
function itinSetHotel(doc, stop, fields) {
  const next = itinClone(doc);
  next.hotels = next.hotels.filter((h) => h.stop !== stop);
  const name = itinPlain(fields.name, 80);
  const photo = itinCleanPhoto(fields.photo);
  const kind = ITIN_STAY_KINDS.includes(fields.kind) ? fields.kind : 'hotel';
  const link = itinCleanLink(fields.link);
  if (name) {
    next.hotels.push({ stop, name, address: itinPlain(fields.address, 120), note: itinPlain(fields.note, 160), ...(kind !== 'hotel' ? { kind } : {}),
      ...(link ? { link } : {}), ...(photo ? { photo } : {}) });
  }
  return next;
}

/* ---------- transport: a flight by its code, or a train, boat, bus or car by hand ---------- */

const ITIN_MAX_TRANSPORT = 24;
const ITIN_MODES = [['plane', 'Plane'], ['train', 'Train'], ['boat', 'Boat'], ['bus', 'Bus'], ['car', 'Car'], ['other', 'Other']];
// What a leg is called, for a sentence: "Remove train Nile Express"
function itinModeName(mode) {
  const found = ITIN_MODES.find((m) => m[0] === mode);
  return found && mode !== 'plane' ? found[1].toLowerCase() : 'flight';      // a plane is a flight
}
function itinModeOf(leg) {
  return ITIN_MODES.some((m) => m[0] === leg.mode) ? leg.mode : 'plane';     // the first versions only had planes
}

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

/* Adds a leg. `fields`: { mode (plane, train, boat, bus, car, other; plane if missing), code, date (YYYY-MM-DD), from, to, dep, arr (HH:MM, optional),
   arr_days, who (the names taking it; empty for everyone) }. A plane needs its flight code and airport codes; the others take free text: a number or a name (optional) and the places
   (the same rules as the server's). Returns { doc } or { error }. Nothing is looked up: what is shown is what was typed. */
function itinAddTransport(doc, fields) {
  const mode = ITIN_MODES.some((m) => m[0] === fields.mode) ? fields.mode : 'plane';
  const plane = mode === 'plane';
  const code = plane ? itinFlightCode(fields.code) : itinPlain(fields.code, 30);
  if (plane && !code) return { error: "A flight code is the airline's two letters and the number, for example EK 924." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fields.date || '')) || Number.isNaN(parseIso(fields.date).getTime())) return { error: `Pick the date of the ${itinModeName(mode)}.` };
  if (doc.flights.length >= ITIN_MAX_TRANSPORT) return { error: `An itinerary can hold ${ITIN_MAX_TRANSPORT} flights and other transport.` };
  const clock = (text) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(text || '')) ? text : '');
  let from;
  let to;
  if (plane) {
    const airport = (text) => (/^[A-Za-z]{3}$/.test(String(text || '').trim()) ? String(text).trim().toUpperCase() : '');
    if (String(fields.from || '').trim() && !airport(fields.from)) return { error: 'An airport is its three letters, for example DXB.' };
    if (String(fields.to || '').trim() && !airport(fields.to)) return { error: 'An airport is its three letters, for example CAI.' };
    from = airport(fields.from);
    to = airport(fields.to);
  } else {
    from = itinPlain(fields.from, 40);
    to = itinPlain(fields.to, 40);
    if (!code && !from && !to) return { error: "Say what it is (a train number, a boat's name) or where it goes from and to." };
  }
  const next = itinClone(doc);
  next.flights.push({
    id: itinNewId('f'), mode, code: code || '', from, to, date: fields.date, dep: clock(fields.dep), arr: clock(fields.arr),
    arr_days: Math.max(0, Math.min(2, Math.round(Number(fields.arr_days) || 0))), note: '',
  });
  const who = itinCleanWho(fields.who);
  if (who.length) next.flights[next.flights.length - 1].who = who;
  next.flights.sort((a, b) => (a.date + a.dep).localeCompare(b.date + b.dep));
  return { doc: next };
}

// Who takes a leg when not everyone does: unique names (the same rules as the server's). Empty means everyone.
function itinCleanWho(raw) {
  const out = [];
  (Array.isArray(raw) ? raw : []).forEach((n) => {
    const name = itinPlain(n, 40);
    if (name && !out.includes(name)) out.push(name);
  });
  return out.slice(0, 30);
}

function itinRemoveTransport(doc, legId) {
  const next = itinClone(doc);
  next.flights = next.flights.filter((f) => f.id !== legId);
  return next;
}

// The transport that leaves on a day of the trip
function itinTransportOn(doc, dayIndex) {
  const date = itinDayDate(doc, dayIndex);
  return date ? doc.flights.filter((f) => f.date === isoDay(date)) : [];
}

/* ---------- the map: where each place is ---------- */

const ITIN_NO_PIN = ['travel', 'free', 'stay', 'flight', 'note', 'relax'];     // rest has a Maps search but no pin of its own
const itinMissed = new Set();      // places looked up without luck during this visit, so they are not asked again
let ITIN_PAUSE = 0;                // milliseconds between two look-ups: none, the server keeps to the map service's one a second
const ITIN_BATCH = 4;              // found positions are saved together, this many at a time (the first one at once)
const ITIN_FLUSH_MS = 2500;        // ...or when this long has passed since the last save
let itinPlacing = 0;               // which run of lookups is current; starting another stops the one before

const itinKm = (a, b) => {
  const rad = (x) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

const itinPinKey = (item, stop) => `${stop}|${item.name}`.toLowerCase();
const itinWantsPin = (item) => !ITIN_NO_PIN.includes(item.kind) && !(Number.isFinite(item.lat) && Number.isFinite(item.lon));

/* One look-up of a place's position, asked of Detour's own server, which keeps what it has been told and asks OpenStreetMap
   at most once a second for everybody. The server only answers with a place near the city centre (a day trip gets a wider
   reach), so a name that exists in another country can never land on the map. Returns { lat, lon } or null for no answer;
   throws when the server cannot be reached or says it could not look it up. */
async function itinGeocode(query, centre, wide) {
  const params = new URLSearchParams({ q: query, lat: String(centre.lat), lon: String(centre.lon) });
  if (wide) params.set('wide', '1');
  const response = await fetch(`/api/geocode?${params}`);
  if (!response.ok) throw new Error(`The map service answered ${response.status}`);
  const answer = await response.json();
  const point = answer && answer.found ? { lat: Number(answer.lat), lon: Number(answer.lon), cached: answer.cached === true } : null;
  return point && Number.isFinite(point.lat) && Number.isFinite(point.lon) ? point : null;
}

// Keeps found positions on their items, in whatever the itinerary is in now (it may have been edited meanwhile), in ONE save.
// `found` is [{ id, point }]; returns the ids that were still in the itinerary.
function itinSetPins(docId, found) {
  const doc = itinGet(docId);
  if (!doc || !found.length) return [];
  const wanted = new Map(found.map((f) => [f.id, f.point]));
  const done = [];
  doc.days.forEach((d) => d.items.forEach((i) => {
    const point = wanted.get(i.id);
    if (!point) return;
    i.lat = Math.round(point.lat * 1e5) / 1e5;
    i.lon = Math.round(point.lon * 1e5) / 1e5;
    done.push(i.id);
  }));
  if (done.length) itinPut(doc, itinMemory.has(doc.id));
  return done;
}

/* Puts the places of an itinerary on the map, the days in `order` first. The server paces the look-ups (one a second at the
   map service, none for a place it already knows), and the positions found are saved together, not one by one.
   hooks: centre(stop) -> { lat, lon } | null, found(item, point) once a position is saved, progress(done, total),
   stopped(reason) with 'offline' or 'done'. Starting a new run ends the one before. Nothing is asked for a place that
   already has a position. */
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
  const pending = [];          // found but not saved yet: { item, point }
  let lastSave = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Saves what is waiting in one write. A run that has been replaced still saves (the positions are right) but says nothing.
  const save = () => {
    if (!pending.length) return;
    const batch = pending.splice(0);
    const kept = new Set(itinSetPins(docId, batch.map((b) => ({ id: b.item.id, point: b.point }))));
    lastSave = Date.now();
    if (run === itinPlacing) batch.forEach((b) => { if (kept.has(b.item.id)) hooks.found(b.item, b.point); });
  };
  hooks.progress(0, todo.length);
  for (const t of todo) {
    if (run !== itinPlacing) { save(); return; }
    const centre = await hooks.centre(t.stop);
    let point = null;
    if (centre) {
      const town = itinTown(t.stop);
      const asks = [`${t.item.name}, ${town}`];
      if (t.item.area) asks.push(`${t.item.name}, ${t.item.area}, ${town}`);
      try {
        for (const q of asks) {
          point = await itinGeocode(q, centre, t.item.kind === 'trip');
          if (run !== itinPlacing) { save(); return; }
          if (point) break;
          if (pause) await wait(pause);
        }
        failures = 0;
      } catch (error) {
        failures += 1;
        if (failures >= 3) { save(); if (run === itinPlacing) hooks.stopped('offline'); return; }
      }
    }
    if (run !== itinPlacing) { save(); return; }
    if (point) {
      pending.push({ item: t.item, point });
      if (!lastSave || pending.length >= ITIN_BATCH || Date.now() - lastSave >= ITIN_FLUSH_MS) save();
    } else if (centre) {
      itinMissed.add(itinPinKey(t.item, t.stop));
    }
    done += 1;
    hooks.progress(done, todo.length);
    if (pause && done < todo.length) await wait(pause);
  }
  save();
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

/* ---------- real restaurants and hotels, found through the server (see server/places.py) ---------- */

/* One search. kind is 'restaurants' or 'hotels'; params go in the address. Returns the server's answer; throws an Error whose
   message is fit to show and whose code is the server's (not_configured, budget, rate, bad_dates, upstream) or 'offline'. */
async function itinFind(kind, params) {
  let response;
  try {
    response = await fetch(`/api/find/${kind}?${new URLSearchParams(params)}`);
  } catch (error) {
    throw Object.assign(new Error('Could not reach the server.'), { code: 'offline' });
  }
  let body = null;
  try { body = await response.json(); } catch (error) { body = null; }
  if (!response.ok) {
    const detail = body && body.detail;
    const message = detail && typeof detail === 'object' && detail.message ? detail.message : typeof detail === 'string' ? detail : `The search answered ${response.status}.`;
    throw Object.assign(new Error(message), { code: detail && detail.code ? detail.code : 'upstream' });
  }
  return body;
}

// The day a search was made, as it is shown next to what it found: "27 Nov 2026"
function itinWhen(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function itinMoney(amount, code) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: code, maximumFractionDigits: 0 }).format(amount);
  } catch (error) {
    return `${amount} ${code}`;
  }
}

// What Google gave about a place, in one line: "★ 4.6 (3,210) · $$ · Egyptian restaurant"
function itinFoundLine(r) {
  const bits = [];
  if (r.rating) bits.push(`★ ${r.rating}${r.reviews ? ` (${r.reviews.toLocaleString('en')})` : ''}`);
  if (r.price) bits.push(r.price);
  if (r.category) bits.push(r.category);
  return bits.join(' · ');
}

// The fields of a day's place (or a list entry) from a restaurant the search found. The note says where the rating came from and when.
function itinFoodFromResult(r, found) {
  const rating = [r.rating ? `★ ${r.rating}${r.reviews ? ` (${r.reviews.toLocaleString('en')})` : ''}` : '', r.price].filter(Boolean).join(' · ');
  return {
    name: itinPlain(r.name, 80),
    area: itinPlain(r.address, 60),
    note: itinPlain(`${rating ? `${rating} · ` : ''}Google Maps, ${itinWhen(found.fetched_at)}`, 240),
    lat: r.lat,
    lon: r.lon,
    photo: itinCleanPhoto(r.photo),
  };
}

// The fields of a stay from a hotel the search found. Hotels are kept as typed text, so the note carries the price and its day.
function itinHotelFromResult(r, found) {
  const price = r.per_night ? `About ${itinMoney(r.per_night, r.currency)} a night for ${found.adults} ${found.adults === 1 ? 'adult' : 'adults'}` : '';
  const stars = r.stars ? `${r.stars}-star` : '';
  return {
    name: itinPlain(r.name, 80),
    address: '',
    note: itinPlain([stars, price].filter(Boolean).join(' · ') + `${stars || price ? ' · ' : ''}Google Hotels, ${itinWhen(found.fetched_at)}`, 160),
    photo: (r.images || []).map(itinCleanPhoto).find(Boolean) || '',
  };
}

/* ---------- taking the itinerary to Google My Maps ---------- */

const itinXml = (text) => String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const itinHasPoint = (i) => Number.isFinite(i.lat) && Number.isFinite(i.lon);
const itinDayName = (doc, index) => {
  const date = itinDayDate(doc, index);
  const when = date ? ` (${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})` : '';
  return `Day ${index + 1}: ${doc.days[index].title || itinTown(doc.days[index].stop)}${when}`;
};

/* A KML file of the places that have a position, one folder per day (My Maps makes each folder a layer). Returns
   { kml, placed, missing }: how many places are in it and how many have no position yet (those are in the spreadsheet). */
function itinKml(doc) {
  let placed = 0;
  let missing = 0;
  const folders = doc.days.map((day, index) => {
    const marks = [];
    day.items.forEach((i) => {
      if (ITIN_NO_PIN.includes(i.kind)) return;
      if (!itinHasPoint(i)) { missing += 1; return; }
      placed += 1;
      const text = [i.time || i.when, i.area, i.note].filter(Boolean).join(' · ');
      marks.push(`<Placemark><name>${itinXml(i.name)}</name>${text ? `<description>${itinXml(text)}</description>` : ''}<Point><coordinates>${i.lon},${i.lat},0</coordinates></Point></Placemark>`);
    });
    return marks.length ? `<Folder><name>${itinXml(itinDayName(doc, index))}</name>${marks.join('')}</Folder>` : '';
  }).filter(Boolean);
  const kml = `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${itinXml(doc.title || 'Detour itinerary')}</name>${folders.join('')}</Document></kml>\n`;
  return { kml, placed, missing };
}

// One spreadsheet cell. A text that a spreadsheet could take for a formula gets a leading apostrophe.
function itinCsvCell(value) {
  if (typeof value === 'number') return String(value);
  let text = String(value == null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/* Every place as a row: the day, the name, an address text My Maps can look up, and the position where there is one.
   When it asks which columns place the rows, choose "Address to look up" (or Latitude and Longitude for a file whose
   places all have a position). */
function itinCsv(doc) {
  const rows = [['Day', 'Day title', 'Date', 'Time of day', 'Type', 'Name', 'Area', 'Address to look up', 'Latitude', 'Longitude', 'Note']];
  doc.days.forEach((day, index) => {
    const town = itinTown(day.stop);
    const date = itinDayDate(doc, index);
    day.items.forEach((i) => {
      if (ITIN_NO_PIN.includes(i.kind)) return;
      rows.push([index + 1, day.title, date ? isoDay(date) : '', i.time || i.when, i.kind, i.name, i.area, [i.name, i.area, town].filter(Boolean).join(', '),
        itinHasPoint(i) ? i.lat : '', itinHasPoint(i) ? i.lon : '', i.note]);
    });
  });
  return `\uFEFF${rows.map((r) => r.map(itinCsvCell).join(',')).join('\r\n')}\r\n`;
}

// Hands a text to the browser as a file to save
function itinDownload(text, filename, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const itinFileName = (doc, ext) => `detour-${String(doc.title || 'itinerary').replace(/→/g, 'to').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'itinerary'}.${ext}`;
