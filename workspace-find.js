/* Detour: finding real restaurants and hotels from the itinerary page (the server side is server/places.py).
   Names, ratings and prices are Google's, shown as it gave them with the day they were looked up. Nothing here is written by an AI
   model. A search uses one of the site's monthly searches unless the same one was made lately; the page says when it was kept.
   Restaurants open in a window (map on the left with the day's places and the places found, the list on the right); the bar at the
   bottom of the page changes the search there. Hotels are searched on each city's stay card. */

function ipFindState() {
  if (!ipState.find) ipState.find = { food: null, hotels: {} };
  return ipState.find;
}

// The page is still showing this itinerary (a search can finish after the person has gone elsewhere)
const ipFindHere = (trip) => !!ipItem && ipItem.id === trip && !!ipUi.main && ipUi.main.isConnected;

const ipFindLink = (r, town) => (/^https:\/\/www\.google\.com\/maps\//.test(r.maps_url || '') ? r.maps_url : itinMapsLink({ name: r.name, area: r.address || '' }, town));

// "Looked up 27 Nov 2026 on Google." and, when the month's searches are nearly used up, how many are left
function ipFindMeta(data) {
  const bits = [`Looked up ${itinWhen(data.fetched_at)} on Google${data.cached ? ', an earlier search that was kept, so it cost nothing' : ''}.`];
  if (Number.isFinite(data.searches_left) && data.searches_left <= 20) bits.push(`${data.searches_left} searches left this month.`);
  return ipNode('p', 'ip-sub ip-findmeta', bits.join(' '));
}

/* ---------- restaurants: the window with the map ---------- */

const IP_LETTERS = 'ABCDEFGHIJKLMNOPQRST';
let ipFinder = null;          // the window that is open: { trip, day, meal, q, busy, error, data, added, selected, run, map, layer, ... }

// Where to look for a day: the middle of the places of that day that are on the map, else null (the city's centre is used)
function ipFinderCentre(doc, dayIndex) {
  const there = doc.days[dayIndex].items.filter((i) => !ITIN_NO_PIN.includes(i.kind) && Number.isFinite(i.lat) && Number.isFinite(i.lon));
  if (!there.length) return null;
  return { lat: there.reduce((n, i) => n + i.lat, 0) / there.length, lon: there.reduce((n, i) => n + i.lon, 0) / there.length };
}

// What is sent to Google Maps: the meal and what the person typed ("dinner rooftop overlooking the Nile")
function ipFinderQuery(meal, words) {
  const w = String(words || '').replace(/\s+/g, ' ').trim();
  if (!meal) return w.slice(0, 80);
  return (new RegExp(`\\b${meal}\\b`, 'i').test(w) ? w : `${meal} ${w}`.trim()).slice(0, 80);
}

/* The bar at the bottom also finds restaurants (it is not the AI that does it). A message that asks to find somewhere to eat, such
   as "find a dinner place overlooking the Nile on day 2", opens the window for that day; while the window is open, whatever is
   typed in the bar is the new search. Returns null when the text is not a restaurant search. */
function ipFinderWanted(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const asks = /^(?:please |can you |could you |i(?:'d| would) like (?:you to )?)?(?:find|search(?: for)?|look(?: for| up)?|show(?: me)?|recommend|suggest|get me|where (?:can|should) (?:i|we) (?:eat|get|have|find))\b/i;
  const food = /\b(restaurants?|cafes?|cafés?|breakfast|brunch|lunch|dinner|supper|place to eat|places to eat|somewhere to eat|food|eat)\b/i;
  if (!asks.test(t) || !food.test(t)) return null;
  const dayAt = t.match(/\bday (\d{1,2})\b/i);
  const meal = /\b(?:breakfast|brunch)\b/i.test(t) ? 'breakfast' : /\blunch\b/i.test(t) ? 'lunch' : /\b(?:dinner|supper)\b/i.test(t) ? 'dinner' : null;
  const words = t.replace(asks, '').replace(/\b(?:for|on|in|at)? ?day \d{1,2}\b/i, '').replace(/^\s*(?:me |us )?(?:an? |some |the )?/i, '').replace(/\s+/g, ' ').trim();
  return { day: dayAt ? Number(dayAt[1]) - 1 : null, meal, words };
}

// Called by the bar (workspace-chat.js helperTakeover): null when the text is not for the restaurant search, true when taken, false to wait
function ipFinderTakeover(text) {
  if (ipFinder) {
    if (ipFinder.busy) return false;
    ipFinderSearch(text);
    return true;
  }
  const wanted = ipFinderWanted(text);
  if (!wanted || !ipItem) return null;
  const doc = itinGet(ipItem.id);
  if (!doc) return null;
  const day = wanted.day !== null ? wanted.day : typeof ipState.day === 'number' ? ipState.day : null;
  if (day === null || !doc.days[day]) {
    if (ipChatBusy) return false;
    const state = ipChatState();
    ipChatPush(ipItem.id, state, { role: 'user', text: String(text).replace(/\s+/g, ' ').trim().slice(0, 600) });
    ipChatPush(ipItem.id, state, { role: 'assistant', text: wanted.day !== null ? `This trip has no day ${wanted.day + 1}. Which day is it for?` : 'Which day is it for? Open a day first, or say for example "find dinner on day 2".' });
    state.open = true;
    ipChatRender();
    return true;
  }
  ipFinderOpen(day, wanted.meal, wanted.words);
  return true;
}

function ipFinderOpen(dayIndex, meal, words) {
  const doc = itinGet(ipItem.id);
  if (!doc || !doc.days[dayIndex]) return;
  ipFinderClose(false);
  const st = { trip: ipItem.id, day: dayIndex, meal: ITIN_MEALS.includes(meal) ? meal : null, q: '', busy: false, error: '', data: null, added: {}, selected: -1, run: 0,
    map: null, layer: null, opener: document.activeElement, placeholder: null, ui: {} };
  ipFinder = st;
  const overlay = ipNode('div', 'ip-finder-overlay');
  const box = ipNode('section', 'ip-finder');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Find a place to eat');
  const head = ipNode('header', 'ip-finder-head');
  const titles = ipNode('div');
  st.ui.sub = ipNode('p');
  titles.append(el('h2', 'Find a place to eat'), st.ui.sub);
  st.ui.tabs = ipNode('div', 'ip-finder-meals');
  st.ui.tabs.setAttribute('role', 'group');
  st.ui.tabs.setAttribute('aria-label', 'Which meal');
  ITIN_MEALS.forEach((m) => {
    const b = ipNode('button', '', m.charAt(0).toUpperCase() + m.slice(1));
    b.type = 'button';
    b.dataset.meal = m;
    b.addEventListener('click', () => { st.meal = st.meal === m ? null : m; ipFinderPaint(); });
    st.ui.tabs.appendChild(b);
  });
  const close = ipNode('button', 'ip-round');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close the restaurant search');
  close.appendChild(ipIcon('close'));
  close.addEventListener('click', () => ipFinderClose());
  head.append(titles, st.ui.tabs, close);
  const body = ipNode('div', 'ip-finder-body');
  st.ui.mapBox = ipNode('div', 'ip-finder-map');
  const side = ipNode('div', 'ip-finder-side');
  st.ui.status = ipNode('p', 'ip-finder-status');
  st.ui.status.setAttribute('aria-live', 'polite');
  st.ui.list = ipNode('ul', 'ip-results ip-finder-list');
  st.ui.foot = ipNode('div', 'ip-finder-foot');
  side.append(st.ui.status, st.ui.list, st.ui.foot);
  body.append(st.ui.mapBox, side);
  box.append(head, body);
  overlay.appendChild(box);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) ipFinderClose(); });
  st.onKey = (event) => { if (event.key === 'Escape') { event.stopPropagation(); ipFinderClose(); } };
  document.addEventListener('keydown', st.onKey, true);
  document.body.appendChild(overlay);
  document.body.classList.add('has-finder');
  st.overlay = overlay;
  const input = ipChatInput();
  if (input) { st.placeholder = input.placeholder; input.placeholder = 'Change the search: rooftop, cheap, vegetarian…'; }
  if (typeof L !== 'undefined') {
    const map = L.map(st.ui.mapBox, { zoomControl: false, minZoom: 3 }).setView([30, 31], 11);
    ipTiles().then((tiles) => { if (ipFinder === st) L.tileLayer(tiles.url, { maxZoom: tiles.max_zoom, attribution: tiles.attribution }).addTo(map); });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    st.map = map;
    st.layer = L.layerGroup().addTo(map);
  } else {
    st.ui.mapBox.appendChild(ipNode('p', 'ip-finder-nomap', 'The map could not be loaded. The list still works.'));
  }
  ipFinderPaint();
  setTimeout(() => { if (ipFinder === st && st.map) { st.map.invalidateSize(); ipFinderDrawPins(true); } }, 30);
  // the day's own places that have no position yet are looked up for the map, as on the page's own map
  itinPlaceAll(st.trip, [dayIndex], { centre: ipCentre, found: () => { if (ipFinder === st) ipFinderDrawPins(false); }, progress: () => {}, stopped: () => {} });
  ipFinderSearch(words || '');
}

