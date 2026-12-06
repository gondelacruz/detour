/* Detour: the itinerary page (#itinerary/<trip id>).

   Its own page, one trip: on the left a card with the city's photo that turns into a map of the trip's places; on the right
   the days, one under the other, with where they sleep, then hotels, tips, food and flights. A day opens into a timeline
   that can be changed. The documents are kept by itinerary-store.js; this file builds the page and the left card,
   workspace-days.js the days and workspace-trip.js hotels, flights and the rest.

   Nothing here asks a model by itself: writing an itinerary happens when the person presses the button. */

const IP_KIND = {
  sight: 'Sight', museum: 'Museum', walk: 'Walk', view: 'Viewpoint', market: 'Market', food: 'Food', trip: 'Day trip',
  travel: 'Travel', free: 'Free time', stay: 'Stay', flight: 'Flight', note: 'Note', relax: 'Rest',
};
// One quiet colour for each day on the overview map
const IP_DAY_COLOURS = ['#d8695d', '#dca03f', '#5aa079', '#4a91b5', '#7e6fc4', '#c4689a', '#6d8896', '#a98253'];

// What the page is showing. `day` is 'overview' or a day's index; `stop` is the place whose photo is shown.
const ipState = { trip: null, day: 'overview', edit: false, adding: null, map: false, stop: 0, undo: null, busy: null, error: '', confirm: false, hotelEdit: null, transportForm: false, transportError: '', transportMode: 'plane', placing: '', editing: null, myMaps: false, find: null, shown: '', addMeal: null };
let ipItem = null;
const ipUi = {};
const ipMapState = { map: null, layer: null, route: null, pins: new Map(), centres: new Map() };

function ipNode(tag, className, text) {
  const node = el(tag, text);
  if (className) node.className = className;
  return node;
}

// An inline icon: the shapes are fixed here, nothing from outside goes into the markup
const IP_ICONS = {
  plane: '<path d="M2.5 13.5 21 4.5l-3.5 15-5-4-3 3.5v-5L2.5 13.5Z"/><path d="m11.5 14 6-6.5"/>',
  train: '<rect x="6" y="3.5" width="12" height="13" rx="3"/><path d="M6 11h12M9 20.5l1.5-4M15 20.5l-1.5-4"/><circle cx="9.2" cy="14" r=".7"/><circle cx="14.8" cy="14" r=".7"/>',
  boat: '<path d="M3 16h18l-2.5 4h-13L3 16Z"/><path d="M12 3v13M12 4.5 18 14h-6M10.5 7 6 14h4.5"/>',
  bus: '<rect x="5" y="4" width="14" height="13" rx="3"/><path d="M5 11h14M7.5 20v-3M16.5 20v-3"/><circle cx="8.8" cy="14" r=".7"/><circle cx="15.2" cy="14" r=".7"/>',
  car: '<path d="M4 16v-3l2-5h12l2 5v3H4Z"/><path d="M4 13h16M6 16v2.5M18 16v2.5"/><circle cx="8" cy="14.5" r=".7"/><circle cx="16" cy="14.5" r=".7"/>',
  other: '<path d="M4 12h13M12 6l6 6-6 6"/>',
  bed: '<path d="M3 18V7M3 14h18v4M21 14v-2.5A2.5 2.5 0 0 0 18.5 9H11v5"/><circle cx="7" cy="11" r="1.6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
  out: '<path d="M7 17 17 7M9 7h8v8"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>',
  photo: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><circle cx="9" cy="10.5" r="1.6"/><path d="m4 17 5-4.5 3.5 3 3-2.5 4.5 4"/>',
  map: '<path d="m3.5 6.5 5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2v-13Z"/><path d="M9 4.5v13M15 6.5v13"/>',
  edit: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z"/>',
  spark: '<path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>',
  grip: '<circle cx="9" cy="6" r="1.3"/><circle cx="15" cy="6" r="1.3"/><circle cx="9" cy="12" r="1.3"/><circle cx="15" cy="12" r="1.3"/><circle cx="9" cy="18" r="1.3"/><circle cx="15" cy="18" r="1.3"/>',
  fork: '<path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M17 21V3c-2.2 1.5-3 4-3 7v3h3"/>',
};

function ipIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ip-icon');
  svg.innerHTML = IP_ICONS[name] || '';
  return svg;
}

