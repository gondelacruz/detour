// Renders the real page in jsdom and drives the itinerary page (#itinerary/<trip id>) and the list of trips. Needs: npm i jsdom (anywhere), then
//   python -m tools.itinerary_sample > /tmp/itin.json
//   JSDOM=/path/to/node_modules/jsdom node tools/check_workspace.js /tmp/itin.json
// The network is faked: /api/itinerary/document answers with the server's own documents, the map service answers from the box it is
// asked about, and Leaflet (a CDN script) is a small stand-in that records what is put on the map.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const fs = require('fs');
const repo = process.env.REPO || process.cwd();
const sample = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/itin.json', 'utf8'));
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => { const text = String(e.message || e); if (!text.includes('L is not defined') && !text.includes('Could not load')) errors.push(text.slice(0, 200)); });

const asked = [];          // POST /api/itinerary/document bodies
const popupAsked = [];     // POST /api/itinerary bodies (the pop-up idea)
const fetched = [];        // other API urls
const looked = [];         // look-ups of a place's position at the server: { q, lat, lon, wide }
const tileCalls = [];      // the map tile layers the page asked for
let tileConfig = { tiles: { url: 'https://tiles.example/{z}/{x}/{y}.png?key=k', attribution: '© Example © OpenStreetMap contributors', max_zoom: 18 } };
const downloads = [];      // files the page handed to the browser: { text, name, type }
const findAsked = [];      // GET /api/find/restaurants and /api/find/hotels: { kind, params }
let findAnswer = null;     // null for the usual answers, 'down' for no network, or (kind) => { status, body }
const FOOD_ANSWER = {
  results: [
    { name: 'Abou El Sid', category: 'Egyptian restaurant', address: '157 26th of July Corridor, Zamalek', rating: 4.6, reviews: 3210, price: '$$', snippet: 'Cosy Egyptian classics.', lat: 52.5, lon: 13.4, maps_url: 'https://www.google.com/maps/search/?api=1&query=Abou%20El%20Sid' },
    { name: 'Zooba', category: 'Street food', address: 'Zamalek', rating: 4.4, reviews: 880, price: '', snippet: '', lat: null, lon: null, maps_url: 'https://evil.example/not-maps' },
    { name: 'Koshary Abou Tarek', category: '', address: '40 Champollion St', rating: null, reviews: null, price: '€', snippet: '', lat: null, lon: null, maps_url: 'https://www.google.com/maps/search/?api=1&query=Koshary' },
  ],
  fetched_at: '2026-11-27T12:00:00+00:00', source: 'Google, through SerpApi', cached: false, city: 'Berlin', query: '', searches_left: 57,
};
const HOTEL_ANSWER = {
  results: [
    { name: 'Nile View Inn', type: 'hotel', stars: 4, rating: 4.4, reviews: 1500, per_night: 85, total: 255, currency: 'EUR', lat: 52.5, lon: 13.4, maps_url: 'https://www.google.com/maps/search/?api=1&query=Nile%20View%20Inn' },
    { name: 'Downtown flat', type: 'vacation rental', stars: null, rating: null, reviews: null, per_night: null, total: null, currency: 'EUR', lat: null, lon: null, maps_url: 'https://www.google.com/maps/search/?api=1&query=Downtown%20flat' },
  ],
  google_url: 'https://www.google.com/travel/search?q=hotels', fetched_at: '2026-11-27T12:00:00+00:00', source: 'Google, through SerpApi', cached: true,
  city: 'Berlin', query: '', check_in: '2027-03-30', check_out: '2027-04-02', adults: 2, currency: 'EUR', searches_left: 12,
};
let answer = (body) => ({ status: 200, body: { ...sample.doc_two, id: body.trip_id }, delay: 0 });
const chatBodies = [];     // POST /api/itinerary/chat bodies
const helperBodies = [];   // POST /api/assistant bodies (the general helper)
let chatAnswer = () => ({ status: 200, body: { say: 'Hello.', suggestions: [], proposal: null }, delay: 0 });
let mapService = 'ok';     // 'ok', or 'down'
const maps = [];           // every map the page made
const groups = [];         // every layer group: [0] the pins, [1] the day's route

function geocode(params) {
  const q = params.get('q');
  if (mapService === 'down') return Promise.reject(new TypeError('network down'));
  looked.push({ q, lat: params.get('lat'), lon: params.get('lon'), wide: params.get('wide') });
  const reply = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  // the server says "not found" for a name nobody knows, and for one that lies far from the city (it checks the distance)
  if (/Nowhere|Faraway/.test(q)) return reply({ found: false, cached: false });
  let h = 0;
  for (const ch of q.split(',')[0]) h = (h * 31 + ch.codePointAt(0)) % 1000;
  const lat = Number(params.get('lat')) + ((h % 21) - 10) * 0.002;
  const lon = Number(params.get('lon')) + (((h >> 2) % 21) - 10) * 0.002;
  return reply({ found: true, lat, lon, cached: false });
}

function leaflet() {
  const group = () => { const g = { items: [], addTo() { return g; }, clearLayers() { g.items.length = 0; } }; groups.push(g); return g; };
  return {
    map: () => {
      const m = { fits: [], views: [], removed: false, setView(...a) { m.views.push(a); return m; }, fitBounds(b) { m.fits.push(b); }, invalidateSize() {}, remove() { m.removed = true; } };
      maps.push(m);
      return m;
    },
    tileLayer: (url, o) => { tileCalls.push({ url, o }); return { addTo() { return this; } }; },
    control: { zoom: () => ({ addTo() { return this; } }) },
    layerGroup: group,
    marker: (ll, o) => {
      const mk = { ll, o, tip: '', on(ev, fn) { mk.fire = fn; return mk; }, bindTooltip(t) { mk.tip = t.textContent; return mk; }, addTo(g) { g.items.push(mk); return mk; }, getLatLng() { return { lat: ll[0], lng: ll[1] }; }, getElement() { return null; } };
      return mk;
    },
    divIcon: (o) => o,
    polyline: (pts) => ({ pts, addTo(g) { g.items.push(this); return this; } }),
    latLngBounds: (pts) => pts,
  };
}

