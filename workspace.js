/* Detour: the itinerary workspace (Review my plans > Itineraries).

   One trip at a time: a photo header, then a line of circles (Overview, Day 1, Day 2 ...). The overview shows the whole trip:
   the days at a glance, where to stay, places to eat, tips. A day opens as a timeline you can change: add, remove, move.
   The documents themselves live in itinerary-store.js (every change is saved there at once); this file only draws.

   Nothing here asks a model by itself. Writing an itinerary happens when the person presses the button, because it can
   cost a model call, and an itinerary is never rewritten without asking. */

const WS_KIND = {
  sight: 'Sight', museum: 'Museum', walk: 'Walk', view: 'Viewpoint', market: 'Market', food: 'Food', trip: 'Day trip',
  travel: 'Travel', free: 'Free time', stay: 'Stay', flight: 'Flight', note: 'Note',
};
const WS_ADD_KINDS = ['sight', 'museum', 'walk', 'view', 'market', 'food', 'trip', 'note'];

// What the workspace is showing right now. `day` is 'overview' or a day's index.
const wsState = { trip: null, day: 'overview', adding: null, busy: null, error: '', undo: null, confirm: false };
let wsHost = null;
let wsItem = null;

function wsRefresh() {
  if (wsHost && wsHost.isConnected && wsItem) drawWorkspace(wsHost, wsItem);
}

function wsReset() {
  Object.assign(wsState, { day: 'overview', adding: null, error: '', undo: null, confirm: false });
}

function wsNode(tag, className, text) {
  const node = el(tag, text);
  if (className) node.className = className;
  return node;
}

/* ---------- dates ---------- */

function wsDate(doc, index) {
  const start = doc.depart ? parseIso(doc.depart) : null;
  return start && !Number.isNaN(start.getTime()) ? addDays(start, index) : null;
}

// "Day 3 · Thu 2 Apr", or just "Day 3" when the trip has no dates
function wsDayLabel(doc, index, long = false) {
  return wsDate(doc, index) ? `Day ${index + 1} · ${wsDayText(doc, index, long)}` : `Day ${index + 1}`;
}

