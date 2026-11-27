// Renders the real page in jsdom and checks the pictures that appear when a place on a day is pointed at or pressed (workspace-peek.js, pictures.js).
// Started from check_workspace.js (the same fake network, map and storage); Wikipedia is faked too.
// Needs: npm i jsdom, python -m tools.itinerary_sample > /tmp/itin.json, then  JSDOM=... node tools/check_itinerary_peek.js /tmp/itin.json
// (the original header follows) Renders the real page in jsdom and drives the itinerary page (#itinerary/<trip id>) and the list of trips. Needs: npm i jsdom (anywhere), then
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
    { name: 'Nile View Inn', type: 'hotel', stars: 4, rating: 4.4, reviews: 1500, per_night: 85, total: 255, currency: 'EUR', lat: 52.5, lon: 13.4, maps_url: 'https://www.google.com/maps/search/?api=1&query=Nile%20View%20Inn',
      images: ['https://lh3.googleusercontent.com/one=s287', 'https://lh3.googleusercontent.com/two=s287', 'https://lh3.googleusercontent.com/three=s287'], location_rating: 4.3,
      aspects: [{ name: 'Rooms', mentioned: 300, good: 80 }, { name: 'Location', mentioned: 100, good: 50 }], amenities: ['Pool', 'Spa'], nearby: [{ name: 'Tahrir Square', trip: '8 min walking' }], website: 'https://nileview.example/' },
    { name: 'Downtown flat', type: 'vacation rental', stars: null, rating: null, reviews: null, per_night: null, total: null, currency: 'EUR', lat: null, lon: null, maps_url: 'https://www.google.com/maps/search/?api=1&query=Downtown%20flat', images: [], location_rating: null, aspects: [], amenities: [], nearby: [], website: null },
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