function ipFinderClose(restoreFocus = true) {
  const st = ipFinder;
  if (!st) return;
  ipFinder = null;
  document.removeEventListener('keydown', st.onKey, true);
  if (st.map) { try { st.map.remove(); } catch (error) { /* already gone */ } }
  st.overlay.remove();
  document.body.classList.remove('has-finder');
  const input = ipChatInput();
  if (input && st.placeholder !== null) input.placeholder = st.placeholder;
  if (ipItem && ipItem.id === st.trip && ipState.map) ipStartPlacing();
  if (restoreFocus && st.opener && st.opener.isConnected) st.opener.focus();
}

async function ipFinderSearch(text) {
  const st = ipFinder;
  if (!st) return;
  const doc = itinGet(st.trip);
  if (!doc || !doc.days[st.day]) return;
  const run = ++st.run;
  Object.assign(st, { q: String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80), busy: true, error: '', data: null, added: {}, selected: -1 });
  ipFinderPaint();
  const stop = doc.days[st.day].stop;
  try {
    const centre = ipFinderCentre(doc, st.day) || await ipCentre(stop);
    if (!centre) throw new Error('Detour does not know where this city is yet, so it cannot search around it.');
    const data = await itinFind('restaurants', { city: itinTown(stop), lat: centre.lat, lon: centre.lon, q: ipFinderQuery(st.meal, st.q) });
    if (ipFinder !== st || run !== st.run) return;
    st.data = data;
  } catch (error) {
    if (ipFinder !== st || run !== st.run) return;
    st.error = error.message;
  }
  st.busy = false;
  ipFinderPaint();
  ipFinderDrawPins(true);
}