function wsDayText(doc, index, long = false) {
  const date = wsDate(doc, index);
  if (!date) return `Day ${index + 1}`;
  return date.toLocaleDateString('en-GB', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
}

// Each place with its nights and, when the trip has a date, the hotel dates: [{ name, nights, checkin, checkout }]
function wsStops(doc) {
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

function wsHours(day) {
  return day.items.filter(ITIN_REAL).reduce((sum, i) => sum + (i.hours || 0), 0);
}

/* ---------- the trip strip ---------- */

function wsTripStrip(trips) {
  const strip = wsNode('div', 'ws-strip');
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Your trips');
  trips.forEach((t) => {
    const b = el('button');
    b.type = 'button';
    b.className = 'ws-trip';
    b.setAttribute('aria-pressed', String(t.id === reviewState.itinerary));
    const thumb = el('i');
    paintTrip(thumb, t);
    const text = el('span');
    const doc = itinGet(t.id);
    text.append(el('strong', t.title), el('small', t.from ? shortRange(t.from, t.to) : 'No dates yet'));
    text.appendChild(wsNode('em', doc ? 'is-ready' : '', doc ? `${doc.days.length} days planned` : 'Not planned yet'));
    b.append(thumb, text);
    b.addEventListener('click', () => {
      if (t.id === reviewState.itinerary) return;
      reviewState.itinerary = t.id;
      wsReset();
      renderItineraries();
    });
    strip.appendChild(b);
  });
  return strip;
}

/* ---------- the workspace ---------- */

function drawWorkspace(host, item) {
  wsHost = host;
  wsItem = item;
  host.replaceChildren();
  if (wsState.trip !== item.id) {          // another trip than the one drawn last: start at its overview
    wsReset();
    wsState.trip = item.id;
  }
  const doc = itinGet(item.id);
  if (doc && wsState.day !== 'overview' && !doc.days[wsState.day]) wsState.day = 'overview';
  host.appendChild(wsHero(item, doc));
  if (wsState.busy === item.id) {
    host.appendChild(wsLoading(item, doc));
    return;
  }
  if (!doc) {
    host.appendChild(wsEmpty(item));
    return;
  }
  host.appendChild(wsBar(item));
  host.appendChild(wsDayLine(doc));
  const body = wsNode('div', 'ws-body');
  body.id = 'ws-body';
  body.setAttribute('role', 'region');
  body.setAttribute('aria-label', wsState.day === 'overview' ? 'Trip overview' : `Day ${wsState.day + 1}`);
  body.appendChild(wsState.day === 'overview' ? wsOverview(item, doc) : wsDayView(item, doc, wsState.day));
  host.appendChild(body);
}

function wsHero(item, doc) {
  const hero = wsNode('header', 'ws-hero');
  paintTrip(hero, item, 'rgba(20, 28, 36, .45)');
  const text = el('div');
  const bits = [datesText(item), `${item.people} ${item.people === 1 ? 'traveller' : 'travellers'}`];
  if (doc) bits.push(`${doc.days.length} days`, `${itinPlaceCount(doc)} places`);
  text.append(statusBadge(item), el('h3', item.title), el('p', bits.join(' · ')));
  hero.appendChild(text);
  return hero;
}

// What is true about where this itinerary is kept, said plainly
function wsKeptText(item) {
  if (item.sample) return 'This is an example trip, so its itinerary is only kept until you leave the page.';
  return authUser() ? 'Saved to your account as you change it.' : 'Saved in this browser. Sign in to keep it on all your devices.';
}

function wsBar(item) {
  const bar = wsNode('div', 'ws-bar');
  bar.appendChild(wsNode('p', 'ws-kept', wsKeptText(item)));
  const actions = el('div');
  if (wsState.confirm) {
    actions.append(wsNode('span', 'ws-ask', 'Write a new one? Your changes to this one are replaced.'));
    const yes = reviewButton('Write a new one');
    yes.addEventListener('click', () => wsCreate(item));
    const no = reviewButton('Keep mine', 'outline');
    no.addEventListener('click', () => { wsState.confirm = false; wsRefresh(); });
    actions.append(yes, no);
  } else {
    const again = reviewButton('Write it again with AI', 'outline');
    again.addEventListener('click', () => { wsState.confirm = true; wsRefresh(); });
    actions.appendChild(again);
  }
  bar.appendChild(actions);
  return bar;
}

function wsEmpty(item) {
  const box = wsNode('div', 'ws-empty');
  box.append(
    el('h4', 'No itinerary for this trip yet'),
    el('p', 'Detour plans the days from its city guides: what to see, which areas to stay in and a few tips. It takes a moment, and you can change every part of it after.'),
  );
  if (wsState.error) {
    const problem = wsNode('p', 'ws-problem', wsState.error);
    problem.setAttribute('role', 'alert');
    box.appendChild(problem);
  }
  const make = reviewButton(wsState.error ? 'Try again' : 'Create the itinerary');
  make.addEventListener('click', () => wsCreate(item));
  if (wsState.busy) {                      // one at a time: each can take up to a minute
    make.disabled = true;
    box.appendChild(wsNode('p', 'ws-sub', 'Another itinerary is being written. This one can start when it is done.'));
  }
  box.appendChild(make);
  return box;
}

function wsLoading(item, doc) {
  const box = wsNode('div', 'ws-loading');
  box.setAttribute('role', 'status');
  box.append(
    wsNode('span', 'ws-spin'),
    el('strong', `Writing the itinerary for ${item.title}`),
    el('p', doc ? 'Your current itinerary stays as it is until the new one is ready.' : 'Reading the guides and planning the days. A city nobody has asked about before can take up to a minute.'),
  );
  return box;
}

async function wsCreate(item) {
  if (wsState.busy) return;
  wsState.busy = item.id;
  wsState.error = '';
  wsState.confirm = false;
  wsRefresh();
  const result = await itinCreate(item);
  wsState.busy = null;
  const here = wsItem && wsItem.id === item.id;
  if (result.ok) {
    itinPut(result.doc, item.sample);
    if (here) Object.assign(wsState, { day: 'overview', adding: null, undo: null });
  } else {
    wsState.error = result.message || 'The itinerary could not be written.';
  }
  if (here) {
    if (result.ok) renderItineraries();      // the trip strip says "planned" now
    else wsRefresh();
  }
}

/* ---------- the line of days ---------- */

function wsDayLine(doc) {
  const nav = wsNode('nav', 'ws-line');
  nav.setAttribute('aria-label', 'Days of the trip');
  const list = el('ol');
  const active = wsState.day === 'overview' ? 0 : wsState.day + 1;
  const points = [{ key: 'overview', top: 'Trip', bottom: 'Overview', label: 'Trip overview', city: '' }];
  doc.days.forEach((d, i) => {
    const date = wsDate(doc, i);
    points.push({
      key: i,
      top: String(i + 1),
      bottom: date ? date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : `Day ${i + 1}`,
      label: `Day ${i + 1}, ${d.title}`,
      city: i === 0 || doc.days[i - 1].stop !== d.stop ? d.stop : '',
    });
  });
  points.forEach((p, n) => {
    const li = wsNode('li', 'ws-point');
    if (n <= active) li.classList.add('is-reached');
    li.appendChild(wsNode('span', 'ws-city', p.city));
    const dot = el('button');
    dot.type = 'button';
    dot.className = `ws-dot${p.key === 'overview' ? ' is-overview' : ''}`;
    dot.setAttribute('aria-label', p.label);
    dot.dataset.point = String(p.key);
    if (n === active) dot.setAttribute('aria-current', 'step');
    dot.appendChild(el('b', p.top));
    dot.addEventListener('click', () => wsGo(p.key));
    li.append(dot, el('small', p.bottom));
    list.appendChild(li);
  });
  list.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    const to = active + step;
    if (to < 0 || to >= points.length) return;
    e.preventDefault();
    wsGo(points[to].key, true);
  });
  nav.appendChild(list);
  requestAnimationFrame(() => {
    const here = nav.querySelector('[aria-current]');
    if (here && here.scrollIntoView) here.scrollIntoView({ inline: 'center', block: 'nearest' });
  });
  return nav;
}