function ipLinkOut(text, href, title) {
  const a = ipNode('a', 'ip-out');
  a.append(document.createTextNode(text), ipIcon('out'));
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  if (title) a.title = title;
  return a;
}

/* ---------- opening the page ---------- */

function ipAddress(id) {
  return `#itinerary/${encodeURIComponent(id)}`;
}

// Called by app.js when the address is #itinerary/<id>
function showItinerary(sub) {
  seedExamples();
  const host = $('itinerary-page');
  ipLeave();
  let id = '';
  try { id = decodeURIComponent(sub || ''); } catch (error) { id = ''; }
  const item = allTrips().find((t) => t.id === id);
  host.replaceChildren();
  if (!item) {
    const gone = ipNode('div', 'ip-gone');
    const back = ipNode('a', 'ip-backlink', 'Back to your itineraries');
    back.href = '#review/itineraries';
    gone.append(el('h2', 'This trip is not in your plans any more'), el('p', 'It may have been removed, or it was made on another device that has not synced yet.'), back);
    host.appendChild(gone);
    return;
  }
  if (ipState.trip !== item.id) {
    Object.assign(ipState, { trip: item.id, day: 'overview', edit: false, adding: null, map: false, stop: 0, undo: null, error: '', confirm: false, hotelEdit: null, transportForm: false, transportError: '', transportMode: 'plane', editing: null, myMaps: false, find: null, addMeal: null });
  }
  ipItem = item;
  ipBuild(host);
  ipChatEnter();
  if (typeof collabWatch === 'function') collabWatch(item.id);          // someone else's change shows up while the page is open
  if (typeof walletEnter === 'function') walletEnter(item.id);
}

/* A change made by someone else arrived (collab.js), or this trip became shared or stopped being. Draw it, unless the person is
   typing in a form: that would wipe what they typed, so the redraw waits until they have finished. */
function ipSynced(id) {
  if (!ipItem || ipItem.id !== id || document.body.dataset.screen !== 'itinerary' || !ipUi.main || !ipUi.main.isConnected) return;
  const active = document.activeElement;
  const typing = active && ipUi.main.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
  if (typing || ipState.adding || ipState.editing || ipState.hotelEdit || ipState.addMeal || ipState.transportForm) {
    collab.late = true;
    return;
  }
  collab.late = false;
  ipRenderMain();
  ipPaintMedia();
  if (ipState.map) ipDrawPins(false);
}

document.addEventListener('detour:itinerary-synced', (event) => ipSynced(event.detail.id));
document.addEventListener('focusout', () => {
  if (collab.late) setTimeout(() => { if (collab.late && ipItem) ipSynced(ipItem.id); }, 600);
});

// Leaving the page: stop looking places up and let go of the map
function ipLeave() {
  if (typeof collabUnwatch === 'function') collabUnwatch();
  itinStopPlacing();
  if (typeof ipPeekHide === 'function') ipPeekHide();
  if (typeof ipChatLeave === 'function') ipChatLeave();
  if (typeof ipFinderClose === 'function') ipFinderClose(false);
  if (ipMapState.map) {
    try { ipMapState.map.remove(); } catch (error) { /* already gone */ }
  }
  Object.assign(ipMapState, { map: null, layer: null, route: null });
  ipMapState.pins.clear();
}

function ipBuild(host) {
  const page = ipNode('div', 'ip');
  page.append(ipMedia(), ipNode('div', 'ip-main'));
  host.appendChild(page);
  ipUi.main = page.querySelector('.ip-main');
  ipPaintMedia();
  ipRenderMain();
  if (ipState.map) ipShowMap(true);
}

/* ---------- the card on the left: the city, or its map ---------- */