// What the window shows now: the title, the meal that is chosen, the status line, the list and the foot
function ipFinderPaint() {
  const st = ipFinder;
  if (!st) return;
  const doc = itinGet(st.trip);
  const day = doc && doc.days[st.day];
  if (!day) { ipFinderClose(false); return; }
  const date = ipDateText(doc, st.day);
  st.ui.sub.textContent = `Day ${st.day + 1} · ${itinTown(day.stop)}${date ? ` · ${date}` : ''}`;
  [...st.ui.tabs.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.meal === st.meal)));
  const status = st.ui.status;
  status.replaceChildren();
  if (st.busy) status.textContent = `Searching Google Maps${st.q ? ` for “${st.q}”` : ''}…`;
  else if (st.error) { status.textContent = st.error; status.classList.add('is-problem'); }
  else if (st.data && !st.data.results.length) status.textContent = `Google found nothing for that near the day's places. Type other words in the bar below.`;
  else if (st.data) status.textContent = `${st.data.results.length} places${st.q ? ` for “${st.q}”` : ''}. Type in the bar below to change the search.`;
  if (!st.error) status.classList.remove('is-problem');
  st.ui.list.replaceChildren();
  if (st.data) st.data.results.forEach((r, k) => st.ui.list.appendChild(ipFinderRow(doc, st, r, k)));
  st.ui.foot.replaceChildren();
  if (st.data && st.data.results.length) st.ui.foot.appendChild(ipFindMeta(st.data));
  const ask = ipNode('button', 'ip-ghost ip-askai');
  ask.type = 'button';
  ask.append(ipIcon('spark'), document.createTextNode('Ask the AI for ideas instead'));
  ask.addEventListener('click', () => { const meal = st.meal; const dayNo = st.day + 1; ipFinderClose(false); ipAskAi(`${meal ? meal.charAt(0).toUpperCase() + meal.slice(1) : 'Food'} on day ${dayNo}: `); });
  st.ui.foot.appendChild(ask);
}