JSDOM.fromFile(path.join(repo, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(window) {
    window.L = leaflet();
    window.fetch = (url, options = {}) => {
      const u = new URL(String(url), 'http://x');
      if (u.pathname === '/api/geocode') return geocode(u.searchParams);
      if (u.pathname.startsWith('/api/find/')) {
        const kind = u.pathname.split('/').pop();
        findAsked.push({ kind, params: Object.fromEntries(u.searchParams) });
        if (findAnswer === 'down') return Promise.reject(new TypeError('offline'));
        const a = findAnswer ? findAnswer(kind) : { status: 200, body: kind === 'hotels' ? HOTEL_ANSWER : FOOD_ANSWER };
        return Promise.resolve({ ok: a.status < 400, status: a.status, json: () => Promise.resolve(a.body) });
      }
      if (u.pathname === '/api/map/config') return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(tileConfig) });
      if (u.pathname === '/api/itinerary') {
        popupAsked.push(JSON.parse(options.body));
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(sample.two) });
      }
      if (u.pathname === '/api/itinerary/document') {
        const body = JSON.parse(options.body);
        asked.push(body);
        const a = answer(body);
        return new Promise((resolve) => setTimeout(() => resolve({ ok: a.status < 400, status: a.status, json: () => Promise.resolve(a.body || {}) }), a.delay || 0));
      }
      if (u.pathname === '/api/itinerary/chat') {
        const body = JSON.parse(options.body);
        chatBodies.push(body);
        const a = chatAnswer(body);
        if (a.reject) return Promise.reject(new TypeError('network down'));
        return new Promise((resolve) => setTimeout(() => resolve({ ok: a.status < 400, status: a.status, json: () => Promise.resolve(a.body || {}) }), a.delay || 0));
      }
      if (u.pathname === '/api/assistant') {
        helperBodies.push(JSON.parse(options.body));
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ answer: '', say: 'A general answer.', action: null }) });
      }
      if (u.pathname.startsWith('/api/')) {
        fetched.push(u.pathname + u.search);
        if (u.pathname === '/api/book/stay') return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ url: 'https://example.test/stay', assumed_date: false }) });
      }
      return Promise.reject(new Error('no network in this test'));
    };
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
    window.scrollTo = () => {};
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.open = () => null;
    // a file: page has no storage in jsdom: give it a small one
    const memory = new Map();
    const fake = {
      getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => { memory.set(k, String(v)); }, removeItem: (k) => { memory.delete(k); },
      clear: () => memory.clear(), key: (n) => [...memory.keys()][n] || null, get length() { return memory.size; },
    };
    Object.defineProperty(window, 'localStorage', { value: fake, configurable: true });
  },
}).then((dom) => new Promise((resolve) => dom.window.addEventListener('load', () => setTimeout(() => resolve(dom), 500)))).then(async (dom) => {
  const w = dom.window;
  const d = w.document;
  const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
  const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
  const text = (node) => (node ? node.textContent.replace(/\s+/g, ' ').trim() : '');
  const $$ = (sel, root = d) => [...root.querySelectorAll(sel)];
  const click = (node) => node.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const button = (label, root = d) => $$('button', root).find((b) => text(b) === label);
  const submit = (form) => form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  const type = (input, value) => { input.value = value; input.dispatchEvent(new w.Event('input', { bubbles: true })); };
  const open = async (id) => { w.eval(`go('itinerary/${encodeURIComponent(id)}')`); await tick(); };
  const page = () => d.querySelector('.itinerary-view');
  const rows = () => $$('.ip-dayrow');
  const items = () => $$('.ip-it:not(.ip-night)');
  const names = () => items().map((li) => text(li.querySelector('h3')));
  const doc = () => w.eval(`itinGet(${JSON.stringify(TRIP)})`);
  const TRIP = 'sample-Tbilisi-25';
  w.eval('ITIN_PAUSE = 4');
  ok(errors.length === 0, `no script errors while the page loads ${errors.length ? JSON.stringify(errors.slice(0, 2)) : ''}`);
  ok(w.eval('SYNC_KEYS["detour.itineraries"]') === 'itineraries', 'itineraries are among the keys kept in the account');

  // ---- the list of trips: plain cards, no strip, no Book button or bin
  w.eval(`go('review/itineraries')`);
  await tick();
  const cards = $$('.ipl-card');
  ok(cards.length === 6, `a card for each of the six example trips (${cards.length})`);
  ok(cards.every((c) => /^#itinerary\//.test(c.getAttribute('href'))) && cards.every((c) => /Not planned yet/.test(text(c))), 'each links to its own page and says it is not planned yet');
  ok(!d.querySelector('#review-itineraries .rvt-actions, #review-itineraries .acc-icon-btn, .ws-strip, .ws'), 'no Book button, no bin, no strip of other trips');
  ok(asked.length === 0, 'opening the list does not ask the server (a model) for anything');

  // ---- the page of one trip
  await open(TRIP);
  ok(!page().hidden && d.querySelector('[data-view="review"]').hidden && !!d.querySelector('.ip-media'), 'a trip opens on a page of its own');
  ok(d.querySelector('[data-tab="review"]').getAttribute('aria-current') === 'page', 'under Review my plans in the top bar');
  ok(text(d.querySelector('.ip-title')) === 'Tbilisi' && d.querySelector('.ip-back').getAttribute('href') === '#review/itineraries', 'the card has the trip and a way back');
  ok(!d.querySelector('.ip-cities'), 'one city, so no city buttons');
  ok(!!button('Create the itinerary') && asked.length === 0 && d.querySelector('.ip-toggle').hidden, 'it offers to create the itinerary; nothing asked yet, and no map toggle until there is one');
  ok(w.eval('helperScreen()') === 'itineraries', 'the bar at the bottom knows it is the itineraries screen');
  click(button('Create the itinerary'));
  ok(!!d.querySelector('.ip-loading[role="status"]') && /Writing the itinerary/.test(text(d.querySelector('.ip-loading'))), 'it says it is writing the itinerary while it waits');
  await tick(100);
  ok(asked.length === 1 && asked[0].trip_id === TRIP && asked[0].stops.length === 1 && asked[0].stops[0].nights === 6 && asked[0].people === 3, `one request with the trip, its places and nights ${JSON.stringify(asked[0])}`);
  const days = sample.doc_two.days.length;
  ok(rows().length === days && text(rows()[0].querySelector('.ip-num')) === '01', `the days run down the page, numbered (${rows().length})`);
  ok($$('.ip-city').length === 2 && /Berlin/.test(text($$('.ip-city')[0])) && /3 nights/.test(text($$('.ip-city')[0])) && /30 Mar – 2 Apr/.test(text($$('.ip-city')[0])), 'with each city and its nights and dates above its days');
  ok(/Mon 29 Mar|Tue 30 Mar|30 Mar/.test(text(rows()[0])) && /Arrive in Berlin/.test(text(rows()[0])), 'each day has its date and title');
  ok(/Brandenburg Gate/.test(text(rows()[0])), 'and the places planned in it');
  ok(rows().slice(0, -1).every((r) => /No hotel added yet/.test(text(r.querySelector('.ip-stay')))) && !rows()[rows().length - 1].querySelector('.ip-stay'), 'every night has a hotel line; the last day has none');
  ok(!/An idea built from|not a booked plan|claude-haiku|Check opening times and tickets/.test(page().textContent), 'the long note is gone');
  ok(!d.querySelector('.ws-stat, .ip-stats, .ip-note'), 'and so are the four numbers');
  ok($$('.ip-foot').length === 1 && /marked AI/.test(text(d.querySelector('.ip-foot'))) && text(d.querySelector('.ip-foot')).length < 220, 'one short line says what AI means');
  ok(!d.querySelector('.rvt-actions') && !d.querySelector('.ip .acc-icon-btn'), 'no Book button or bin on the page');
  ok(!d.querySelector('.ip-toggle').hidden && $$('.ip-toggle button').length === 2, 'the photo can be turned into a map');
  ok(w.localStorage.getItem('detour.itineraries') === null, 'an example trip\'s itinerary is not written to storage');

  // ---- where they sleep
  const hotels = $$('.ip-hotel');
  ok(hotels.length === 2 && /Berlin/.test(text(hotels[0])) && /Search hotels/.test(text(hotels[0])), 'a card for each city with searches for the areas the guide suggests');
  ok(/Mitte/.test(text(hotels[0])) && !/Hotel (Adlon|Berlin)/i.test(text(hotels[0])), 'areas, never a hotel Detour made up');
  click(button('Search hotels', hotels[0]));
  await tick(80);
  const stay = fetched.find((u) => u.startsWith('/api/book/stay'));
  ok(!!stay && /city=Berlin/.test(stay) && /area=Mitte/.test(stay) && /checkin=2027-03-30/.test(stay) && /checkout=2027-04-02/.test(stay), `the search is for the area and the stop's dates ${stay}`);
  click(button('I already have a hotel here', hotels[0]));
  const hform = d.querySelector('.ip-hotelform');
  type(hform.querySelectorAll('input')[0], '<i>Hotel Sol</i>');
  type(hform.querySelectorAll('input')[1], 'Mitte, near the station');
  submit(hform);
  ok(/Hotel Sol/.test(text(d.querySelector('.ip-mine'))) && !d.querySelector('.ip-mine i') && /near the station/.test(text(d.querySelector('.ip-mine'))), 'the hotel is shown as typed, as text only');
  ok(rows().slice(0, 3).every((r) => /Staying at/.test(text(r.querySelector('.ip-stay')))) && /No hotel added yet/.test(text(rows()[3].querySelector('.ip-stay'))), 'and on each night of that city\'s days, not the next city\'s');

  // ---- flights, by their code
  click($$('.ip-plus').find((b) => /Add a flight/.test(text(b))));
  const fform = () => d.querySelector('.ip-flightform');
  const field = (name) => fform().querySelector(`[name="${name}"]`);
  type(field('code'), 'nonsense'); field('date').value = '2027-03-30';
  submit(fform());
  ok(/two letters and the number/.test(text(d.querySelector('.ip-problem'))) && !$$('.ip-flight').length, 'a bad code is refused with what a code looks like');
  type(field('code'), 'ek-924'); field('date').value = '2027-03-30'; type(field('from'), 'Dubai');
  submit(fform());
  ok(/three letters/.test(text(d.querySelector('.ip-problem'))), 'and a bad airport too');
  type(field('code'), 'ek-924'); field('date').value = '2027-03-30'; type(field('from'), 'dxb'); type(field('to'), 'ber'); type(field('dep'), '08:05'); type(field('arr'), '12:20');
  submit(fform());
  const flight = d.querySelector('.ip-flight');
  ok(!!flight && /EK 924/.test(text(flight)) && /Emirates/.test(text(flight)) && /DXB 08:05/.test(text(flight)) && /BER 12:20/.test(text(flight)) && /on day 1/.test(text(flight)), `the flight shows below the itinerary ${text(flight)}`);
  ok(/EK 924/.test(text(rows()[0].querySelector('.ip-fl'))) && !rows()[1].querySelector('.ip-fl'), 'and on the day it leaves');
  ok(doc().flights.length === 1 && doc().flights[0].code === 'EK 924' && doc().flights[0].from === 'DXB', 'kept in the itinerary, tidied');

  // ---- one day opened
  const dayOne = doc().days[0].items.length;
  click(rows()[0].closest('li').querySelector('.ip-dayrow'));
  await tick();
  ok(!!d.querySelector('.ip-dayview') && text(d.querySelector('.ip-bignum')) === '01' && /Arrive in Berlin/.test(text(d.querySelector('.ip-dayhead h2'))), 'a day opens on its own timeline');
  ok(items().length === dayOne && !d.querySelector('.ip-tools') && !d.querySelector('.ip-add'), 'with its places, and no editing tools until Edit day is pressed');
  ok(/EK 924/.test(text(d.querySelector('.ip-flightday'))), 'the flight of that day is on top');
  ok(d.querySelector('[aria-label="Previous day"]').disabled && !d.querySelector('[aria-label="Next day"]').disabled, 'no day before the first');
  const night = d.querySelector('.ip-night');
  ok(!!night && /Tonight in Berlin/.test(text(night)) && /Hotel Sol/.test(text(night)), 'the night at the end shows the hotel typed in');
  const first = names();
  click(button('Edit day'));
  ok($$('.ip-tools').length === items().length && button('Done'), 'Edit day shows the tools on every place');
  // moving past a place of another part of the day first joins that part, then swaps
  for (let tries = 0; tries < 2 && names()[1] !== first[0]; tries += 1) click(d.querySelector('[data-act="move-down"]'));
  ok(names()[1] === first[0] && names()[0] === first[1], 'a place moves down');
  ok(doc().days[0].items[1].name === first[0], 'and the itinerary changes with it');
  ok(w.localStorage.getItem('detour.itineraries') === null, 'an example trip is still not written to storage');
  const removed = names()[0];
  click(d.querySelector('[data-act="remove"]'));
  ok(!names().includes(removed) && /Removed/.test(text(d.querySelector('.ip-undo'))), 'removing says so and offers Undo');
  click(button('Undo', d.querySelector('.ip-undo')));
  ok(names().includes(removed) && names().length === first.length && !d.querySelector('.ip-undo'), 'Undo puts it back');
  const mover = d.querySelector('[aria-label^="Move to another day"]');
  const moving = names()[0];
  mover.value = '1';
  mover.dispatchEvent(new w.Event('change', { bubbles: true }));
  ok(!names().includes(moving) && doc().days[1].items.some((i) => i.name === moving), 'a place goes to another day');
  const whenSelect = d.querySelector('[aria-label^="Part of the day"]');
  whenSelect.value = 'Evening';
  whenSelect.dispatchEvent(new w.Event('change', { bubbles: true }));
  ok(doc().days[0].items[0].when === 'Evening', 'and its part of the day changes');
  click(button('Done', d.querySelector('.ip-daybar')));
  ok(!d.querySelector('.ip-tools'), 'Done hides the tools');

  // ---- adding to the day
  const openAdd = () => { if (!d.querySelector('.ip-add')) click($$('.ip-plus').find((b) => /Add something/.test(text(b)))); return d.querySelector('.ip-add'); };
  openAdd();
  ok($$('.ip-idea').length > 0 && /From the guide for Berlin/.test(text(d.querySelector('.ip-add'))), 'the guide\'s places are offered for that city');
  const idea = d.querySelector('.ip-idea');
  const ideaName = text(idea.querySelector('strong'));
  const sizeBefore = doc().days[0].items.length;
  click(idea);
  const added = doc().days[0].items.find((i) => i.name === ideaName);
  ok(doc().days[0].items.length === sizeBefore + 1 && added && added.source === 'guide', 'one tap adds a place from the guide');
  const own = openAdd().querySelector('form');
  submit(own);
  ok(doc().days[0].items.length === sizeBefore + 1, 'an empty name adds nothing');
  type(own.querySelector('[aria-label="What to add"]'), '<b>Dinner with Anna</b>');
  submit(own);
  const mine = doc().days[0].items.find((i) => /Dinner with Anna/.test(i.name));
  ok(!!mine && mine.source === 'manual' && mine.ai === false && !/[<>]/.test(mine.name), 'a place typed in is kept as text, and is not marked as AI');
  ok(!d.querySelector('.ip-line b'), 'and shown as text, not markup');
  ok(!$$('.ip-it').find((li) => /Dinner with Anna/.test(text(li))).querySelector('.ip-ai'), 'with no AI mark');

  // ---- the hotel from the night row, then walking through the days
  click(button('Change', d.querySelector('.ip-night')));
  ok(/Hotel Sol/.test(d.querySelector('.ip-hotelform input').value), 'the hotel can be changed from the night');
  click(d.querySelector('.ip-hotelform .is-remove'));
  ok(doc().hotels.length === 0 && /No hotel added yet/.test(text(d.querySelector('.ip-night'))), 'or removed, which brings the suggestion back');
  click(d.querySelector('[aria-label="Next day"]'));
  ok(text(d.querySelector('.ip-bignum')) === '02' && !d.querySelector('[aria-label="Next day"]').disabled, 'next day');
  while (!d.querySelector('[aria-label="Next day"]').disabled) click(d.querySelector('[aria-label="Next day"]'));
  ok(!d.querySelector('.ip-night') && text(d.querySelector('.ip-bignum')) === String(doc().days.length).padStart(2, '0'), 'the last day has no night after it');
  click(button('All days'));
  ok(rows().length === doc().days.length && !d.querySelector('.ip-dayview'), 'All days goes back to the overview');
  ok(/Add a flight/.test(text(page())) && $$('.ip-flight').length === 1, 'the flight is still there');
  click(d.querySelector('[aria-label="Remove flight EK 924"]'));
  ok(doc().flights.length === 0 && !rows()[0].querySelector('.ip-fl') && /No flights added yet/.test(text(page())), 'a flight can be removed');

  // ---- the map
  const draws = groups.length;
  const rev0 = doc().rev;
  click(d.querySelector('[data-show="map"]'));
  await tick(30);
  ok(maps.length === 1 && d.querySelector('.ip-media').classList.contains('is-map') && !d.querySelector('.ip-map').hidden, 'the photo turns into a map');
  await tick(400);
  const pinned = (kind) => doc().days.reduce((n, day) => n + day.items.filter((i) => !['travel', 'free', 'note', 'stay', 'flight'].includes(i.kind) && Number.isFinite(i.lat)).length, 0);
  ok(looked.length > 0 && looked.every((l) => /^-?[\d.]+$/.test(l.lat) && /^-?[\d.]+$/.test(l.lon)), `places with no position were looked up at the server, around the city centre (${looked.length})`);
  ok(looked.every((l) => /, (Berlin|Prague)/.test(l.q)), 'each search names the city');
  ok(tileCalls.length === 1 && tileCalls[0].url === 'https://tiles.example/{z}/{x}/{y}.png?key=k' && tileCalls[0].o.maxZoom === 18 && /Example/.test(tileCalls[0].o.attribution), 'the map is drawn with the tiles the server names');
  ok(/places on the map/.test(text(d.querySelector('.ip-status'))), `it says how many are on the map: ${text(d.querySelector('.ip-status'))}`);
  const pins = groups[draws].items;
  ok(pins.length > 3 && pins.length === pinned(), `a pin for each place found (${pins.length})`);
  ok(pins.every((p) => /^\d+$/.test(p.o.icon.html.replace(/<[^>]+>/g, ''))), 'numbered by day on the overview');
  ok(doc().rev - rev0 >= 2 && doc().rev - rev0 <= Math.ceil(pins.length / 2), `the positions were saved in a few batches, not one by one (${pins.length} pins, ${doc().rev - rev0} saves)`);
  ok(doc().days[0].items.some((i) => Number.isFinite(i.lat)) && w.localStorage.getItem('detour.itineraries') === null, 'the positions are saved onto the places (in memory for an example trip)');
  const calls = looked.length;
  click(d.querySelector('[data-show="photo"]'));
  ok(!d.querySelector('.ip-media').classList.contains('is-map') && d.querySelector('.ip-maptools').hidden, 'and back to the photo');
  click(d.querySelector('[data-show="map"]'));
  await tick(300);
  ok(looked.length === calls, 'places already found are not looked up again');

  // a day on the map
  click(rows()[0]);
  await tick(60);
  const dayPins = groups[draws].items;
  ok(dayPins.length === doc().days[0].items.filter((i) => !['travel', 'free', 'note', 'stay', 'flight'].includes(i.kind)).length && dayPins.every((p, n) => p.o.icon.html.replace(/<[^>]+>/g, '') === String(n + 1)), 'one day shows its own places, numbered 1, 2, 3');
  ok(groups[draws + 1].items.length === 1 && /google\.com\/maps\/dir\//.test((d.querySelector('.ip-route a') || {}).href || ''), 'with the walk between them and a link to the day in Google Maps');

  // a place the map service cannot find, one it puts in another country, then the service going away
  const addByName = (name) => { const f = openAdd().querySelector('form'); type(f.querySelector('[aria-label="What to add"]'), name); submit(f); };
  addByName('Nowhere special');
  await tick(300);
  ok(/could not be found/.test(text(d.querySelector('.ip-status'))), `a place nobody can find is said to be missing: ${text(d.querySelector('.ip-status'))}`);
  const lost = doc().days[0].items.find((i) => i.name === 'Nowhere special');
  ok(!!lost && !Number.isFinite(lost.lat), 'and gets no made-up position');
  addByName('Faraway cafe');
  await tick(300);
  ok(!Number.isFinite(doc().days[0].items.find((i) => i.name === 'Faraway cafe').lat), 'a result hundreds of kilometres from the city is not used');
  mapService = 'down';
  addByName('Third place');
  addByName('Fourth place');
  addByName('Fifth place');
  await tick(400);
  ok(/could not be reached/.test(text(d.querySelector('.ip-status'))), `a map service that is down is said to be down: ${text(d.querySelector('.ip-status'))}`);
  ok(!d.querySelector('.ip-media').hidden && !!d.querySelector('.ip-dayview'), 'and the page keeps working');
  mapService = 'ok';

  map_extras: {
  // without a provider named by the server, or with a server that does not answer, the tiles are OpenStreetMap's
  w.eval('ipTileAsk = null');
  tileConfig = { tiles: null };
  const fallback = await w.eval('ipTiles()');
  ok(/^https:\/\/tile\.openstreetmap\.org\//.test(fallback.url) && /OpenStreetMap/.test(fallback.attribution) && fallback.max_zoom === 19, 'no provider named: OpenStreetMap\'s own tiles');
  w.eval('ipTileAsk = null');
  const realFetch = w.fetch;
  w.fetch = () => Promise.reject(new TypeError('offline'));
  ok(/openstreetmap/.test((await w.eval('ipTiles()')).url), 'a server that does not answer: the same');
  w.fetch = realFetch;

  // ---- Google My Maps
  w.itinDownload = (text, name, type) => downloads.push({ text, name, type });
  click(button('All days'));
  ok(!d.querySelector('.ip-mymaps'), 'the My Maps panel is closed until asked for');
  click(button('Google My Maps'));
  const panel = d.querySelector('.ip-mymaps');
  ok(!!panel && /Create a new map/.test(text(panel)) && /Import/.test(text(panel)), 'the My Maps button opens its steps');
  const kmlButton = [...panel.querySelectorAll('button')].find((b) => /KML/.test(text(b)));
  const csvButton = [...panel.querySelectorAll('button')].find((b) => /CSV/.test(text(b)));
  ok(!kmlButton.disabled && /have a position/.test(text(panel)) && !!panel.querySelector('a[href^="https://www.google.com/maps/d/"]'), 'places with a position can be downloaded, and My Maps opens from a link');
  click(kmlButton);
  click(csvButton);
  ok(downloads.length === 2 && /\.kml$/.test(downloads[0].name) && /\.csv$/.test(downloads[1].name) && /kml/.test(downloads[0].type) && /csv/.test(downloads[1].type), 'each button hands over its file');
  const parsed = new w.DOMParser().parseFromString(downloads[0].text, 'application/xml');
  const marks = [...parsed.getElementsByTagName('Placemark')];
  const wantedMarks = doc().days.reduce((n, day) => n + day.items.filter((i) => !['travel', 'free', 'stay', 'flight', 'note', 'relax'].includes(i.kind) && Number.isFinite(i.lat)).length, 0);
  ok(!parsed.getElementsByTagName('parsererror').length && marks.length === wantedMarks && parsed.getElementsByTagName('Folder').length >= 1, `the map file is well-formed, one layer a day, a placemark for each place with a position (${marks.length})`);
  const placedFirst = doc().days[0].items.find((i) => Number.isFinite(i.lat));
  const firstMark = marks.find((m) => m.getElementsByTagName('name')[0].textContent === placedFirst.name);
  ok(!!firstMark && firstMark.getElementsByTagName('coordinates')[0].textContent === `${placedFirst.lon},${placedFirst.lat},0`, 'coordinates are longitude first, as KML wants');
  const rowsOfCsv = downloads[1].text.replace(/^\uFEFF/, '').trim().split('\r\n');
  ok(downloads[1].text.startsWith('\uFEFF') && /^Day,Day title,Date,Time of day,Type,Name,Area,Address to look up,Latitude,Longitude,Note$/.test(rowsOfCsv[0]), 'the spreadsheet has a header (and a mark so Excel reads the accents)');
  ok(rowsOfCsv.length - 1 >= wantedMarks && rowsOfCsv.slice(1).every((r) => /^\d+,/.test(r)), 'and a row for every place, the ones with no position too');

  // odd names stay odd text: markup, quotes, and what a spreadsheet would take for a formula
  const odd = JSON.parse(JSON.stringify(doc()));
  odd.days[0].items.push({ id: 'odd1', when: 'Evening', kind: 'food', name: '=SUM(A1) & <b>"Tom\'s"</b>', area: 'Old, town', hours: 1, note: 'say "hi"', source: 'manual', ai: false, lat: -1.5, lon: -2.25 });
  odd.days[0].items.push({ id: 'odd2', when: 'Morning', kind: 'sight', name: 'No position, yet', area: '', hours: 1, note: '', source: 'manual', ai: false });
  const oddKml = w.itinKml(odd);
  const oddParsed = new w.DOMParser().parseFromString(oddKml.kml, 'application/xml');
  ok(!oddParsed.getElementsByTagName('parsererror').length && [...oddParsed.getElementsByTagName('name')].some((n) => n.textContent === '=SUM(A1) & <b>"Tom\'s"</b>'), 'markup in a name is escaped, not obeyed, in the map file');
  ok(oddKml.missing >= 1 && oddKml.placed === wantedMarks + 1, 'and it counts the places with and without a position');
  const oddCsv = w.itinCsv(odd);
  ok(oddCsv.includes('"\'=SUM(A1) & <b>""Tom\'s""</b>"') && oddCsv.includes(',-1.5,-2.25,') && oddCsv.includes('"say ""hi"""') && oddCsv.includes('"Old, town"'), 'in the spreadsheet a formula gets an apostrophe, quotes are doubled, commas are quoted, and a negative position is left as a number');
  ok(/No position\W+yet.*,,,/.test(oddCsv.replace(/\r\n/g, '\n').split('\n').find((r) => /No position/.test(r))), 'a place with no position has empty latitude and longitude, and an address to look up');
  click(button('Google My Maps'));
  ok(!d.querySelector('.ip-mymaps'), 'the panel closes again');
  }

  // ---- finding real restaurants and hotels
  find_tests: {
    const stopName = doc().stops[0].name;
    const town = w.eval(`itinTown(${JSON.stringify(stopName)})`);
    const foodForm = () => d.querySelector('.ip-findform');
    const found = () => $$('.ip-results li');
    ok(!!foodForm() && /Find a place to eat/.test(text(d.querySelector('.ip-find:not(.ip-findhotels)'))) && !!button('Find restaurants'), 'the overview offers a restaurant search under Food and markets');
    type(foodForm().querySelector('input[type="text"]'), 'rooftop dinner');
    submit(foodForm());
    await tick(80);
    const ask = findAsked[0];
    ok(findAsked.length === 1 && ask.kind === 'restaurants' && ask.params.q === 'rooftop dinner' && ask.params.city === town && /^-?[\d.]+$/.test(ask.params.lat) && /^-?[\d.]+$/.test(ask.params.lon), 'it asks the server for the city and what was typed');
    ok(found().length === 3 && /Abou El Sid/.test(text(found()[0])) && /★ 4\.6 \(3,210\)/.test(text(found()[0])) && /\$\$/.test(text(found()[0])) && /Zamalek/.test(text(found()[0])) && /Cosy Egyptian classics/.test(text(found()[0])), 'the real places are listed with rating, price and address as Google gave them');
    ok(/Looked up 27 Nov 2026 on Google/.test(text(d.querySelector('.ip-findmeta'))) && !/searches left/.test(text(d.querySelector('.ip-findmeta'))) && !/kept, so it cost nothing/.test(text(d.querySelector('.ip-findmeta'))), 'it says when they were looked up, and says nothing about the budget while it is large');
    ok(found()[0].querySelector('a').href.startsWith('https://www.google.com/maps/') && found()[1].querySelector('a').href.startsWith('https://www.google.com/maps/'), 'each opens in Google Maps (a link that is not Google Maps is replaced by a Maps search)');

    const dayPick = found()[0].querySelector('select');
    dayPick.value = dayPick.options[1].value;
    const dayNo = Number(dayPick.value);
    click(button('Add to day', found()[0]));
    const planned = doc().days[dayNo].items.find((i) => i.name === 'Abou El Sid');
    ok(!!planned && planned.kind === 'food' && planned.source === 'manual' && planned.ai === false && planned.lat === 52.5 && planned.lon === 13.4 && /★ 4\.6 \(3,210\) · \$\$ · Google Maps, 27 Nov 2026/.test(planned.note), 'adding puts it in the chosen day as an ordinary place with the position Google gave, and a note of where the rating came from');
    ok(/Added to day/.test(text(found()[0])) && !button('Add to day', found()[0]), 'and the row says so');
    click(button('Keep on list', found()[1]));
    const kept = (doc().pool[stopName] || []).find((p) => p.name === 'Zooba');
    ok(!!kept && kept.kind === 'food' && /Google Maps, 27 Nov 2026/.test(kept.note) && /Kept on the list/.test(text(found()[1])), 'or it can be kept on the list of food');
    type(foodForm().querySelector('input[type="text"]'), 'again');
    submit(foodForm());
    await tick(80);
    click(button('Keep on list', found()[1]));
    ok(/already planned or on the list/.test(text(d.querySelector('.ip-found .ip-problem'))) && doc().pool[stopName].filter((p) => p.name === 'Zooba').length === 1, 'a place that is already there is not added twice');

    findAnswer = () => ({ status: 503, body: { detail: { code: 'not_configured', message: 'Place search is not set up on this server yet.' } } });
    submit(foodForm());
    await tick(80);
    ok(/not set up on this server/.test(text(d.querySelector('.ip-found .ip-problem'))) && found().length === 0, 'a server without search says so, and shows no results');
    findAnswer = 'down';
    submit(foodForm());
    await tick(80);
    ok(/Could not reach the server/.test(text(d.querySelector('.ip-found .ip-problem'))), 'no network is said too');
    findAnswer = (kind) => ({ status: 200, body: { ...FOOD_ANSWER, results: [], cached: true } });
    submit(foodForm());
    await tick(80);
    ok(/found nothing/.test(text(d.querySelector('.ip-found'))) && found().length === 0, 'a search with no results says that');
    findAnswer = (kind) => ({ status: 200, body: { ...FOOD_ANSWER, cached: true, searches_left: 12 } });
    submit(foodForm());
    await tick(80);
    ok(/an earlier search that was kept, so it cost nothing/.test(text(d.querySelector('.ip-findmeta'))) && /12 searches left this month/.test(text(d.querySelector('.ip-findmeta'))), 'a kept answer says it cost nothing, and the page says when the month\'s searches run low');

    // hotels
    findAnswer = null;
    findAsked.length = 0;
    const card = () => $$('.ip-hotel')[0];
    ok(!!button('Find hotels with prices', card()) && !card().querySelector('.ip-results'), 'each city\'s stay card offers a search for hotels with prices');
    click(button('Find hotels with prices', card()));
    const hotelForm = () => card().querySelector('.ip-findform');
    ok(!!hotelForm() && /Google Hotels for \d+ \w+ – \d+ \w+, priced for [12] adults? in one room/.test(text(card())), 'it opens with the dates of the stay and what the price is for');
    type(hotelForm().querySelector('input[type="text"]'), 'with a pool');
    submit(hotelForm());
    await tick(80);
    const hotelAsk = findAsked.find((a) => a.kind === 'hotels');
    ok(!!hotelAsk && /^\d{4}-\d{2}-\d{2}$/.test(hotelAsk.params.checkin) && hotelAsk.params.checkout > hotelAsk.params.checkin && Number(hotelAsk.params.adults) <= 2 && hotelAsk.params.currency === 'EUR' && hotelAsk.params.q === 'with a pool' && hotelAsk.params.city === town, 'it sends the dates of the stay, one room\'s adults, the chosen currency and the words');
    const hotelRows = () => $$('.ip-results li', card());
    ok(hotelRows().length === 2 && /€85/.test(text(hotelRows()[0])) && /a night/.test(text(hotelRows()[0])) && /€255 for \d+ nights?/.test(text(hotelRows()[0])) && /4-star/.test(text(hotelRows()[0])) && /★ 4\.4 \(1,500\)/.test(text(hotelRows()[0])), 'hotels are listed with price a night, price for the stay, stars and rating');
    ok(/No price for these dates/.test(text(hotelRows()[1])) && /estimates for these dates/.test(text(card())) && !!card().querySelector('a[href="https://www.google.com/travel/search?q=hotels"]'), 'a hotel with no price says so, and the page says the prices are estimates and links to Google Hotels');
    click(button('Choose', hotelRows()[0]));
    const chosen = doc().hotels.find((h) => h.stop === stopName);
    ok(!!chosen && chosen.name === 'Nile View Inn' && /^4-star · About €85 a night for [12] adults? · Google Hotels, 27 Nov 2026$/.test(chosen.note), 'choosing a hotel saves it as the stay, with its price and the day it was looked up in the note');
    ok(/Nile View Inn/.test(text(card())) && /Google Hotels, 27 Nov 2026/.test(text(card())) && !!button('Find hotels with prices', card()) && !card().querySelector('.ip-results'), 'the card shows it with the note, and the search is closed again');
    findAnswer = () => ({ status: 429, body: { detail: { code: 'budget', message: 'Place search is paused until next month to stay inside the search budget.' } } });
    click(button('Find hotels with prices', card()));
    submit(hotelForm());
    await tick(80);
    ok(/paused until next month/.test(text(card().querySelector('.ip-problem'))), 'when the month\'s searches are used up the page says so');
    findAnswer = null;
  }

  // ---- the list again, a city chooser, a trip that is gone, leaving
  go_review: {
    w.eval(`go('review/itineraries')`);
    await tick();
    ok(maps[0].removed, 'leaving the page lets go of the map');
    const ready = $$('.ipl-card').find((c) => /Tbilisi/.test(text(c)));
    ok(/\d+ days planned/.test(text(ready)) && ready.querySelector('.is-ready'), 'the list says which trips have an itinerary');
    ok($$('.ipl-card').filter((c) => c.querySelector('.is-ready')).length === 1, 'and only that one');
  }
  await open('sample-Lisbon-Porto-81');
  ok(text(d.querySelector('.ip-title')) === 'Lisbon & Porto' || /Lisbon/.test(text(d.querySelector('.ip-title'))), 'another trip opens on its own state');
  ok(!!button('Create the itinerary') && !d.querySelector('.ip-days'), 'with nothing carried over from the first');
  const chips = $$('.ip-cities button');
  ok(chips.length === 2 && chips[0].getAttribute('aria-pressed') === 'true', 'a trip with two places has a button for each, the first chosen');
  click(chips[1]);
  ok($$('.ip-cities button')[1].getAttribute('aria-pressed') === 'true' && $$('.ip-cities button')[0].getAttribute('aria-pressed') === 'false', 'and choosing the second shows that one');
  await open('sample-Tbilisi-25');
  ok(rows().length === doc().days.length && $$('.ip-hotel').length === 2, 'the first trip is as it was left');

  // ---- talking to the AI about the itinerary
  w.eval('IP_CHAT.thinkMs = 0');
  const bar = d.querySelector('.helper-float textarea');
  const barForm = d.querySelector('.helper-float form');
  const panel = () => d.querySelector('.ip-chat');
  const thread = () => $$('.ip-chat-thread > *').map((n) => text(n));
  const msgs = () => $$('.ip-chat-thread > .ip-msg').map((n) => text(n));
  const taps = () => $$('.ip-chat-chips .ip-chip').map((b) => text(b));
  const say = async (t, wait = 40) => { type(bar, t); submit(barForm); await tick(wait); };
  const proposalFor = (id, name) => ({ say: 'Here is a calmer day 2.', suggestions: [], proposal: { summary: 'Swap the first thing for a pool afternoon', ops: [
    { op: 'remove', id, name, day: 2 },
    { op: 'add', day: 2, item: { name: 'Pool afternoon', kind: 'relax', area: '', hours: 3, note: '', when: 'Afternoon', source: 'ai', ai: true } },
    { op: 'title', day: 2, title: 'A slow day' }] } });
  ok(!!bar && bar.tagName === 'TEXTAREA' && /Tell the AI what to change/.test(bar.placeholder), 'on an itinerary the bar is a text box that says it changes the itinerary');
  ok(!panel() || panel().hidden, 'the conversation is closed until it is wanted');
  ok(!!button('Change it with AI'), 'the overview has a button for it');
  click(button('Change it with AI'));
  ok(!panel().hidden && thread().length === 0 && /Big changes wait for your OK/.test(text(panel())), 'it opens empty: nothing is shown from before');
  ok(panel().querySelector('.ip-chat-expand').hidden, 'and has no expand button while there is nothing to remember');
  ok(taps().length === 3 && /relaxed/.test(taps()[0]), `with things to tap to begin (${taps().join(' | ')})`);
  chatAnswer = () => ({ status: 200, body: { say: 'What kind of relaxing do you mean?', suggestions: ['A pool', 'Slow cafés', 'Just rest'], proposal: null } });
  await say('Make day 2 more chill');
  ok(chatBodies.length === 1 && helperBodies.length === 0, 'what is typed goes to the itinerary AI, not to the general helper');
  const sent = chatBodies[0];
  ok(sent.document.id === TRIP && sent.document.days.length === doc().days.length && sent.messages.length === 1 && sent.messages[0].role === 'user' && sent.messages[0].text === 'Make day 2 more chill' && !('day' in sent), `it sends the itinerary and what was said (none open: no day)`);
  ok(bar.value === '' && JSON.stringify(msgs()) === JSON.stringify(['Make day 2 more chill', 'What kind of relaxing do you mean?']), 'both sides show in the conversation');
  ok(JSON.stringify(taps()) === JSON.stringify(['A pool', 'Slow cafés', 'Just rest']), 'a question comes with answers to tap');
  ok(!panel().querySelector('.ip-chat-expand').hidden, 'and now there is something to expand');
  const firstId = doc().days[1].items[0].id;
  const firstName = doc().days[1].items[0].name;
  const dayTitle = doc().days[1].title;
  chatAnswer = () => ({ status: 200, body: proposalFor(firstId, firstName) });
  click($$('.ip-chat-chips .ip-chip')[0]);
  await tick(40);
  ok(chatBodies.length === 2 && chatBodies[1].messages.map((m) => m.role).join() === 'user,assistant,user' && chatBodies[1].messages[2].text === 'A pool' && chatBodies[1].messages[1].text === 'What kind of relaxing do you mean?', 'a tap answers, and the whole conversation goes with it');
  ok(JSON.stringify(msgs()) === JSON.stringify(['A pool', 'Here is a calmer day 2.']), `only the last thing said and the last answer show (${msgs().join(' | ')})`);
  const card = d.querySelector('.ip-proposal');
  ok(!!card && $$('.ip-op', card).length === 3 && text(card.querySelector('h4')) === 'Swap the first thing for a pool afternoon', 'the proposal is a card with each change on its own line');
  ok(text($$('.ip-op', card)[0]) === `Remove ${firstName}Day 2` && /^Add Pool afternoonDay 2 · Afternoon/.test(text($$('.ip-op', card)[1])) && /Rename day 2"A slow day"/.test(text($$('.ip-op', card)[2])), `the lines say what changes (${$$('.ip-op', card).map(text).join(' / ')})`);
  ok(!!$$('.ip-op', card)[1].querySelector('.ip-ai'), 'a place the AI made up is marked AI');
  ok(doc().days[1].items.some((i) => i.id === firstId) && !!button('Accept', card) && !!button('Not now', card) && !button('Apply changes', card), 'nothing has changed yet: Accept or Not now');
  ok(taps().length === 0, 'and no taps while a proposal waits');

  // Accept: the person's own message, the AI thinks for a moment, then it changes the schedule and says so
  w.eval('IP_CHAT.thinkMs = 300');
  const revBefore = doc().rev;
  const askedAt = Date.now();
  click(button('Accept', card));
  await tick(60);
  ok(JSON.stringify(msgs().slice(0, 1)) === JSON.stringify(['Accept']) && !d.querySelector('.ip-proposal') && !msgs().includes('Here is a calmer day 2.') && !msgs().includes('A pool'), 'Accept shows as the person\'s message and the card and the earlier ask are gone');
  ok(text(d.querySelector('.ip-thinking')) === 'Thinking…' && !!d.querySelector('.ip-thinking .ip-icon') && doc().days[1].items.some((i) => i.id === firstId), 'the AI shows Thinking… and has not changed anything yet');
  await tick(340);
  const after = doc();
  ok(Date.now() - askedAt >= 300 && !after.days[1].items.some((i) => i.id === firstId) && after.days[1].title === 'A slow day', 'then it makes the changes, after the pause');
  ok(JSON.stringify(msgs()) === JSON.stringify(['Accept', 'I changed the schedule accordingly. Anything else?']) && !d.querySelector('.ip-thinking') && !d.querySelector('.ip-proposal'), 'only Accept and the AI\'s answer are left');
  const pool = after.days[1].items.find((i) => i.name === 'Pool afternoon');
  ok(!!pool && pool.kind === 'relax' && pool.source === 'ai' && pool.ai === true && pool.when === 'Afternoon', 'a new place is kept as the AI\'s and marked');
  ok(/A slow day/.test(text(rows()[1])), 'the page shows it at once');
  ok(!!button('Undo', d.querySelector('.ip-chat')), 'with an Undo under it');
  ok(w.localStorage.getItem('detour.itineraries') === null && w.localStorage.getItem('detour.itinchat') === null, 'an example trip, and what is said about it, is still only kept in memory');
  click(rows()[1]);
  const poolRow = $$('.ip-it').find((li) => /Pool afternoon/.test(text(li)));
  ok(!!poolRow && !!poolRow.querySelector('.ip-ai') && /Rest/.test(text(poolRow)) && !!$$('a', poolRow).find((a) => /Maps/.test(text(a))) && poolRow.querySelector('.ip-dot').textContent === '', 'in the day it shows its AI mark, a Maps search and no pin number');
  click(button('All days'));
  click(button('Undo', d.querySelector('.ip-chat')));
  const undone = doc();
  ok(undone.days[1].items.some((i) => i.id === firstId) && !undone.days[1].items.some((i) => i.name === 'Pool afternoon') && undone.days[1].title === dayTitle, 'Undo puts everything back, the day\'s title too');
  ok(undone.rev > after.rev && after.rev > revBefore, 'and the version number only goes up');
  ok(/Undone\./.test(text(d.querySelector('.ip-applied-row'))) && !button('Undo', d.querySelector('.ip-chat')), 'with nothing left to undo');
  w.eval('IP_CHAT.thinkMs = 0');

  // Not now
  chatAnswer = () => ({ status: 200, body: proposalFor(firstId, firstName) });
  await say('try again');
  click(button('Not now', d.querySelector('.ip-proposal')));
  await tick(30);
  ok(JSON.stringify(msgs()) === JSON.stringify(['Not now', 'No problem, I left everything as it was. What would you like instead?']) && doc().days[1].items.some((i) => i.id === firstId), 'Not now leaves it alone, and the AI says so');
  chatAnswer = () => ({ status: 200, body: { say: 'What would you like instead?', suggestions: [], proposal: null } });
  await say('hmm no');
  const told = chatBodies[chatBodies.length - 1].messages.map((m) => m.text).join('\n');
  ok(/\[Proposal: Swap the first thing for a pool afternoon\. It was made, then the person undid it\.\]/.test(told) && /\[Proposal: Swap the first thing for a pool afternoon\. The person did not accept it\.\]/.test(told), 'the AI hears what happened to each proposal');
  ok(/\nAccept\n/.test(`\n${told}\n`) && /I changed the schedule accordingly/.test(told), 'and what was said with the buttons');

  // a proposal made before a hand edit is not applied on top of it
  chatAnswer = () => ({ status: 200, body: proposalFor(firstId, firstName) });
  await say('and once more');
  w.eval(`itinPut(itinGet(${JSON.stringify(TRIP)}), true)`);
  w.eval('ipChatRender()');
  ok(/changed since/.test(text($$('.ip-proposal').pop())) && !button('Accept'), 'if the itinerary changed meanwhile, it asks to ask again instead of accepting');
  chatAnswer = () => ({ status: 200, body: { say: 'A newer idea.', suggestions: [], proposal: { summary: 'Only a new title', ops: [{ op: 'title', day: 2, title: 'Newer' }] } } });
  await say('another way');
  ok($$('.ip-proposal').length === 1 && !!button('Accept') && w.eval(`ipChatTrips.get(${JSON.stringify(TRIP)}).messages.filter((m) => m.status === 'replaced').length`) >= 1, 'a newer proposal replaces the older one that was waiting');
  // ...or one that changes while the AI is thinking about it
  w.eval('IP_CHAT.thinkMs = 150');
  click(button('Accept'));
  w.eval(`itinPut(itinGet(${JSON.stringify(TRIP)}), true)`);
  await tick(220);
  ok(/changed after I suggested that/.test(msgs().pop()) && doc().days[1].title !== 'Newer', 'a change by hand while it thinks stops it, and it says so');
  w.eval('IP_CHAT.thinkMs = 0');

  // an operation that no longer fits is skipped, the rest made, and it says so
  chatAnswer = () => ({ status: 200, body: { say: 'Done.', suggestions: [], proposal: { summary: 'Two changes', ops: [{ op: 'remove', id: 'i_ghost000', name: 'Nothing', day: 1 }, { op: 'title', day: 3, title: 'Third day' }] } } });
  await say('two things');
  click(button('Accept'));
  await tick(40);
  ok(doc().days[2].title === 'Third day' && /Part of it no longer fit, so I left one change out\./.test(msgs().pop()), 'one that no longer fits is skipped, and it says so');

  // a clear small request is made at once, after a moment of thinking, and can be undone
  const dinner = { op: 'add', day: 3, item: { name: 'Dinner overlooking the river', kind: 'food', area: '', hours: 2, note: '', when: 'Evening', source: 'ai', ai: true } };
  chatAnswer = () => ({ status: 200, body: { say: 'I added dinner overlooking the river to day 3.', suggestions: [], proposal: { summary: 'Add dinner', auto: true, ops: [dinner] } } });
  w.eval('IP_CHAT.thinkMs = 300');
  const sentAt = Date.now();
  await say('add a dinner overlooking the river on day 3', 60);
  ok(!d.querySelector('.ip-proposal') && !!d.querySelector('.ip-thinking') && !doc().days[2].items.some((i) => /Dinner overlooking/.test(i.name)), 'it thinks first and has not changed anything yet');
  await tick(320);
  ok(Date.now() - sentAt >= 300 && doc().days[2].items.some((i) => i.name === 'Dinner overlooking the river' && i.ai === true && i.when === 'Evening'), 'then it makes the change without asking');
  ok(JSON.stringify(msgs()) === JSON.stringify(['add a dinner overlooking the river on day 3', 'I added dinner overlooking the river to day 3.']) && !d.querySelector('.ip-proposal') && !button('Accept') && !!button('Undo', d.querySelector('.ip-chat')), 'and says what it did, with Undo and no Accept');
  const autoRev = doc().rev;
  click(button('Undo', d.querySelector('.ip-chat')));
  ok(!doc().days[2].items.some((i) => /Dinner overlooking/.test(i.name)) && doc().rev > autoRev && /Undone\./.test(text(d.querySelector('.ip-applied-row'))), 'Undo takes it out again');
  chatAnswer = () => ({ status: 200, body: { say: 'Anything else?', suggestions: [], proposal: null } });
  await say('thanks');
  ok(/\[Proposal: Add dinner\. It was made, then the person undid it\.\]/.test(chatBodies[chatBodies.length - 1].messages.map((m) => m.text).join('\n')), 'the AI knows it was made and then undone');
  // a request the AI makes without "auto" still waits for the OK
  chatAnswer = () => ({ status: 200, body: { say: 'Shall I add dinner?', suggestions: [], proposal: { summary: 'Add dinner', ops: [dinner] } } });
  await say('add dinner somewhere nice');
  ok(!!d.querySelector('.ip-proposal') && !doc().days[2].items.some((i) => /Dinner overlooking/.test(i.name)), 'without the server\'s auto mark the same change waits for Accept');
  w.eval('IP_CHAT.thinkMs = 0');

  // the day on screen goes along, and the starters follow it
  click(rows()[2]);
  click(button('New chat'));
  ok(thread().length === 0 && /Make day 3 more relaxed/.test(taps().join('|')) && taps().length === 4, `a new chat starts empty, with starters for this day (${taps().join(' | ')})`);
  chatAnswer = () => ({ status: 200, body: { say: 'Which part of day 3?', suggestions: [], proposal: null } });
  await say('less walking');
  ok(chatBodies[chatBodies.length - 1].day === 3 && chatBodies[chatBodies.length - 1].messages.length === 1, 'the open day is sent (counted from 1) and the old chat is not');
  ok(JSON.stringify(msgs()) === JSON.stringify(['less walking', 'Which part of day 3?']), 'and nothing of the old chat shows');
  ok(!!d.querySelector('.ip-askai') && /Ask AI/.test(text(d.querySelector('.ip-daybar'))), 'a day has its own Ask AI button');
  click($$('.ip-plus').find((b) => /Add something/.test(text(b))));
  ok(!!$$('.ip-add .ip-askai').length && /Tell the AI what you feel like/.test(text(d.querySelector('.ip-add'))), 'and the + panel offers to ask the AI');
  click($$('.ip-plus').find((b) => /Close/.test(text(b))));

  // the whole history, in a bigger window
  const expand = panel().querySelector('.ip-chat-expand');
  ok(!expand.hidden && /whole conversation/.test(expand.getAttribute('aria-label')) && !!expand.querySelector('svg'), 'the panel has an expand button');
  click(expand);
  const win = d.querySelector('.ip-history');
  ok(!!win && win.getAttribute('role') === 'dialog' && win.getAttribute('aria-modal') === 'true', 'it opens a bigger window');
  const seen = text(win);
  ok(/Make day 2 more chill/.test(seen) && /What kind of relaxing/.test(seen) && /I changed the schedule accordingly/.test(seen) && /I added dinner overlooking the river/.test(seen) && /less walking/.test(seen) && /Which part of day 3/.test(seen), 'with everything that was said, from every chat');
  ok(/Suggested: Swap the first thing for a pool afternoon/.test(seen), 'and what was suggested');
  ok($$('.ip-history-divider', win).length >= 2 && $$('.ip-history-row.is-user', win).length >= 8, 'a line marks where a chat began');
  ok(/Kept on this device/.test(seen) && /marked AI/.test(seen), 'it says where it is kept, and what AI means');
  ok(d.activeElement === win.querySelector('.ip-chat-icon'), 'focus goes into the window');
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok(!d.querySelector('.ip-history') && d.activeElement === expand && !panel().hidden, 'Escape closes the window and goes back to the button, and the panel stays');
  click(expand);
  click(d.querySelector('.ip-history-overlay'));
  ok(!d.querySelector('.ip-history'), 'clicking outside closes it too');

  // when it cannot answer
  for (const [answerWith, expected] of [
    [{ status: 503, body: { detail: { code: 'not_configured', message: '' } } }, /not switched on/],
    [{ status: 429, body: { detail: { code: 'budget', message: 'The itinerary AI has had its messages for today.' } } }, /has had its messages for today/],
    [{ status: 502, body: { detail: { code: 'upstream', message: 'x' } } }, /could not reach the AI/],
    [{ reject: true }, /could not reach the AI/],
  ]) {
    chatAnswer = () => answerWith;
    await say('anything');
    ok(expected.test(msgs().pop()) && !!d.querySelector('.ip-msg.is-error'), `a failure says why in the conversation: ${msgs().pop()}`);
  }
  chatAnswer = () => ({ status: 200, body: { say: 'Back.', suggestions: [], proposal: null } });
  await say('are you there');
  ok(chatBodies[chatBodies.length - 1].messages.every((m) => !/switched on|could not reach/.test(m.text)), 'errors are not sent back to the AI as if it had said them');

  // one question at a time
  chatAnswer = () => ({ status: 200, body: { say: 'Slow answer.', suggestions: [], proposal: null }, delay: 80 });
  const count = chatBodies.length;
  type(bar, 'first'); submit(barForm);
  type(bar, 'second'); submit(barForm);
  await tick(10);
  ok(chatBodies.length === count + 1 && bar.value === 'second' && !!d.querySelector('.ip-thinking'), 'a second message waits for the first answer, and stays in the bar');
  await tick(150);
  ok(!d.querySelector('.ip-thinking') && msgs().includes('Slow answer.') && msgs().length === 2, 'then the answer shows, and only it and the question');
  bar.value = '';

  // closing, leaving and coming back
  click(panel().querySelector('[aria-label="Close the conversation"]'));
  ok(panel().hidden, 'the conversation can be closed');
  click(button('Ask AI', d.querySelector('.ip-daybar')));
  ok(!panel().hidden && msgs().includes('Slow answer.'), 'and opened again with the last of what was said');
  type(bar, ''); bar.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok(panel().hidden, 'Escape closes it too');
  click(button('Ask AI', d.querySelector('.ip-daybar')));
  w.eval(`go('review/itineraries')`);
  await tick();
  ok(panel().hidden && /Ask anything about your trip/.test(bar.placeholder), 'leaving the page closes it and gives the bar its old hint');
  const helperCalls = helperBodies.length;
  const chatCalls = chatBodies.length;
  await say('what is the weather like in May?');
  ok(helperBodies.length === helperCalls + 1 && chatBodies.length === chatCalls, 'elsewhere the bar is the general helper again');
  await open(TRIP);
  ok(!panel().hidden && msgs().includes('Slow answer.') && /Tell the AI what to change/.test(bar.placeholder), 'coming back brings the same conversation');
  await open('sample-Lisbon-Porto-81');
  ok(panel().hidden && /Ask anything about your trip/.test(bar.placeholder) && !d.querySelector('.ip-askai'), 'a trip with no itinerary has no AI buttons, and the bar stays the general helper');
  const helperBefore = helperBodies.length;
  await say('is it cold there in winter?');
  ok(helperBodies.length === helperBefore + 1, 'and answers general questions');
  await open(TRIP);
  click(button('New chat', d.querySelector('.ip-chat')));
  await open('no-such-trip');
  ok(/not in your plans any more/.test(text(page())) && page().querySelector('a').getAttribute('href') === '#review/itineraries', 'a trip that does not exist says so, and the way back');

  // ---- the text box of the bar
  ok(d.querySelectorAll('.ai-bar textarea').length === 7 && d.querySelectorAll('.ai-bar input').length === 0, 'every bar has a text box that can grow: the six on the screens and the floating one');
  await open(TRIP);
  chatAnswer = () => ({ status: 200, body: { say: 'Ok.', suggestions: [], proposal: null } });
  const sentBefore = chatBodies.length;
  type(bar, 'line one');
  const shiftEnter = new w.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
  bar.dispatchEvent(shiftEnter);
  await tick(30);
  ok(!shiftEnter.defaultPrevented && chatBodies.length === sentBefore && bar.value === 'line one', 'Shift+Enter starts a new line and sends nothing');
  const composing = new w.KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
  bar.dispatchEvent(composing);
  await tick(30);
  ok(!composing.defaultPrevented && chatBodies.length === sentBefore, 'Enter that only confirms a word of an input method sends nothing');
  type(bar, 'line one\nline two');
  const enter = new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  bar.dispatchEvent(enter);
  await tick(60);
  ok(enter.defaultPrevented && chatBodies.length === sentBefore + 1 && bar.value === '', 'Enter sends');
  ok(chatBodies[chatBodies.length - 1].messages.pop().text === 'line one line two', 'a message of several lines goes as one');
  let natural = 24;
  Object.defineProperty(bar, 'scrollHeight', { configurable: true, get: () => natural });
  natural = 96; type(bar, 'a\nb\nc\nd');
  ok(bar.style.height === '96px' && bar.style.overflowY === 'hidden', 'the box grows with the lines typed');
  natural = 600; type(bar, 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj');
  ok(parseInt(bar.style.height, 10) <= 160 && parseInt(bar.style.height, 10) >= 100 && bar.style.overflowY === 'auto', `up to a limit, then it scrolls (${bar.style.height})`);
  natural = 24; bar.value = ''; submit(barForm);
  await tick(30);
  ok(parseInt(bar.style.height, 10) <= 40, 'and after sending it is one line again');
  await tick(60);
  bar.value = '';

  // ---- what is said is kept on the device (not for the example trips, not in the account)
  ok(!('detour.itinchat' in w.eval('SYNC_KEYS')) && /detour\.itinchat/.test(w.eval('authForget.toString()')), 'not synced to the account, and forgotten when someone signs out');
  w.eval(`ipChatLog('real-trip', 'user', 'hello'); ipChatLog('real-trip', 'assistant', 'hi'); ipChatLog('real-trip', 'divider', ''); ipChatLog('real-trip', 'divider', '')`);
  const kept = JSON.parse(w.localStorage.getItem('detour.itinchat'));
  ok(kept['real-trip'].length === 3 && kept['real-trip'][0].text === 'hello' && kept['real-trip'][2].role === 'divider', 'a trip of the person\'s own has its chat kept (one line between chats, not two)');
  w.eval(`for (let n = 0; n < 320; n++) ipChatLog('real-trip', 'user', 'm' + n)`);
  ok(JSON.parse(w.localStorage.getItem('detour.itinchat'))['real-trip'].length === 300, 'at most 300 lines per trip');
  w.eval(`for (let n = 0; n < 35; n++) ipChatLog('t' + n, 'user', 'x')`);
  const trips = Object.keys(JSON.parse(w.localStorage.getItem('detour.itinchat')));
  ok(trips.length === 30 && trips.includes('t34') && !trips.includes('t0'), `and at most 30 trips, the oldest let go (${trips.length})`);
  w.localStorage.removeItem('detour.itinchat');
  w.eval(`ipChatSampleLog.clear()`);

  // ---- changing a place by hand: the pencil
  const fresh = () => w.eval(`itinPut(${JSON.stringify({ ...sample.doc_two, id: TRIP })}, true)`);
  fresh();
  await open(TRIP);
  click(rows()[1]);
  const pencil = d.querySelector('.ip-it .ip-pencil');
  ok(!!pencil && /^Edit /.test(pencil.getAttribute('aria-label')) && pencil.previousElementSibling.tagName === 'H3' && pencil.parentNode.classList.contains('ip-name-row'), 'a pencil sits next to the name of each place');
  ok(!d.querySelector('.ip-itemedit') && pencil.getAttribute('aria-expanded') === 'false', 'its editor is closed until it is wanted');
  click(pencil);
  const editor = d.querySelector('.ip-itemedit');
  const nameBox = editor.querySelector('input[name="name"]');
  ok(!!editor && nameBox.value === 'Museum Island' && !!editor.querySelector('select[name="when"]') && !!editor.querySelector('input[name="note"]') && !!button('Save', editor) && !!button('Ask the AI instead', editor), 'it opens an editor with the place\'s details, Save and "Ask the AI instead"');
  type(nameBox, '');
  submit(editor);
  ok(doc().days[1].items[0].name === 'Museum Island' && !!d.querySelector('.ip-itemedit'), 'a place cannot be left without a name');
  type(nameBox, 'Museum Island by boat');
  type(editor.querySelector('input[name="note"]'), 'Take the morning boat');
  editor.querySelector('select[name="when"]').value = 'Morning';
  type(editor.querySelector('input[name="hours"]'), '4');
  submit(editor);
  const edited = doc().days[1].items.find((i) => i.name === 'Museum Island by boat');
  ok(!!edited && edited.note === 'Take the morning boat' && edited.when === 'Morning' && edited.hours === 4 && edited.source === 'manual' && edited.ai === false, 'Save keeps what was typed, as the person\'s own');
  ok(doc().days[1].title === 'Museum Island by boat' && !d.querySelector('.ip-itemedit'), 'the day\'s title follows the new name, and the editor closes');
  click(d.querySelector('.ip-it .ip-pencil'));
  click(button('Cancel', d.querySelector('.ip-itemedit')));
  ok(!d.querySelector('.ip-itemedit'), 'Cancel closes it');
  click(d.querySelector('.ip-it .ip-pencil'));
  click(button('Ask the AI instead', d.querySelector('.ip-itemedit')));
  ok(!d.querySelector('.ip-itemedit') && /^About "Museum Island by boat": $/.test(bar.value) && d.activeElement === bar && !panel().hidden, 'or "Ask the AI instead" puts the start of a request in the bar');
  bar.value = '';
  bar.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  // ---- a day is titled after its place: taking the place away renames the day
  fresh();
  const titleOf = (n) => doc().days[n].title;
  const day3 = doc().days[2];
  ok(day3.title === 'Potsdam and Sanssouci' && day3.items.length === 1, 'the example has a day named after its only place');
  const goneDay = w.eval(`itinRemoveItem(itinGet(${JSON.stringify(TRIP)}), 2, ${JSON.stringify(day3.items[0].id)})`);
  ok(goneDay.days[2].title === 'Free day', 'taking it away leaves a free day, not a day named after a place that is gone');
  const day2 = doc().days[1];
  const moved = w.eval(`itinMoveToDay(itinGet(${JSON.stringify(TRIP)}), 1, ${JSON.stringify(day2.items[0].id)}, 2)`);
  ok(moved.days[1].title === day2.items[1].name && moved.days[2].title === 'Potsdam and Sanssouci', 'moving it to another day gives its old day the next place\'s name');
  const byAi = w.eval(`itinAiApply(itinGet(${JSON.stringify(TRIP)}), [{ op: 'remove', id: ${JSON.stringify(day2.items[0].id)}, name: 'x', day: 2 }]).doc`);
  ok(byAi.days[1].title === day2.items[1].name, 'the same when the AI takes it out');
  const kept2 = w.eval(`itinAiApply(itinGet(${JSON.stringify(TRIP)}), [{ op: 'remove', id: ${JSON.stringify(day2.items[0].id)}, name: 'x', day: 2 }, { op: 'title', day: 2, title: 'Slow museum-free day' }]).doc`);
  ok(kept2.days[1].title === 'Slow museum-free day', 'unless the AI gave the day a title of its own');
  ok(titleOf(0) === 'Arrive in Berlin' && w.eval(`itinRemoveItem(itinGet(${JSON.stringify(TRIP)}), 0, ${JSON.stringify(doc().days[0].items[0].id)})`).days[0].title === 'Arrive in Berlin', 'a title that is not a place\'s name stays');
  await open(TRIP);
  if (button('All days')) click(button('All days'));
  click(rows()[2]);
  click($$('button').find((b) => /Edit day/.test(text(b))));
  click(d.querySelector('.ip-tools [data-act="remove"]'));
  ok(titleOf(2) === 'Free day', 'in the page too');
  click(button('Undo', d.querySelector('.itinerary-view')));
  ok(titleOf(2) === 'Potsdam and Sanssouci', 'and Undo brings the title back');
  click(button('All days'));

  // ---- Good to know and Food and markets: the person's own
  fresh();
  await open(TRIP);
  if (button('All days')) click(button('All days'));
  const tipsBefore = doc().tips.length;
  const tipForm = d.querySelector('.ip-tipform');
  ok(!!tipForm && !!tipForm.querySelector('input[type="text"]') && !!button('Add', tipForm), 'Good to know has a place to add your own');
  type(tipForm.querySelector('input[type="text"]'), '   ');
  submit(tipForm);
  ok(doc().tips.length === tipsBefore, 'an empty tip is not added');
  type(tipForm.querySelector('input[type="text"]'), 'Buy the metro card <b>at the airport</b>');
  submit(tipForm);
  const ownTip = doc().tips[doc().tips.length - 1];
  ok(doc().tips.length === tipsBefore + 1 && ownTip.text === 'Buy the metro card at the airport' && ownTip.ai === false && ownTip.stop === 'Berlin', 'a tip is added as the person\'s own, as plain text');
  const tipRow = $$('.ip-tips li').find((li) => /metro card/.test(text(li)));
  ok(!!tipRow && !tipRow.querySelector('.ip-ai') && /Berlin/.test(text(tipRow.querySelector('strong'))), 'it shows with its city and no AI mark');
  const aiTip = $$('.ip-tips li').find((li) => li.querySelector('.ip-ai'));
  ok(!aiTip || (aiTip.children.length === 3 && aiTip.children[1].classList.contains('ip-tip-text') && aiTip.children[2].classList.contains('ip-tip-side') && aiTip.children[2].contains(aiTip.querySelector('.ip-ai'))), 'the AI mark of a tip is a small badge beside the text, not a block of its own');
  click(button('Remove', tipRow));
  ok(doc().tips.length === tipsBefore && !$$('.ip-tips li').some((li) => /metro card/.test(text(li))), 'a tip can be removed');
  const foodForm = d.querySelector('.ip-foodform');
  const poolOf = (stop) => (doc().pool[stop] || []).map((p) => p.name);
  ok(!!foodForm && !!foodForm.querySelector('select[aria-label="Food or market"]'), 'Food and markets has a place to add your own too');
  type(foodForm.querySelector('input[type="text"]'), 'Cafe Anna Blume');
  submit(foodForm);
  ok(poolOf('Berlin').includes('Cafe Anna Blume') && doc().pool.Berlin.find((p) => p.name === 'Cafe Anna Blume').kind === 'food' && $$('.ip-food li').some((li) => /Cafe Anna Blume/.test(text(li))), 'a place to eat is added to the city\'s list and shows');
  type(d.querySelector('.ip-foodform input[type="text"]'), 'cafe anna blume');
  submit(d.querySelector('.ip-foodform'));
  ok(poolOf('Berlin').filter((n) => /anna blume/i.test(n)).length === 1, 'the same place is not added twice');
  type(d.querySelector('.ip-foodform input[type="text"]'), 'Markt am Maybachufer');
  d.querySelector('.ip-foodform select[aria-label="Food or market"]').value = 'market';
  submit(d.querySelector('.ip-foodform'));
  ok(doc().pool.Berlin.find((p) => p.name === 'Markt am Maybachufer').kind === 'market', 'and a market');
  click($$('.ip-food li').find((li) => /Cafe Anna Blume/.test(text(li))).querySelector('.ip-x'));
  ok(!poolOf('Berlin').includes('Cafe Anna Blume') && !$$('.ip-food li').some((li) => /Cafe Anna Blume/.test(text(li))), 'one that has not been planned for a day can be taken off the list');
  const plannedFood = doc().days[0].items.find((i) => i.kind === 'food').name;
  ok(w.eval(`itinAddFood(itinGet(${JSON.stringify(TRIP)}), 'Berlin', ${JSON.stringify(plannedFood)}, 'food')`) === null, 'a place that is already planned for a day cannot be added to the list');
  ok(w.eval(`itinAddTip(itinGet(${JSON.stringify(TRIP)}), 'Atlantis', 'x')`) === null && w.eval(`(() => { let d = itinGet(${JSON.stringify(TRIP)}); for (let n = 0; n < 40; n++) { d = itinAddTip(d, 'Berlin', 'tip ' + n) || d; } return d.tips.length; })()`) === 24, 'a tip needs one of the trip\'s cities, and there is room for 24');

  // ---- Explore itinerary: a saved itinerary opens on its page; otherwise the pop-up, which can be accepted
  fresh();
  w.eval(`go('review/itineraries')`);
  await tick();
  const LISBON = 'sample-Lisbon-Porto-81';
  const exploreSaved = w.eval(`itineraryButton({ tripId: ${JSON.stringify(TRIP)}, stops: ['Berlin'], nights: 3 })`);
  d.body.appendChild(exploreSaved);
  click(exploreSaved);
  await tick();
  ok(w.location.hash === `#itinerary/${TRIP}` && !d.querySelector('.itin-overlay') && !!d.querySelector('.ip-days'), 'for a trip that has an itinerary the button takes you to it, not to a pop-up');
  w.eval(`go('review/itineraries')`);
  await tick();
  ok(w.eval(`itinGet(${JSON.stringify(LISBON)})`) === null, 'the other trip has none yet');
  popupAsked.length = 0;
  asked.length = 0;
  const exploreNew = w.eval(`itineraryButton(() => { const item = allTrips().find((t) => t.id === ${JSON.stringify(LISBON)}); return { tripId: item.id, stops: item.trip.stops, nights: item.nights, stopNights: itinStopNights(item.trip), from: item.trip.dates && item.trip.dates.from }; })`);
  d.body.appendChild(exploreNew);
  click(exploreNew);
  await tick(120);
  ok(!!d.querySelector('.itin-overlay') && popupAsked.length === 1 && w.location.hash === '#review/itineraries', 'without one it opens the pop-up idea');
  const accept = button('Accept itinerary', d.querySelector('.itin'));
  ok(!!accept && /edit it/.test(text(d.querySelector('.itin-accept'))) && d.querySelector('.itin').classList.contains('has-accept') && d.querySelector('.itin').lastElementChild === d.querySelector('.itin-accept'), 'with an "Accept itinerary" button at the bottom');
  ok(w.eval(`itinGet(${JSON.stringify(LISBON)})`) === null && asked.length === 0, 'nothing is saved until it is pressed');
  answer = () => ({ status: 503, body: { detail: 'The writing service is busy.' }, delay: 0 });
  click(accept);
  await tick(60);
  ok(w.location.hash === '#review/itineraries' && !!d.querySelector('.itin-overlay') && /busy/.test(text(d.querySelector('.itin-accept'))) && !accept.disabled && accept.textContent === 'Accept itinerary', 'if it cannot be saved it says why and can be pressed again');
  answer = (body) => ({ status: 200, body: { ...sample.doc_two, id: body.trip_id }, delay: 40 });
  click(accept);
  ok(accept.disabled && accept.textContent === 'Saving…', 'while it saves the button cannot be pressed twice');
  await tick(200);
  const accepted = w.eval(`itinGet(${JSON.stringify(LISBON)})`);
  ok(!!accepted && accepted.days.length === sample.doc_two.days.length && w.location.hash === `#itinerary/${LISBON}` && !d.querySelector('.itin-overlay') && rows().length === accepted.days.length, 'Accept saves it as an itinerary and goes to its page, ready to edit');
  ok(w.localStorage.getItem('detour.itineraries') === null, 'an example trip is still only kept in memory');
  w.eval(`go('review/itineraries')`);
  await tick();
  click(exploreNew);
  await tick();
  ok(w.location.hash === `#itinerary/${LISBON}` && !d.querySelector('.itin-overlay'), 'and from then on the button opens the saved one');
  w.eval(`go('review/itineraries')`);
  await tick();
  w.eval(`openItinerary({ stops: ['Berlin', 'Prague'], nights: 5 })`);
  await tick(120);
  ok(!!d.querySelector('.itin-overlay') && !d.querySelector('.itin-accept') && !d.querySelector('.itin.has-accept'), 'a destination that is not one of your trips has no Accept button');
  w.eval('closeItinerary()');
  answer = (body) => ({ status: 200, body: { ...sample.doc_two, id: body.trip_id }, delay: 0 });
  await open(TRIP);
  fresh();

  // ---- an itinerary that fails
  asked.length = 0;
  answer = () => ({ status: 503, body: { detail: 'The writing service is busy.' }, delay: 0 });
  await open('sample-Marrakech-60');
  click(button('Create the itinerary'));
  await tick(100);
  ok(/Try again/.test(text(page())) && !!d.querySelector('.ip-problem[role="alert"]'), 'a failed attempt shows what went wrong and offers Try again');
  answer = (body) => ({ status: 200, body: { ...sample.doc_solo, id: body.trip_id }, delay: 60 });
  click(button('Try again'));
  ok(!!d.querySelector('.ip-loading') && !button('Try again') && !button('Create the itinerary'), 'while it writes there is no button to press a second time');
  await tick(200);
  ok(asked.length === 2, `one more request, not two (${asked.length})`);
  ok(rows().length === sample.doc_solo.days.length, 'and the new itinerary shows');

  // ---- the footnote, and the rest is gone
  ok(!/An idea built from|not a booked plan|claude-haiku|have not been checked by a person\. Check that a place is open before you plan around it\. [A-Z]/.test(page().textContent), 'the long note is nowhere on the page');
  ok(errors.length === 0, `no script errors ${errors.length ? JSON.stringify(errors.slice(0, 3)) : ''}`);
  w.close();
  process.exit(process.exitCode || 0);
}).catch((e) => { console.error('crashed:', e); process.exit(2); });