function wsGo(key, keepFocus = false) {
  wsState.day = key;
  wsState.adding = null;
  wsState.undo = null;
  wsRefresh();
  if (keepFocus && wsHost) {
    const dot = wsHost.querySelector('.ws-dot[aria-current]');
    if (dot) dot.focus();
  }
}

/* ---------- the overview ---------- */

function wsSection(title, sub) {
  const sec = wsNode('section', 'ws-sec');
  sec.appendChild(el('h4', title));
  if (sub) sec.appendChild(wsNode('p', 'ws-sub', sub));
  return sec;
}

function wsOverview(item, doc) {
  const wrap = wsNode('div', 'ws-over');
  const stats = wsNode('div', 'ws-stats');
  const places = new Set(doc.days.flatMap((d) => d.items.filter(ITIN_REAL).map((i) => i.name.toLowerCase())));
  const cities = new Set(doc.days.map((d) => d.stop)).size;
  [[doc.days.length, 'days'], [cities, cities === 1 ? 'city' : 'cities'], [places.size, 'places planned'], [doc.stay.length, 'areas to stay in']]
    .forEach(([n, label]) => {
      const tile = wsNode('div', 'ws-stat');
      tile.append(el('strong', String(n)), el('span', label));
      stats.appendChild(tile);
    });
  wrap.appendChild(stats);
  if (doc.note) wrap.appendChild(wsNode('p', 'ws-note', doc.note));
  wrap.appendChild(wsGlance(doc));
  wrap.appendChild(wsStay(item, doc));
  const eat = wsEat(doc);
  if (eat) wrap.appendChild(eat);
  const tips = wsTips(doc);
  if (tips) wrap.appendChild(tips);
  return wrap;
}

function wsGlance(doc) {
  const sec = wsSection('The days at a glance', 'Press a day to open it and change it.');
  const stops = wsStops(doc);
  itinStopsOf(doc).forEach((group) => {
    const info = stops.find((s) => s.name === group.stop);
    const head = wsNode('h5', 'ws-group', group.stop);
    if (info && info.nights) head.appendChild(wsNode('small', '', `${info.nights} ${info.nights === 1 ? 'night' : 'nights'}`));
    sec.appendChild(head);
    const grid = wsNode('div', 'ws-days');
    group.days.forEach((i) => {
      const day = doc.days[i];
      const card = el('button');
      card.type = 'button';
      card.className = 'ws-daycard';
      card.dataset.day = String(i);
      card.append(wsNode('small', '', wsDayLabel(doc, i)), el('strong', day.title));
      const real = day.items.filter(ITIN_REAL);
      const list = el('ul');
      real.slice(0, 3).forEach((it) => list.appendChild(wsNode('li', `ws-k-${it.kind}`, it.name)));
      if (real.length > 3) list.appendChild(wsNode('li', 'ws-more', `+ ${real.length - 3} more`));
      if (!real.length) list.appendChild(wsNode('li', 'ws-more', 'Nothing planned yet'));
      card.appendChild(list);
      card.addEventListener('click', () => wsGo(i));
      grid.appendChild(card);
    });
    sec.appendChild(grid);
  });
  return sec;
}