function ipFinderRow(doc, st, r, k) {
  const li = el('li');
  li.dataset.index = String(k);
  if (st.selected === k) li.classList.add('is-on');
  const letter = ipNode('span', 'ip-letter', IP_LETTERS[k] || '');
  const text = ipNode('div', 'ip-result-text');
  text.appendChild(ipLinkOut(r.name, ipFindLink(r, itinTown(doc.days[st.day].stop))));
  const line = itinFoundLine(r);
  if (line) text.appendChild(ipNode('small', '', line));
  if (r.address) text.appendChild(ipNode('small', '', r.address));
  if (r.snippet) text.appendChild(ipNode('small', 'ip-snippet', r.snippet));
  const side = ipNode('div', 'ip-result-side');
  if (st.added[k]) {
    side.appendChild(ipNode('span', 'ip-added', st.added[k]));
  } else {
    const add = ipNode('button', 'ip-primary is-small', st.meal ? `Add as ${st.meal}` : `Add to day ${st.day + 1}`);
    add.type = 'button';
    add.setAttribute('aria-label', `Add ${r.name} to day ${st.day + 1}${st.meal ? ` as ${st.meal}` : ''}`);
    add.addEventListener('click', (e) => { e.stopPropagation(); ipFinderAdd(r, k); });
    const keep = ipNode('button', 'ip-textbtn', 'Keep on list');
    keep.type = 'button';
    keep.setAttribute('aria-label', `Keep ${r.name} on the food list`);
    keep.addEventListener('click', (e) => { e.stopPropagation(); ipFinderKeep(r, k); });
    side.append(add, keep);
  }
  li.append(letter, text, side);
  li.addEventListener('click', (e) => { if (!e.target.closest('a, button')) ipFinderSelect(k); });
  return li;
}

// Puts the restaurant into the day as an ordinary place of kind food, with the position and link Google gave
function ipFinderAdd(r, k) {
  const st = ipFinder;
  const doc = st && itinGet(st.trip);
  if (!doc || !st.data) return;
  const fields = itinFoodFromResult(r, st.data);
  const next = itinAddItem(doc, st.day, { kind: 'food', ...fields, meal: st.meal || undefined, when: st.meal ? ITIN_MEAL_WHEN[st.meal] : undefined, url: r.maps_url, source: 'manual' });
  if (!next) { st.error = `Day ${st.day + 1} is full. Remove something from it first.`; ipFinderPaint(); return; }
  st.error = '';
  st.added[k] = st.meal ? `Added as ${st.meal}` : `Added to day ${st.day + 1}`;
  ipChange(next, `Added ${r.name}.`, doc);
  ipFinderPaint();
  ipFinderDrawPins(false);
}

function ipFinderKeep(r, k) {
  const st = ipFinder;
  const doc = st && itinGet(st.trip);
  if (!doc || !st.data) return;
  const fields = itinFoodFromResult(r, st.data);
  const next = itinAddFood(doc, doc.days[st.day].stop, fields.name, 'food', fields);
  if (!next) { st.error = `${r.name} is already planned or on the list.`; ipFinderPaint(); return; }
  st.error = '';
  st.added[k] = 'Kept on the list';
  ipChange(next);
  ipFinderPaint();
}