const wikiAsked = [];      // every Wikipedia address the page asked for
const IMG = (n) => ({ type: 'image', title: `File:Pic${n}.jpg`, srcset: [{ src: `//upload.wikimedia.org/small${n}.jpg`, scale: '1x' }, { src: `//upload.wikimedia.org/big${n}.jpg`, scale: '2x' }] });
function wikipedia(u) {
  wikiAsked.push(u.pathname + u.search);
  const reply = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  if (u.pathname === '/w/api.php') {
    const q = u.searchParams.get('srsearch') || '';
    const hits = /Brandenburg/.test(q) ? [{ title: 'Brandenburg Gate' }, { title: 'Reichstag building' }] : /Museum Island/.test(q) ? [{ title: 'Museum Island' }] : /Sanssouci/.test(q) ? [{ title: 'Berlin Wall' }] : [];
    return reply({ query: { search: hits } });
  }
  if (u.pathname.startsWith('/api/rest_v1/page/media-list/')) {
    const title = decodeURIComponent(u.pathname.split('/').pop());
    const items = { Brandenburg_Gate: [1, 2, 3], Museum_Island: [4], Berlin: [5, 6] }[title] || [];
    return reply({ items: items.map(IMG) });
  }
  if (u.pathname.startsWith('/api/rest_v1/page/summary/')) return reply({ thumbnail: { source: 'https://upload.wikimedia.org/thumb.jpg' } });
  return Promise.reject(new Error('no such wikipedia address'));
}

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
      if (u.hostname === 'en.wikipedia.org') return wikipedia(u);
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
  const fire = (node, type) => node.dispatchEvent(new w.MouseEvent(type, { bubbles: false, cancelable: true }));
  const button = (label, root = d) => $$('button', root).find((b) => text(b) === label);
  const TRIP = 'sample-Tbilisi-25';
  const peek = () => d.querySelector('.ip-peek');
  const item = (name) => $$('.ip-it').find((li) => text(li.querySelector('h3')).startsWith(name));
  w.eval('ITIN_PAUSE = 4');
  ok(errors.length === 0, `no script errors while the page loads ${errors.length ? JSON.stringify(errors.slice(0, 2)) : ''}`);

  // the helper that finds pictures: a page counts when it is about the place named
  ok(w.eval(`picMatches('Brandenburg Gate', 'Brandenburg Gate')`) === true && w.eval(`picMatches('Museum Island', 'Museum Island, Berlin')`) === true, 'a page title that is the name matches');
  ok(w.eval(`picMatches('Potsdam and Sanssouci', 'Berlin Wall')`) === false && w.eval(`picMatches('Lunch at the market', 'Lunch box')`) === false, 'a title about something else does not');

  w.eval(`go('itinerary/${TRIP}')`);
  await tick();
  click(button('Create the itinerary'));
  await tick(150);
  ok($$('.ip-dayrow').length > 2, 'the itinerary is made');
  ok(!!peek() && peek().hidden && !d.querySelector('.ip-media').classList.contains('is-peek'), 'the card for pictures is there and hidden until a place is pointed at');

  // the overview: pointing at a place line shows its pictures
  const line = $$('.ip-pl').find((l) => /Brandenburg/.test(text(l)));
  ok(!!line && line.classList.contains('has-peek'), 'a place on the overview can be pointed at');
  fire(line, 'mouseenter');
  await tick(60);
  ok(peek().hidden, 'a mouse only passing by shows nothing yet');
  await tick(250);
  ok(!peek().hidden && d.querySelector('.ip-media').classList.contains('is-peek') && /Brandenburg Gate and the Reichstag dome/.test(text(peek().querySelector('.ip-peek-name'))), 'pointing at it shows the card with its name');
  ok(/Pictures from Wikipedia: Brandenburg Gate/.test(text(peek().querySelector('.ip-peek-note'))), 'and says where the pictures come from');
  ok(peek().querySelector('.ip-peek-main').style.backgroundImage.includes('upload.wikimedia.org/big1.jpg') && $$('.ip-peek-thumb').length === 3 && /1\/3/.test(text(peek().querySelector('.ip-peek-count'))), 'the first picture is large and there are three little ones');
  click(peek().querySelector('.ip-peek-step.is-next'));
  ok(peek().querySelector('.ip-peek-main').style.backgroundImage.includes('big2.jpg') && /2\/3/.test(text(peek().querySelector('.ip-peek-count'))), 'the arrow moves to the next picture');
  fire(line, 'mouseleave');
  await tick(300);
  ok(peek().hidden && !d.querySelector('.ip-media').classList.contains('is-peek'), 'taking the mouse away puts the photo or map back');

  // a day: pointing and pressing
  click($$('.ip-dayrow')[1]);
  await tick(80);
  const museum = item('Museum Island');
  ok(!!museum && museum.classList.contains('has-peek'), 'a place on a day can be pointed at');
  fire(museum, 'mouseenter');
  await tick(280);
  ok(!peek().hidden && /Museum Island/.test(text(peek().querySelector('.ip-peek-name'))) && $$('.ip-peek-thumb').length === 1 && !text(peek().querySelector('.ip-peek-count')), 'pointing shows its picture (one picture: no count)');
  ok(peek().querySelector('.ip-peek-step.is-next').hidden, 'and no arrows');
  click(museum.querySelector('h3'));
  fire(museum, 'mouseleave');
  await tick(300);
  ok(!peek().hidden && peek().classList.contains('is-pinned') && museum.classList.contains('is-peeked'), 'pressing it keeps the pictures after the mouse has gone');
  fire(item('Memorial'), 'mouseenter');
  await tick(280);
  ok(/Museum Island/.test(text(peek().querySelector('.ip-peek-name'))), 'pointing at another place does not take a pressed one away');
  click(item('Memorial').querySelector('h3'));
  await tick(200);
  ok(/Memorial to the Murdered Jews of Europe/.test(text(peek().querySelector('.ip-peek-name'))) && !museum.classList.contains('is-peeked') && item('Memorial').classList.contains('is-peeked'), 'pressing another place switches to it');
  ok(/No page about this place was found, so these are pictures of Berlin/.test(text(peek().querySelector('.ip-peek-note'))) && $$('.ip-peek-thumb').length === 2, 'when no page fits, it says so and shows the town\'s pictures');
  click(item('Memorial').querySelector('.ip-pencil'));
  ok(peek().classList.contains('is-pinned') && /Memorial/.test(text(peek().querySelector('.ip-peek-name'))), 'pressing a button inside the place does its own job and leaves the pictures');
  click(peek().querySelector('.ip-peek-close'));
  ok(peek().hidden && !d.querySelector('.ip-it.is-peeked'), 'the cross closes it');

  // the other kinds
  w.eval(`ipGo(2)`);
  await tick(80);
  const trip = item('Potsdam');
  fire(trip, 'mouseenter');
  await tick(280);
  ok(/pictures of Berlin/.test(text(peek().querySelector('.ip-peek-note'))), 'a page about something else (Potsdam found the Berlin Wall) is not taken for the place');
  fire(trip, 'mouseleave');
  await tick(300);
  w.eval(`ipGo(0)`);
  await tick(80);
  const food = item('Markthalle');
  ok(!!food && food.classList.contains('has-peek'), 'a restaurant can be pointed at too');
  fire(food, 'mouseenter');
  await tick(280);
  ok(!peek().hidden && /No picture of this place yet/.test(text(peek().querySelector('.ip-peek-note'))) && $$('.ip-peek-thumb').length === 0, 'with no picture of its own and no page about it, it says so (never the town\'s pictures for a restaurant)');
  fire(food, 'mouseleave');
  await tick(300);
  // a restaurant found with the search keeps Google's picture, and that is what is shown
  const docNow = w.eval(`itinGet('${TRIP}')`);
  const foodItem = docNow.days[0].items.find((i) => /Markthalle/.test(i.name));
  w.eval(`(() => { const d = itinGet('${TRIP}'); d.days[0].items.find((i) => i.id === '${foodItem.id}').photo = 'https://lh5.googleusercontent.com/market.jpg'; itinPut(d, true); ipRenderMain(); })()`);
  await tick(80);
  fire(item('Markthalle'), 'mouseenter');
  await tick(280);
  ok(peek().querySelector('.ip-peek-main').style.backgroundImage.includes('lh5.googleusercontent.com/market.jpg') && /Picture from Google Maps/.test(text(peek().querySelector('.ip-peek-note'))), 'a restaurant with Google\'s picture shows it');
  fire(item('Markthalle'), 'mouseleave');
  await tick(300);
  ok(w.eval(`itinAddItem(itinGet('${TRIP}'), 0, { name: 'Test place', kind: 'food', photo: 'https://lh5.googleusercontent.com/x.jpg' }).days[0].items.some((i) => i.photo === 'https://lh5.googleusercontent.com/x.jpg')`)
    && !w.eval(`itinAddItem(itinGet('${TRIP}'), 0, { name: 'Test place', kind: 'food', photo: 'https://evil.example/x.jpg' }).days[0].items.some((i) => i.name === 'Test place' && i.photo)`), 'a place keeps a picture only from Google\'s image servers');

  // dropping a place among the meals: before lunch is the morning, between lunch and dinner the afternoon, after dinner the evening
  const d1 = w.eval(`itinGet('${TRIP}').days[1].items.map((i) => ({ id: i.id, name: i.name, when: i.when }))`);
  const second = d1[1];
  const at = d1.findIndex((x) => x.id === second.id);
  const moved = w.eval(`(() => { const r = itinReorder(itinGet('${TRIP}'), 1, ${JSON.stringify('X')}.replace('X', ${JSON.stringify(second.id)}), ${at}, 'morning'); return r && r.doc.days[1].items.find((i) => i.id === ${JSON.stringify(second.id)}).when; })()`);
  ok(second.when !== 'Morning' ? moved === 'Morning' : moved === null, `a place dropped above lunch without changing places becomes a morning place (${second.name}: ${second.when} → ${moved})`);
  const evening = w.eval(`(() => { const r = itinReorder(itinGet('${TRIP}'), 1, ${JSON.stringify(d1[0].id)}, ${d1.length - 1}, 'evening'); return r && r.doc.days[1].items.find((i) => i.id === ${JSON.stringify(d1[0].id)}).when; })()`);
  ok(evening === 'Evening', 'below dinner it is an evening place');
  ok(w.eval(`itinRegionBand('afternoon', 'Late afternoon')`) === 'Late afternoon' && w.eval(`itinRegionBand('afternoon', 'Morning')`) === 'Afternoon' && w.eval(`itinRegionBand(null, 'Morning')`) === 'Morning', 'between lunch and dinner it is the afternoon (or late afternoon among late-afternoon places)');

  // moving to another day lets a pressed place go
  click(item('Brandenburg').querySelector('h3'));
  await tick(200);
  ok(!peek().hidden && peek().classList.contains('is-pinned'), 'a pressed place stays while its day is open');
  w.eval(`ipGo(1)`);
  await tick(80);
  ok(peek().hidden, 'and goes when another day opens');

  // no network: the card says so and does not break
  w.eval(`placePictureCache.clear()`);
  const real = w.fetch;
  w.fetch = (url, o) => (String(url).includes('wikipedia.org') ? Promise.reject(new TypeError('offline')) : real(url, o));
  fire(item('Museum Island'), 'mouseenter');
  await tick(350);
  ok(!peek().hidden && /No pictures could be loaded/.test(text(peek().querySelector('.ip-peek-note'))), 'with no network the card says no pictures could be loaded');
  w.fetch = real;
  ok(w.eval(`placePictureCache.size`) === 0, 'and the failure is not remembered');
  ok(errors.length === 0, `no script errors at all ${errors.length ? JSON.stringify(errors.slice(0, 2)) : ''}`);
  w.close();
  process.exit(process.exitCode || 0);
}).catch((e) => { console.error('crashed:', e); process.exit(2); });
