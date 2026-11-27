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
const fetched = [];        // other API urls
const looked = [];         // look-ups at the map service: { q, viewbox }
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
  looked.push({ q, viewbox: params.get('viewbox'), bounded: params.get('bounded') });
  const [left, top, right, bottom] = params.get('viewbox').split(',').map(Number);
  if (/Nowhere/.test(q)) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) });
  let h = 0;
  for (const ch of q.split(',')[0]) h = (h * 31 + ch.codePointAt(0)) % 1000;
  const lat = (top + bottom) / 2 + ((h % 21) - 10) * 0.002;
  const lon = (left + right) / 2 + (((h >> 2) % 21) - 10) * 0.002;
  if (/Faraway/.test(q)) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([{ lat: String(lat + 3), lon: String(lon), display_name: 'Far' }]) });
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([{ lat: String(lat), lon: String(lon), display_name: 'Here' }]) });
}

function leaflet() {
  const group = () => { const g = { items: [], addTo() { return g; }, clearLayers() { g.items.length = 0; } }; groups.push(g); return g; };
  return {
    map: () => {
      const m = { fits: [], views: [], removed: false, setView(...a) { m.views.push(a); return m; }, fitBounds(b) { m.fits.push(b); }, invalidateSize() {}, remove() { m.removed = true; } };
      maps.push(m);
      return m;
    },
    tileLayer: () => ({ addTo() { return this; } }),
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
      if (u.host === 'nominatim.openstreetmap.org') return geocode(u.searchParams);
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
  click(d.querySelector('[data-show="map"]'));
  await tick(30);
  ok(maps.length === 1 && d.querySelector('.ip-media').classList.contains('is-map') && !d.querySelector('.ip-map').hidden, 'the photo turns into a map');
  await tick(400);
  const pinned = (kind) => doc().days.reduce((n, day) => n + day.items.filter((i) => !['travel', 'free', 'note', 'stay', 'flight'].includes(i.kind) && Number.isFinite(i.lat)).length, 0);
  ok(looked.length > 0 && looked.every((l) => l.bounded === '1' && /^-?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+$/.test(l.viewbox)), `places with no position were looked up, inside the city's area (${looked.length})`);
  ok(looked.every((l) => /, (Berlin|Prague)/.test(l.q)), 'each search names the city');
  ok(/places on the map/.test(text(d.querySelector('.ip-status'))), `it says how many are on the map: ${text(d.querySelector('.ip-status'))}`);
  const pins = groups[draws].items;
  ok(pins.length > 3 && pins.length === pinned(), `a pin for each place found (${pins.length})`);
  ok(pins.every((p) => /^\d+$/.test(p.o.icon.html.replace(/<[^>]+>/g, ''))), 'numbered by day on the overview');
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
  const bar = d.querySelector('.helper-float input');
  const barForm = d.querySelector('.helper-float form');
  const panel = () => d.querySelector('.ip-chat');
  const thread = () => $$('.ip-chat-thread > *').map((n) => text(n));
  const taps = () => $$('.ip-chat-chips .ip-chip').map((b) => text(b));
  const say = async (t, wait = 40) => { type(bar, t); submit(barForm); await tick(wait); };
  const proposalFor = (id, name) => ({ say: 'Here is a calmer day 2.', suggestions: [], proposal: { summary: 'Swap the first thing for a pool afternoon', ops: [
    { op: 'remove', id, name, day: 2 },
    { op: 'add', day: 2, item: { name: 'Pool afternoon', kind: 'relax', area: '', hours: 3, note: '', when: 'Afternoon', source: 'ai', ai: true } },
    { op: 'title', day: 2, title: 'A slow day' }] } });
  ok(!!bar && /Tell the AI what to change/.test(bar.placeholder), 'on an itinerary the bar says it changes the itinerary');
  ok(!panel() || panel().hidden, 'the conversation is closed until it is wanted');
  ok(!!button('Change it with AI'), 'the overview has a button for it');
  click(button('Change it with AI'));
  ok(!panel().hidden && /Nothing changes until you press Apply/.test(text(panel())) && /marked AI/.test(text(panel())), 'it opens with what to expect');
  ok(taps().length === 3 && /relaxed/.test(taps()[0]), `with things to tap to begin (${taps().join(' | ')})`);
  chatAnswer = () => ({ status: 200, body: { say: 'What kind of relaxing do you mean?', suggestions: ['A pool', 'Slow cafés', 'Just rest'], proposal: null } });
  await say('Make day 2 more chill');
  ok(chatBodies.length === 1 && helperBodies.length === 0, 'what is typed goes to the itinerary AI, not to the general helper');
  const sent = chatBodies[0];
  ok(sent.document.id === TRIP && sent.document.days.length === doc().days.length && sent.messages.length === 1 && sent.messages[0].role === 'user' && sent.messages[0].text === 'Make day 2 more chill' && !('day' in sent), `it sends the itinerary and what was said (none open: no day)`);
  ok(bar.value === '' && thread().length >= 2 && thread().includes('Make day 2 more chill') && thread().includes('What kind of relaxing do you mean?'), 'both sides show in the conversation');
  ok(JSON.stringify(taps()) === JSON.stringify(['A pool', 'Slow cafés', 'Just rest']), 'a question comes with answers to tap');
  const firstId = doc().days[1].items[0].id;
  const firstName = doc().days[1].items[0].name;
  const dayTitle = doc().days[1].title;
  chatAnswer = () => ({ status: 200, body: proposalFor(firstId, firstName) });
  click($$('.ip-chat-chips .ip-chip')[0]);
  await tick(40);
  ok(chatBodies.length === 2 && chatBodies[1].messages.map((m) => m.role).join() === 'user,assistant,user' && chatBodies[1].messages[2].text === 'A pool' && chatBodies[1].messages[1].text === 'What kind of relaxing do you mean?', 'a tap answers, and the whole conversation goes with it');
  const card = d.querySelector('.ip-proposal');
  ok(!!card && $$('.ip-op', card).length === 3 && text(card.querySelector('h4')) === 'Swap the first thing for a pool afternoon', 'the proposal is a card with each change on its own line');
  ok(text($$('.ip-op', card)[0]) === `Remove ${firstName}Day 2` && /^Add Pool afternoonDay 2 · Afternoon/.test(text($$('.ip-op', card)[1])) && /Rename day 2"A slow day"/.test(text($$('.ip-op', card)[2])), `the lines say what changes (${$$('.ip-op', card).map(text).join(' / ')})`);
  ok(!!$$('.ip-op', card)[1].querySelector('.ip-ai'), 'a place the AI made up is marked AI');
  ok(doc().days[1].items.some((i) => i.id === firstId) && !!button('Apply changes', card) && !!button('Not now', card), 'nothing has changed yet: Apply or Not now');
  ok(taps().length === 0, 'and no taps while a proposal waits');
  const revBefore = doc().rev;
  click(button('Apply changes', card));
  const after = doc();
  ok(!after.days[1].items.some((i) => i.id === firstId) && after.days[1].title === 'A slow day', 'Apply makes the changes');
  const pool = after.days[1].items.find((i) => i.name === 'Pool afternoon');
  ok(!!pool && pool.kind === 'relax' && pool.source === 'ai' && pool.ai === true && pool.when === 'Afternoon', 'a new place is kept as the AI\'s and marked');
  ok(/A slow day/.test(text(rows()[1])), 'the page shows it at once');
  ok(/Applied\./.test(text(d.querySelector('.ip-proposal'))) && !!button('Undo', d.querySelector('.ip-proposal')) && !button('Apply changes'), 'the card says applied and offers Undo');
  ok(w.localStorage.getItem('detour.itineraries') === null, 'an example trip is still only kept in memory');
  click(rows()[1]);
  const poolRow = $$('.ip-it').find((li) => /Pool afternoon/.test(text(li)));
  ok(!!poolRow && !!poolRow.querySelector('.ip-ai') && /Rest/.test(text(poolRow)) && !!$$('a', poolRow).find((a) => /Maps/.test(text(a))) && poolRow.querySelector('.ip-dot').textContent === '', 'in the day it shows its AI mark, a Maps search and no pin number');
  click(button('All days'));
  click(button('Undo', d.querySelector('.ip-proposal')));
  const undone = doc();
  ok(undone.days[1].items.some((i) => i.id === firstId) && !undone.days[1].items.some((i) => i.name === 'Pool afternoon') && undone.days[1].title === dayTitle, 'Undo puts everything back');
  ok(undone.rev > after.rev && after.rev > revBefore, 'and the version number only goes up');
  ok(/Applied, then undone\./.test(text(d.querySelector('.ip-proposal'))) && !button('Undo', d.querySelector('.ip-proposal')), 'with nothing left to undo');

  // what the AI is told about a proposal that was applied, and one that was not
  chatAnswer = () => ({ status: 200, body: proposalFor(firstId, firstName) });
  await say('try again');
  click(button('Not now', d.querySelector('.ip-proposal:last-of-type') || d));
  ok(/Not applied\./.test(text($$('.ip-proposal').pop())) && doc().days[1].items.some((i) => i.id === firstId), 'Not now leaves it alone');
  chatAnswer = () => ({ status: 200, body: { say: 'What would you like instead?', suggestions: [], proposal: null } });
  await say('hmm no');
  const told = chatBodies[chatBodies.length - 1].messages.map((m) => m.text).join('\n');
  ok(/\[Proposal: Swap the first thing for a pool afternoon\. The person applied it, then undid it\.\]/.test(told) && /The person did not apply it\./.test(told), 'the AI hears what happened to each proposal');

  // a proposal made before a hand edit is not applied on top of it
  chatAnswer = () => ({ status: 200, body: proposalFor(firstId, firstName) });
  await say('and once more');
  w.eval(`itinPut(itinGet(${JSON.stringify(TRIP)}), true)`);
  w.eval('ipChatRender()');
  ok(/changed since/.test(text($$('.ip-proposal').pop())) && !button('Apply changes'), 'if the itinerary changed meanwhile, it asks to ask again instead of applying');
  chatAnswer = () => ({ status: 200, body: { say: 'A newer idea.', suggestions: [], proposal: { summary: 'Only a new title', ops: [{ op: 'title', day: 2, title: 'Newer' }] } } });
  await say('another way');
  ok(/Replaced by a newer/.test(text($$('.ip-proposal')[$$('.ip-proposal').length - 2])) && $$('.ip-proposal').length >= 2 && !!button('Apply changes'), 'a newer proposal replaces the older one that was waiting');

  // an operation that no longer fits is skipped, the rest applied, and it says so
  chatAnswer = () => ({ status: 200, body: { say: 'Done.', suggestions: [], proposal: { summary: 'Two changes', ops: [{ op: 'remove', id: 'i_ghost000', name: 'Nothing', day: 1 }, { op: 'title', day: 3, title: 'Third day' }] } } });
  await say('two things');
  click(button('Apply changes'));
  ok(doc().days[2].title === 'Third day' && /except 1 that no longer fit/.test(text($$('.ip-proposal').pop())), 'one that no longer fits is skipped, and it says so');

  // the day on screen goes along, and the starters follow it
  click(rows()[2]);
  ok(/Day 3 changes|Make day 3 more relaxed/.test(taps().join('|')) || taps().length === 0, 'a day opens');
  click(button('New chat'));
  ok(thread().length === 1 && /Make day 3 more relaxed/.test(taps().join('|')) && taps().length === 4, `a new chat starts over, with starters for this day (${taps().join(' | ')})`);
  chatAnswer = () => ({ status: 200, body: { say: 'Which part of day 3?', suggestions: [], proposal: null } });
  await say('less walking');
  ok(chatBodies[chatBodies.length - 1].day === 3 && chatBodies[chatBodies.length - 1].messages.length === 1, 'the open day is sent (counted from 1) and the old chat is gone');
  ok(!!d.querySelector('.ip-askai') && /Ask AI/.test(text(d.querySelector('.ip-daybar'))), 'a day has its own Ask AI button');
  click($$('.ip-plus').find((b) => /Add something/.test(text(b))));
  ok(!!$$('.ip-add .ip-askai').length && /Tell the AI what you feel like/.test(text(d.querySelector('.ip-add'))), 'and the + panel offers to ask the AI');
  click($$('.ip-plus').find((b) => /Close/.test(text(b))));

  // when it cannot answer
  for (const [answerWith, expected] of [
    [{ status: 503, body: { detail: { code: 'not_configured', message: '' } } }, /not switched on/],
    [{ status: 429, body: { detail: { code: 'budget', message: 'The itinerary AI has had its messages for today.' } } }, /has had its messages for today/],
    [{ status: 502, body: { detail: { code: 'upstream', message: 'x' } } }, /could not reach the AI/],
    [{ reject: true }, /could not reach the AI/],
  ]) {
    chatAnswer = () => answerWith;
    await say('anything');
    ok(expected.test(thread().pop()) && !!d.querySelector('.ip-msg.is-error'), `a failure says why in the conversation: ${thread().pop()}`);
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
  ok(!d.querySelector('.ip-thinking') && thread().includes('Slow answer.'), 'then the answer shows');

  // closing, leaving and coming back
  click(d.querySelector('.ip-chat-close'));
  ok(panel().hidden, 'the conversation can be closed');
  click(button('Ask AI', d.querySelector('.ip-daybar')));
  ok(!panel().hidden && thread().includes('Slow answer.'), 'and opened again with what was said');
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
  ok(!panel().hidden && thread().includes('Slow answer.') && /Tell the AI what to change/.test(bar.placeholder), 'coming back brings the same conversation');
  await open('sample-Lisbon-Porto-81');
  ok(panel().hidden && /Ask anything about your trip/.test(bar.placeholder) && !d.querySelector('.ip-askai'), 'a trip with no itinerary has no AI buttons, and the bar stays the general helper');
  const helperBefore = helperBodies.length;
  await say('is it cold there in winter?');
  ok(helperBodies.length === helperBefore + 1, 'and answers general questions');
  await open(TRIP);
  click(button('New chat', d.querySelector('.ip-chat')));
  await open('no-such-trip');
  ok(/not in your plans any more/.test(text(page())) && page().querySelector('a').getAttribute('href') === '#review/itineraries', 'a trip that does not exist says so, and the way back');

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