function wsStay(item, doc) {
  const sec = wsSection('Where to stay', 'Areas the city guides suggest. Detour does not list hotels yet: each button opens a hotel search for that area, with your dates.');
  const adults = Math.max(1, Math.min(9, item.people || 1));
  const cards = wsNode('div', 'ws-stays');
  wsStops(doc).forEach((stop) => {
    if (stop.nights < 1 && doc.stops.length > 1) return;
    const areas = doc.stay.filter((s) => s.stop === stop.name);
    const searchParams = (area) => {
      const p = { city: stop.name, adults };
      if (area) p.area = area;
      if (stop.checkin) Object.assign(p, { checkin: stop.checkin, checkout: stop.checkout });
      return p;
    };
    areas.forEach((a) => {
      const card = wsNode('div', 'ws-stay');
      card.append(wsNode('small', '', itinTown(stop.name)), el('strong', a.area), el('p', a.why || ''));
      card.appendChild(bookingButton(`Search hotels in ${a.area}`, 'stay', () => searchParams(a.area), 'book-link ws-book'));
      cards.appendChild(card);
    });
    const all = wsNode('div', 'ws-stay is-all');
    all.append(wsNode('small', '', itinTown(stop.name)), el('strong', areas.length ? 'Anywhere in town' : 'Hotels'));
    all.appendChild(el('p', areas.length ? `${stop.nights} ${stop.nights === 1 ? 'night' : 'nights'}.` : `No areas suggested for ${itinTown(stop.name)} yet.`));
    all.appendChild(bookingButton(`Search hotels in ${itinTown(stop.name)}`, 'stay', () => searchParams(null), 'book-link ws-book'));
    cards.appendChild(all);
  });
  sec.appendChild(cards);
  return sec;
}

// Where the food and markets of the guides are, with the day each one is planned for (if any)
function wsEat(doc) {
  const rows = [];
  const seen = new Set();
  const planned = new Map();
  doc.days.forEach((d, i) => d.items.forEach((it) => { if (!planned.has(it.name.toLowerCase())) planned.set(it.name.toLowerCase(), i); }));
  const take = (it, stop) => {
    const key = it.name.toLowerCase();
    if (seen.has(key) || (it.kind !== 'food' && it.kind !== 'market')) return;
    seen.add(key);
    rows.push({ it, stop, day: planned.has(key) ? planned.get(key) : null });
  };
  doc.days.forEach((d) => d.items.forEach((it) => take(it, d.stop)));
  Object.keys(doc.pool).forEach((stop) => doc.pool[stop].forEach((it) => take(it, stop)));
  if (!rows.length) return null;
  const sec = wsSection('Food and markets', 'From the city guides. They open in Google Maps.');
  const list = wsNode('ul', 'ws-eat');
  rows.slice(0, 12).forEach(({ it, stop, day }) => {
    const li = el('li');
    const link = el('a', it.name);
    link.href = itinMapsLink(it, itinTown(stop));
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    li.append(link, wsNode('small', '', [it.area, day === null ? '' : `Day ${day + 1}`].filter(Boolean).join(' · ')));
    list.appendChild(li);
  });
  sec.appendChild(list);
  return sec;
}

function wsTips(doc) {
  if (!doc.tips.length) return null;
  const sec = wsSection('Good to know');
  const list = wsNode('ul', 'ws-tips');
  doc.tips.forEach((t) => {
    const li = el('li');
    li.append(wsNode('strong', '', itinTown(t.stop)), el('span', t.text));
    if (t.ai) li.appendChild(wsAiBadge());
    list.appendChild(li);
  });
  sec.appendChild(list);
  return sec;
}

function wsAiBadge() {
  const badge = wsNode('span', 'ws-ai', 'AI');
  badge.title = 'Written by an AI model and not checked by a person. Check opening times before you go.';
  return badge;
}

/* ---------- a day ---------- */

