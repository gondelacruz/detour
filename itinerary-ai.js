/* Detour: asking the AI about an itinerary (the server side is server/itinerary_chat.py).

   The conversation happens on the itinerary page (workspace-chat.js). This file is the part that has no screen: sending the
   itinerary and what has been said, reading the answer, and applying the operations of a proposal to a document. The server has
   already checked every operation against the itinerary it was sent; the checks here are for an itinerary that changed since. */

const ITIN_AI_OPS = ['add', 'remove', 'move', 'title', 'place'];

// What came back, or why not: { ok: true, say, suggestions, proposal } or { ok: false, code, message }.
// `messages` is [{ role: 'user' | 'assistant', text }], `day` the open day counted from 1 (null on the overview).
async function itinAiAsk(doc, messages, day) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const request = { document: doc, messages };
    if (day) request.day = day;
    const response = await fetch('/api/itinerary/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = body && typeof body.detail === 'object' && body.detail ? body.detail : {};
      return { ok: false, code: detail.code || 'upstream', message: detail.message || '' };
    }
    const suggestions = Array.isArray(body.suggestions) ? body.suggestions.filter((s) => typeof s === 'string' && s.trim()).slice(0, 3) : [];
    return { ok: true, say: String(body.say || ''), suggestions, proposal: itinAiProposal(body.proposal) };
  } catch (error) {
    return { ok: false, code: error.name === 'AbortError' ? 'slow' : 'offline', message: '' };
  } finally {
    clearTimeout(timer);
  }
}

// A proposal as the page will use it, or null when it has nothing usable: { summary, ops, auto }. `auto` is the server's word that the
// change is small and clear enough to make without asking (the server only says so for up to three operations and one removal).
function itinAiProposal(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.ops)) return null;
  const whole = (n) => Number.isInteger(n) && n >= 1 && n <= ITIN_MAX_DAYS;
  const ops = raw.ops.slice(0, 12).filter((op) => {
    if (!op || !ITIN_AI_OPS.includes(op.op)) return false;
    if (op.op === 'add') return whole(op.day) && op.item && typeof op.item.name === 'string' && op.item.name.trim();
    if (op.op === 'remove') return typeof op.id === 'string' && op.id;
    if (op.op === 'move') return typeof op.id === 'string' && op.id && (whole(op.day) || ITIN_WHENS.includes(op.when));
    if (op.op === 'place') return whole(op.from) && whole(op.to) && op.to >= op.from && typeof op.name === 'string' && op.name.trim();
    return whole(op.day) && typeof op.title === 'string' && op.title.trim();
  });
  return ops.length ? { summary: String(raw.summary || '').slice(0, 160), ops, auto: raw.auto === true } : null;
}

function itinAiSetTitle(doc, dayIndex, title) {
  const next = itinClone(doc);
  const day = next.days[dayIndex];
  const text = itinPlain(title, 80);
  if (!day || !text) return null;
  day.title = text;
  return next;
}

/* Some days spent in another place (a road trip to Oman): those days move to it, and the places of the trip follow the days, each with
   as many nights as it has days (the last place one fewer, so the nights add up as before). Returns the changed copy, or null. */
function itinAiSetPlace(doc, from, to, name) {
  const text = itinPlain(name, 60);
  if (!text || from < 1 || to > doc.days.length || to < from || to - from + 1 >= doc.days.length) return null;
  const next = itinClone(doc);
  for (let i = from - 1; i < to; i += 1) next.days[i].stop = text;
  itinStopsFromDays(doc, next);
  return next;
}

// The places of an itinerary worked out again from its days (after a day moved to another place), keeping what was known of each.
// A place has a night for each of its days, except the last, whose last day is the day home; the nights add up as before.
function itinStopsFromDays(before, next) {
  const total = before.stops.reduce((n, s) => n + (s.nights || 0), 0);
  const runs = itinStopsOf(next);
  const stops = runs.map((r, k) => {
    const known = before.stops.find((s) => s.name === r.stop) || { name: r.stop };
    return { ...known, nights: k === runs.length - 1 ? r.days.length - 1 : r.days.length };
  });
  let diff = total - stops.reduce((n, s) => n + s.nights, 0);
  for (let k = stops.length - 1; k >= 0 && diff !== 0; k -= 1) {
    const change = diff > 0 ? diff : Math.max(diff, -stops[k].nights);
    stops[k].nights += change;
    diff -= change;
  }
  next.stops = stops;
  next.title = itinPlaceNames(stops).join(' · ');
  return next;
}

// The different places of an itinerary, in the order they come, each once (Dubai, Oman and back to Dubai is Dubai · Oman)
function itinPlaceNames(stops) {
  const names = [];
  stops.forEach((s) => { if ((s.nights > 0 || stops.length === 1) && !names.includes(itinTown(s.name))) names.push(itinTown(s.name)); });
  return names.length ? names : [itinTown(stops[0].name)];
}

// The day (index) a place is in, or -1
function itinAiDayOf(doc, itemId) {
  return doc.days.findIndex((d) => d.items.some((i) => i.id === itemId));
}

/* Applies a proposal's operations in order. A place that is no longer there, or a day that is full, skips that one operation.
   Returns { doc, added: [ids of the new places], skipped }; `doc` is the same object when nothing could be applied. */
function itinAiApply(doc, ops) {
  let next = doc;
  const added = [];
  let skipped = 0;
  ops.forEach((op) => {
    let changed = null;
    if (op.op === 'add') {
      const day = next.days[op.day - 1];
      const known = new Set(day ? day.items.map((i) => i.id) : []);
      changed = day ? itinAddItem(next, op.day - 1, { ...op.item }) : null;
      const made = changed && changed.days[op.day - 1].items.find((i) => !known.has(i.id));
      if (made) added.push(made.id);
    } else if (op.op === 'remove') {
      const at = itinAiDayOf(next, op.id);
      changed = at >= 0 ? itinRemoveItem(next, at, op.id) : null;
    } else if (op.op === 'move') {
      let at = itinAiDayOf(next, op.id);
      if (at >= 0) {
        changed = next;
        if (op.day && op.day - 1 !== at) {
          changed = itinMoveToDay(changed, at, op.id, op.day - 1);
          at = op.day - 1;
        }
        if (changed && op.when) changed = itinSetWhen(changed, at, op.id, op.when);
      }
    } else if (op.op === 'title') {
      changed = itinAiSetTitle(next, op.day - 1, op.title);
    } else if (op.op === 'place') {
      changed = itinAiSetPlace(next, op.from, op.to, op.name);
    }
    if (changed) next = changed;
    else skipped += 1;
  });
  if (next !== doc) itinKeepTitles(doc, next);        // a day whose place was taken out gets a new title, unless a title operation renamed it
  return { doc: next, added, skipped };
}