function ipFinderSelect(k) {
  const st = ipFinder;
  if (!st) return;
  st.selected = st.selected === k ? -1 : k;
  [...st.ui.list.children].forEach((li) => li.classList.toggle('is-on', Number(li.dataset.index) === st.selected));
  const row = st.ui.list.children[k];
  if (row && st.selected === k && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  ipFinderDrawPins(false);
}

// The day's own places (numbered, dark) and the places Google found (lettered, orange, the chosen one bigger)
function ipFinderDrawPins(fit) {
  const st = ipFinder;
  if (!st || !st.map) return;
  const doc = itinGet(st.trip);
  if (!doc || !doc.days[st.day]) return;
  st.layer.clearLayers();
  const points = [];
  let number = 0;
  doc.days[st.day].items.forEach((it) => {
    if (ITIN_NO_PIN.includes(it.kind)) return;
    number += 1;
    if (!Number.isFinite(it.lat) || !Number.isFinite(it.lon)) return;
    const marker = L.marker([it.lat, it.lon], { icon: ipPinIcon(number, '#1c2630'), keyboard: false, title: it.name });
    const tip = document.createElement('span');
    tip.textContent = it.name;
    marker.bindTooltip(tip, { direction: 'top', offset: [0, -14] });
    marker.addTo(st.layer);
    points.push([it.lat, it.lon]);
  });
  if (st.data) st.data.results.forEach((r, k) => {
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) return;
    const chosen = st.selected === k;
    const marker = L.marker([r.lat, r.lon], { icon: ipPinIcon(IP_LETTERS[k] || '', '#b4532a', chosen ? 'is-selected' : ''), keyboard: true, title: r.name, zIndexOffset: chosen ? 1000 : 500 });
    const tip = document.createElement('span');
    tip.textContent = r.name;
    marker.bindTooltip(tip, { direction: 'top', offset: [0, -14] });
    marker.on('click', () => ipFinderSelect(k));
    marker.addTo(st.layer);
    points.push([r.lat, r.lon]);
  });
  if (fit && points.length) st.map.fitBounds(L.latLngBounds(points), { padding: [50, 50], maxZoom: 16 });
}

/* ---------- restaurants: the form on the overview ---------- */

function ipFindFood(doc) {
  const box = ipNode('div', 'ip-find');
  box.appendChild(el('h3', 'Find a place to eat'));
  const form = ipNode('form', 'ip-form ip-findform');
  const pick = el('select');
  pick.setAttribute('aria-label', 'Which day');
  doc.days.forEach((d, i) => {
    const date = ipDateText(doc, i);
    const o = el('option', `Day ${i + 1} · ${itinTown(d.stop)}${date ? ` · ${date}` : ''}`);
    o.value = String(i);
    pick.appendChild(o);
  });
  if (ipState.findDay !== undefined && doc.days[ipState.findDay]) pick.value = String(ipState.findDay);
  const q = el('input');
  q.type = 'text';
  q.maxLength = 80;
  q.placeholder = 'What are you after? Rooftop dinner, cheap falafel…';
  q.setAttribute('aria-label', 'What kind of place');
  const go = ipNode('button', 'ip-primary is-small', 'Find restaurants');
  go.type = 'submit';
  form.append(pick, q, go);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    ipState.findDay = Number(pick.value);
    ipFinderOpen(Number(pick.value), null, q.value.trim());
  });
  box.append(form, ipNode('p', 'ip-sub', 'Opens a window with the places on a map next to your day. Real places from Google Maps with their own ratings: Detour never makes a restaurant up. You can also type "find dinner on day 2" in the bar at the bottom.'));
  return box;
}

/* ---------- hotels ---------- */

// One room's worth of people: Google prices a room for the adults in it, and a group books several
const ipFindAdults = () => Math.max(1, Math.min(2, (ipItem && ipItem.people) || 1));