function ipMedia() {
  const card = ipNode('aside', 'ip-media');
  ipUi.media = card;
  ipUi.photo = ipNode('div', 'ip-photo');
  ipUi.mapBox = ipNode('div', 'ip-map');
  ipUi.mapBox.hidden = true;
  const veil = ipNode('div', 'ip-veil');
  const back = ipNode('a', 'ip-back');
  back.href = '#review/itineraries';
  back.append(ipIcon('back'), document.createTextNode('Itineraries'));

  const toggle = ipNode('div', 'ip-toggle');
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', 'Show');
  [['photo', 'Photo'], ['map', 'Map']].forEach(([key, label]) => {
    const b = ipNode('button');
    b.type = 'button';
    b.dataset.show = key;
    b.append(ipIcon(key), document.createTextNode(label));
    b.addEventListener('click', () => ipShowMap(key === 'map'));
    toggle.appendChild(b);
  });
  ipUi.toggle = toggle;

  const cap = ipNode('div', 'ip-cap');
  ipUi.cap = cap;
  ipUi.tools = ipNode('div', 'ip-maptools');
  ipUi.tools.hidden = true;
  ipUi.status = ipNode('span', 'ip-status');
  ipUi.route = ipNode('span', 'ip-route');
  ipUi.tools.append(ipUi.status, ipUi.route);
  card.append(ipUi.photo, ipUi.mapBox, veil, back, toggle, cap, ipUi.tools);
  if (typeof ipPeekBuild === 'function') card.appendChild(ipPeekBuild());           // pictures of the place pointed at (workspace-peek.js)
  return card;
}

function ipFacts(doc) {
  const bits = [datesText(ipItem), `${ipItem.people} ${ipItem.people === 1 ? 'traveller' : 'travellers'}`];
  if (doc) bits.splice(1, 0, `${doc.days.length} days`);
  return bits.join(' · ');
}

// The photo of a place: the page's own thumbnail first, then a larger one swapped in when it has loaded (`show` gets each address)
function ipLoadStopPhoto(stop, show) {
  loadPhoto(stop.wiki).then((url) => {
    if (!url) return;
    show(url);
    const large = url.replace(/\/\d+px-/, '/960px-');
    if (large !== url) {
      const img = new Image();
      img.onload = () => show(large);
      img.src = large;
    }
  });
}

/* A trip with several places shows a stack of pictures, one for each place: the chosen one in front, the others fanned out behind it
   (press one to bring it forward). Built once for a trip; choosing a place only moves the cards. */
function ipPaintStack(stops) {
  const box = ipUi.photo;
  const key = `${ipItem.id}|${stops.map((s) => s.name).join('|')}`;
  box.classList.add('is-stack');
  box.style.backgroundImage = '';
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    box.replaceChildren();
    stops.forEach((s, i) => {
      const card = ipNode('button', 'ip-pcard');
      card.type = 'button';
      card.dataset.i = String(i);
      card.setAttribute('aria-label', `Show ${itinTown(s.name)}`);
      card.style.backgroundImage = `linear-gradient(135deg, ${tripTone(ipItem)[0]}, ${tripTone(ipItem)[1]})`;
      card.appendChild(ipNode('span', 'ip-ptag', itinTown(s.name)));
      card.addEventListener('click', () => { if (ipState.stop === i) return; ipState.stop = i; ipPaintMedia(); if (ipState.map) ipFitMap(); });
      box.appendChild(card);
      ipLoadStopPhoto(s, (url) => { if (box.dataset.key === key) card.style.backgroundImage = `url("${url}")`; });
    });
  }
  const front = Math.min(ipState.stop || 0, stops.length - 1);
  const fan = [[0, 0, 0], [5, 24, -8], [-6, -26, -4], [3, 14, 12], [-3, -12, 16]];       // rotation (deg), x and y offset (px) of each place behind the front one
  [...box.children].forEach((card, i) => {
    const place = (i - front + stops.length) % stops.length;
    const [turn, dx, dy] = fan[Math.min(place, fan.length - 1)];
    card.style.zIndex = String(stops.length - place);
    card.style.transform = `translate(${dx}px, ${dy}px) rotate(${turn}deg)`;
    card.classList.toggle('is-front', place === 0);
    card.tabIndex = place === 0 ? -1 : 0;
  });
}