// Saves a changed itinerary; `before` is what Undo brings back (null when the change needs no undo)
function wsChange(next, undoText, before) {
  if (!next) return;
  wsState.undo = undoText && before ? { text: undoText, doc: before } : null;
  itinPut(next, wsItem.sample);
  wsRefresh();
}

function wsDayView(item, doc, index) {
  const day = doc.days[index];
  const wrap = wsNode('div', 'ws-dayview');

  const head = wsNode('div', 'ws-dayhead');
  const prev = reviewButton(index === 0 ? '← Overview' : `← Day ${index}`, 'outline');
  prev.addEventListener('click', () => wsGo(index === 0 ? 'overview' : index - 1));
  const next = reviewButton(index === doc.days.length - 1 ? 'Overview →' : `Day ${index + 2} →`, 'outline');
  next.addEventListener('click', () => wsGo(index === doc.days.length - 1 ? 'overview' : index + 1));
  const title = el('div');
  const hours = wsHours(day);
  title.append(
    wsNode('small', '', `${wsDayLabel(doc, index, true)} · ${itinTown(day.stop)}`),
    el('h4', day.title),
    wsNode('span', 'ws-sum', `${day.items.filter(ITIN_REAL).length} places${hours ? ` · about ${hours} h` : ''}`),
  );
  head.append(prev, title, next);
  wrap.appendChild(head);

  if (wsState.undo) {
    const bar = wsNode('div', 'ws-undo');
    bar.setAttribute('role', 'status');
    bar.appendChild(el('span', wsState.undo.text));
    const back = el('button', 'Undo');
    back.type = 'button';
    back.addEventListener('click', () => {
      const saved = wsState.undo.doc;
      wsState.undo = null;
      itinPut(saved, wsItem.sample);
      wsRefresh();
    });
    bar.appendChild(back);
    wrap.appendChild(bar);
  }

  const list = wsNode('ol', 'ws-items');
  if (!day.items.length) list.appendChild(wsNode('li', 'ws-none', 'Nothing in this day yet. Add something below.'));
  day.items.forEach((it, pos) => list.appendChild(wsItemRow(doc, index, it, pos, day.items.length)));
  wrap.appendChild(list);

  const add = wsNode('button', 'ws-plus');
  add.type = 'button';
  add.setAttribute('aria-expanded', String(wsState.adding === index));
  add.append(wsNode('b', '', wsState.adding === index ? '−' : '+'), el('span', wsState.adding === index ? 'Close' : 'Add something to this day'));
  add.addEventListener('click', () => { wsState.adding = wsState.adding === index ? null : index; wsRefresh(); });
  wrap.appendChild(add);
  if (wsState.adding === index) wrap.appendChild(wsAddPanel(doc, index));
  return wrap;
}