function ipFindHotels(doc, stop) {
  const find = ipFindState();
  const st = find.hotels[stop.name] || (find.hotels[stop.name] = { open: false, q: '', busy: false, error: '', data: null });
  const box = ipNode('div', 'ip-find ip-findhotels');
  if (!st.open) {
    const open = ipNode('button', 'ip-textbtn', 'Find hotels with prices');
    open.type = 'button';
    open.addEventListener('click', () => { st.open = true; ipRenderMain(); });
    box.appendChild(open);
    return box;
  }
  const close = ipNode('button', 'ip-textbtn', 'Close');
  close.type = 'button';
  close.addEventListener('click', () => { st.open = false; ipRenderMain(); });
  if (!stop.checkin) {
    box.append(ipNode('p', 'ip-sub', 'Hotel prices need dates. Give the trip a start date first, then search here.'), close);
    return box;
  }
  const short = (iso) => parseIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const adults = ipFindAdults();
  const form = ipNode('form', 'ip-form ip-findform');
  const q = el('input');
  q.type = 'text';
  q.maxLength = 80;
  q.value = st.q;
  q.placeholder = 'Anything in particular? Near the old town, with a pool…';
  q.setAttribute('aria-label', `What kind of hotel in ${itinTown(stop.name)}`);
  const go = ipNode('button', 'ip-primary is-small', st.busy ? 'Searching…' : 'Search hotels');
  go.type = 'submit';
  go.disabled = st.busy;
  form.append(q, go, close);
  form.addEventListener('submit', (e) => { e.preventDefault(); ipFindHotelsRun(stop, q.value.trim()); });
  box.append(form, ipNode('p', 'ip-sub', `Real hotels from Google Hotels for ${short(stop.checkin)} – ${short(stop.checkout)}, priced for ${adults} ${adults === 1 ? 'adult' : 'adults'} in one room.`));
  const out = ipNode('div', 'ip-found');
  out.setAttribute('aria-live', 'polite');
  if (st.busy) out.appendChild(ipNode('p', 'ip-sub', 'Searching Google Hotels…'));
  if (st.error) out.appendChild(ipNode('p', 'ip-problem', st.error));
  if (st.data && !st.data.results.length) out.appendChild(ipNode('p', 'ip-nothing', `Google found no hotels for those dates near ${itinTown(stop.name)}. Try other words.`));
  if (st.data && st.data.results.length) {
    out.appendChild(ipFindMeta(st.data));
    const list = ipNode('ul', 'ip-results');
    st.data.results.forEach((r) => list.appendChild(ipFindHotelRow(stop, st, r)));
    out.appendChild(list);
    const foot = ipNode('p', 'ip-sub', 'Prices are Google\'s estimates for these dates. Check the price on the booking site before you pay.');
    if (st.data.google_url) foot.append(document.createTextNode(' '), ipLinkOut('See them on Google Hotels', st.data.google_url));
    out.appendChild(foot);
  }
  box.appendChild(out);
  return box;
}

async function ipFindHotelsRun(stop, query) {
  const st = ipFindState().hotels[stop.name];
  const trip = ipItem.id;
  Object.assign(st, { q: query, busy: true, error: '', data: null });
  ipRenderMain();
  try {
    const centre = await ipCentre(stop.name);
    if (!centre) throw new Error('Detour does not know where this city is yet, so it cannot search around it.');
    st.data = await itinFind('hotels', {
      city: itinTown(stop.name), lat: centre.lat, lon: centre.lon, checkin: stop.checkin, checkout: stop.checkout,
      adults: String(ipFindAdults()), q: query, currency: currency.code,
    });
  } catch (error) {
    st.error = error.message;
  }
  st.busy = false;
  if (ipFindHere(trip)) ipRenderMain();
}

function ipFindHotelRow(stop, st, r) {
  const li = el('li');
  const text = ipNode('div', 'ip-result-text');
  text.appendChild(ipLinkOut(r.name, ipFindLink(r, itinTown(stop.name))));
  const bits = [r.stars ? `${r.stars}-star` : '', r.rating ? `★ ${r.rating}${r.reviews ? ` (${r.reviews.toLocaleString('en')})` : ''}` : '', r.type || ''].filter(Boolean);
  if (bits.length) text.appendChild(ipNode('small', '', bits.join(' · ')));
  const side = ipNode('div', 'ip-result-side');
  const price = ipNode('div', 'ip-price');
  if (r.per_night) {
    price.append(ipNode('strong', '', itinMoney(r.per_night, r.currency)), ipNode('small', '', 'a night'));
    if (r.total) price.appendChild(ipNode('small', '', `${itinMoney(r.total, r.currency)} for ${stop.nights} ${stop.nights === 1 ? 'night' : 'nights'}`));
  } else {
    price.appendChild(ipNode('small', '', 'No price for these dates'));
  }
  const choose = ipNode('button', 'ip-primary is-small', 'Choose');
  choose.type = 'button';
  choose.setAttribute('aria-label', `Choose ${r.name} for ${itinTown(stop.name)}`);
  choose.addEventListener('click', () => {
    const doc = itinGet(ipItem.id);
    if (!doc) return;
    ipState.hotelEdit = null;
    st.open = false;
    ipChange(itinSetHotel(doc, stop.name, itinHotelFromResult(r, st.data)));
  });
  side.append(price, choose);
  li.append(text, side);
  return li;
}