// Photo, title and the place chips; also what the toggle says
function ipPaintMedia() {
  const doc = itinGet(ipItem.id);
  const stops = ipItem.trip.stops;
  const stop = stops[Math.min(ipState.stop, stops.length - 1)] || stops[0];
  const [a, b] = tripTone(ipItem);
  if (stops.length > 1) {
    ipPaintStack(stops);
  } else {
    ipUi.photo.classList.remove('is-stack');
    ipUi.photo.replaceChildren();
    delete ipUi.photo.dataset.key;
    ipUi.photo.style.backgroundImage = `linear-gradient(135deg, ${a}, ${b})`;
    const wanted = stop.name;
    ipLoadStopPhoto(stop, (url) => { if (ipState.stop !== undefined && (ipItem.trip.stops[ipState.stop] || stops[0]).name === wanted) ipUi.photo.style.backgroundImage = `url("${url}")`; });
  }

  ipUi.cap.replaceChildren();
  ipUi.cap.append(ipNode('small', '', ipState.day === 'overview' ? `Itinerary · ${TRIP_STAGE_NAME[ipItem.stage] || 'Idea'}` : 'Itinerary'), ipNode('h2', 'ip-title', ipItem.title), ipNode('p', 'ip-facts', ipFacts(doc)));
  if (stops.length > 1) {
    const chips = ipNode('div', 'ip-cities');
    stops.forEach((s, i) => {
      const chip = ipNode('button', '', itinTown(s.name));
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(i === ipState.stop));
      chip.addEventListener('click', () => { ipState.stop = i; ipPaintMedia(); if (ipState.map) ipFitMap(); });
      chips.appendChild(chip);
    });
    ipUi.cap.appendChild(chips);
  }
  ipUi.toggle.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.show === 'map') === ipState.map)));
  ipUi.media.classList.toggle('is-map', ipState.map);
  ipUi.toggle.hidden = !doc;
}

/* ---------- the map ---------- */

function ipShowMap(on) {
  ipState.map = on;
  if (on && !ipEnsureMap()) {
    ipState.map = false;
    ipUi.status.textContent = 'The map could not be loaded. Check your connection and try again.';
    ipUi.tools.hidden = false;
    ipPaintMedia();
    return;
  }
  ipUi.mapBox.hidden = !on;
  ipUi.tools.hidden = !on;
  ipPaintMedia();
  if (!on) { itinStopPlacing(); return; }
  setTimeout(() => { if (ipMapState.map) { ipMapState.map.invalidateSize(); ipDrawPins(true); } }, 30);
  ipStartPlacing();
}

// The map tiles to draw. The server says which provider it is set up with (DETOUR_TILE_URL, see server/app.py); without one, or
// when the server does not answer, it is OpenStreetMap's own tile server, which is meant for light use.
const IP_OSM_TILES = { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '© OpenStreetMap contributors', max_zoom: 19 };
let ipTileAsk = null;

function ipTiles() {
  if (!ipTileAsk) {
    ipTileAsk = fetch('/api/map/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => (body && body.tiles && typeof body.tiles.url === 'string' ? { ...IP_OSM_TILES, ...body.tiles } : IP_OSM_TILES))
      .catch(() => IP_OSM_TILES);
  }
  return ipTileAsk;
}

function ipEnsureMap() {
  if (typeof L === 'undefined') return false;
  if (ipMapState.map) return true;
  const map = L.map(ipUi.mapBox, { zoomControl: false, minZoom: 3 }).setView([30, 31], 11);
  ipTiles().then((tiles) => { if (ipMapState.map === map) L.tileLayer(tiles.url, { maxZoom: tiles.max_zoom, attribution: tiles.attribution }).addTo(map); });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  ipMapState.map = map;
  ipMapState.layer = L.layerGroup().addTo(map);
  ipMapState.route = L.layerGroup().addTo(map);
  return true;
}

// The places on the map now: the open day's, or every day's on the overview. [{ item, day, number }]
function ipPinScope(doc) {
  const days = ipState.day === 'overview' ? doc.days.map((d, i) => i) : [ipState.day];
  const list = [];
  days.forEach((d) => {
    let number = 0;
    doc.days[d].items.forEach((it) => {
      if (ITIN_NO_PIN.includes(it.kind)) return;
      number += 1;
      list.push({ item: it, day: d, number });
    });
  });
  return list;
}

function ipPinIcon(label, colour, extra = '') {
  const span = document.createElement('span');
  span.textContent = String(label);
  span.style.setProperty('--c', colour);
  const wrap = document.createElement('div');
  wrap.appendChild(span);
  return L.divIcon({ className: extra ? `ip-pin ${extra}` : 'ip-pin', html: wrap.innerHTML, iconSize: [30, 30], iconAnchor: [15, 15] });
}

function ipDrawPins(fit) {
  if (!ipMapState.map) return;
  const doc = itinGet(ipItem.id);
  ipMapState.layer.clearLayers();
  ipMapState.route.clearLayers();
  ipMapState.pins.clear();
  if (!doc) return;
  const overview = ipState.day === 'overview';
  const points = [];
  ipPinScope(doc).forEach(({ item, day, number }) => {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) return;
    const colour = overview ? IP_DAY_COLOURS[day % IP_DAY_COLOURS.length] : '#1c2630';
    const marker = L.marker([item.lat, item.lon], { icon: ipPinIcon(overview ? day + 1 : number, colour), keyboard: true, title: item.name });
    const tip = document.createElement('span');
    tip.textContent = overview ? `Day ${day + 1} · ${item.name}` : item.name;
    marker.bindTooltip(tip, { direction: 'top', offset: [0, -14] });
    marker.on('click', () => (overview ? ipGo(day) : ipFlash(item.id)));
    marker.addTo(ipMapState.layer);
    ipMapState.pins.set(item.id, { marker, day });
    points.push([item.lat, item.lon]);
  });
  if (!overview && points.length > 1) L.polyline(points, { color: '#1c2630', weight: 3, opacity: 0.5, dashArray: '6 9' }).addTo(ipMapState.route);
  if (fit) ipFitMap(points);
}