function wsLink(text, href, title) {
  const a = el('a', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  if (title) a.title = title;
  return a;
}

function wsItemRow(doc, dayIndex, it, pos, total) {
  const li = wsNode('li', `ws-item ws-k-${it.kind}`);
  li.dataset.id = it.id;
  li.appendChild(wsNode('span', 'ws-when', it.when));
  const card = wsNode('div', 'ws-card');
  const top = wsNode('div', 'ws-card-top');
  top.appendChild(wsNode('span', 'ws-kind', WS_KIND[it.kind] || 'Place'));
  if (it.ai) top.appendChild(wsAiBadge());
  card.append(top, wsNode('strong', 'ws-name', it.name));
  const meta = [it.area, it.hours ? `about ${it.hours} h` : ''].filter(Boolean).join(' · ');
  if (meta) card.appendChild(wsNode('span', 'ws-meta', meta));
  if (it.note) card.appendChild(wsNode('p', 'ws-text', it.note));

  const town = itinTown(doc.days[dayIndex].stop);
  if (ITIN_REAL(it)) {
    const links = wsNode('div', 'ws-links');
    links.appendChild(wsLink('Open in Maps', itinMapsLink(it, town)));
    if (ITIN_TICKET_KINDS.includes(it.kind)) links.appendChild(wsLink('Find tickets', itinTicketsLink(it, town), 'A web search. Detour does not sell tickets yet.'));
    card.appendChild(links);
  }

  const tools = wsNode('div', 'ws-tools');
  const small = (label, text, onClick, disabled = false) => {
    const b = el('button', text);
    b.type = 'button';
    b.dataset.act = label.toLowerCase().replace(/\s+/g, '-');
    b.setAttribute('aria-label', `${label}: ${it.name}`);
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  };
  tools.append(
    small('Move up', '↑', () => wsChange(itinMoveItem(doc, dayIndex, it.id, -1)), pos === 0),
    small('Move down', '↓', () => wsChange(itinMoveItem(doc, dayIndex, it.id, 1)), pos === total - 1),
  );
  const when = el('select');
  when.setAttribute('aria-label', `Part of the day: ${it.name}`);
  ITIN_WHENS.forEach((w) => { const o = el('option', w); o.value = w; o.selected = w === it.when; when.appendChild(o); });
  when.addEventListener('change', () => wsChange(itinSetWhen(doc, dayIndex, it.id, when.value)));
  tools.appendChild(when);
  if (doc.days.length > 1) {
    const move = el('select');
    move.setAttribute('aria-label', `Move to another day: ${it.name}`);
    const first = el('option', 'Move to…');
    first.value = '';
    move.appendChild(first);
    doc.days.forEach((d, n) => {
      if (n === dayIndex) return;
      const o = el('option', wsDayLabel(doc, n));
      o.value = String(n);
      o.disabled = d.items.length >= ITIN_MAX_ITEMS;
      move.appendChild(o);
    });
    move.addEventListener('change', () => {
      if (move.value === '') return;
      wsChange(itinMoveToDay(doc, dayIndex, it.id, Number(move.value)), `Moved ${it.name} to day ${Number(move.value) + 1}.`, doc);
    });
    tools.appendChild(move);
  }
  tools.appendChild(small('Remove', 'Remove', () => wsChange(itinRemoveItem(doc, dayIndex, it.id), `Removed ${it.name}.`, doc)));
  card.appendChild(tools);
  li.appendChild(card);
  return li;
}

function wsAddPanel(doc, dayIndex) {
  const day = doc.days[dayIndex];
  const panel = wsNode('div', 'ws-add');
  if (day.items.length >= ITIN_MAX_ITEMS) {
    panel.appendChild(el('p', `This day already has ${ITIN_MAX_ITEMS} things. Remove one or move it to another day first.`));
    return panel;
  }
  const aiStop = (doc.guide.ai || []).includes(day.stop);
  const ideas = itinIdeas(doc, day.stop);
  if (ideas.length) {
    panel.appendChild(el('h5', `From the guide for ${itinTown(day.stop)}`));
    const chips = wsNode('div', 'ws-ideas');
    ideas.slice(0, 10).forEach((p) => {
      const b = el('button');
      b.type = 'button';
      b.className = `ws-idea ws-k-${p.kind}`;
      b.append(el('strong', p.name), wsNode('small', '', [p.area, WS_KIND[p.kind] || ''].filter(Boolean).join(' · ')));
      b.addEventListener('click', () => wsChange(itinAddItem(doc, dayIndex, { ...p, source: 'guide', ai: aiStop }), `Added ${p.name}.`, doc));
      chips.appendChild(b);
    });
    panel.appendChild(chips);
  }

  panel.appendChild(el('h5', 'Or add your own'));
  const form = wsNode('form', 'ws-form');
  const name = el('input');
  name.type = 'text';
  name.maxLength = 80;
  name.placeholder = 'A place, a plan, a reservation…';
  name.setAttribute('aria-label', 'What to add');
  const kind = el('select');
  kind.setAttribute('aria-label', 'What kind of thing');
  WS_ADD_KINDS.forEach((k) => { const o = el('option', WS_KIND[k]); o.value = k; kind.appendChild(o); });
  const when = el('select');
  when.setAttribute('aria-label', 'Part of the day');
  ITIN_WHENS.forEach((w) => { const o = el('option', w); o.value = w; when.appendChild(o); });
  when.value = itinDefaultWhen(kind.value);
  kind.addEventListener('change', () => { when.value = itinDefaultWhen(kind.value); });
  const submit = reviewButton('Add');
  submit.type = 'submit';
  form.append(name, kind, when, submit);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = name.value.trim();
    if (!text) { name.focus(); return; }
    wsChange(itinAddItem(doc, dayIndex, { name: text, kind: kind.value, when: when.value, source: 'manual', ai: false }), `Added ${text}.`, doc);
  });
  panel.appendChild(form);
  return panel;
}