// Zoom to the pins on show, or to the place whose photo is shown when there are none yet
function ipFitMap(points) {
  if (!ipMapState.map) return;
  const shown = points || [...ipMapState.pins.values()].map((p) => p.marker.getLatLng());
  const list = shown.map((p) => (Array.isArray(p) ? p : [p.lat, p.lng]));
  if (list.length) {
    ipMapState.map.fitBounds(L.latLngBounds(list), { padding: [60, 60], maxZoom: 15 });
    return;
  }
  const stop = ipItem.trip.stops[Math.min(ipState.stop, ipItem.trip.stops.length - 1)];
  if (stop && Number.isFinite(stop.lat) && Number.isFinite(stop.lon)) ipMapState.map.setView([stop.lat, stop.lon], 12);
}

async function ipCentre(name) {
  if (ipMapState.centres.has(name)) return ipMapState.centres.get(name);
  const doc = itinGet(ipItem.id);
  const own = doc && doc.stops.find((s) => s.name === name && Number.isFinite(s.lat) && Number.isFinite(s.lon));
  const trip = ipItem.trip.stops.find((s) => s.name === name && Number.isFinite(s.lat) && Number.isFinite(s.lon));
  const found = own || trip;
  const centre = found ? { lat: found.lat, lon: found.lon } : null;
  ipMapState.centres.set(name, centre);
  return centre;
}

// Looks up the places that have no position yet, the open day first, and puts each on the map as it is found
function ipStartPlacing() {
  const doc = itinGet(ipItem.id);
  if (!doc || !ipState.map) return;
  const all = doc.days.map((d, i) => i);
  const order = ipState.day === 'overview' ? all : [ipState.day, ...all.filter((i) => i !== ipState.day)];
  const wanted = ipPinScope(doc).length;
  const refreshStatus = (text) => { ipUi.status.textContent = text; };
  const settle = () => {
    const now = itinGet(ipItem.id);
    const scope = now ? ipPinScope(now) : [];
    const placed = scope.filter((p) => Number.isFinite(p.item.lat)).length;
    refreshStatus(scope.length ? `${placed} of ${scope.length} places on the map` : 'No places to show yet');
  };
  settle();
  const route = ipState.day === 'overview' ? null : itinDayRouteLink(doc, ipState.day);
  ipUi.route.replaceChildren();
  if (route) ipUi.route.appendChild(ipLinkOut('Open this day in Google Maps', route));
  if (!wanted) return;
  itinPlaceAll(ipItem.id, order, {
    centre: ipCentre,
    found: (item, point) => {
      if (!ipMapState.map) return;
      ipDrawPins(false);
      if (ipMapState.pins.size === 1) ipFitMap();
    },
    progress: (done, total) => { if (total && done < total) refreshStatus(`Finding places on the map… ${done} of ${total}`); },
    stopped: (why) => {
      settle();
      if (why === 'offline') refreshStatus(`${ipUi.status.textContent}. The map service could not be reached for the rest.`);
      else {
        const now = itinGet(ipItem.id);
        const missed = now ? ipPinScope(now).filter((p) => itinWantsPin(p.item)).length : 0;
        if (missed) refreshStatus(`${ipUi.status.textContent}. ${missed === 1 ? 'One place' : `${missed} places`} could not be found.`);
      }
    },
  });
}
