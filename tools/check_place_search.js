// Renders the real page in jsdom and checks that any airport can be picked from the place fields. Needs: npm i jsdom (anywhere), then
//   JSDOM=/path/to/node_modules/jsdom node tools/check_place_search.js
// The network is faked: /api/places/search answers from a small made-up list, with a delay you can set.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const repo = process.env.REPO || process.cwd();
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push(String(e.message || e).slice(0, 160)));

const asked = [];          // the searches the page made
let delays = {};           // query -> milliseconds before the server answers
let serverDown = false;
let poolDown = false;
const KTW = { name: 'Katowice (KTW)', kind: 'city', country: 'Poland', country_code: 'PL', lat: 50.4743, lon: 19.08, iata: 'KTW', is_airport: true, in_pool: false,
  airports: [{ iata: 'KTW', name: 'Katowice International Airport' }] };
const LON = { name: 'London', kind: 'city', country: 'United Kingdom', country_code: 'GB', lat: 51.5074, lon: -0.1278, iata: 'LON', is_airport: false, in_pool: true,
  airports: [{ iata: 'LGW', name: 'London Gatwick Airport' }, { iata: 'LHR', name: 'London Heathrow Airport' }] };
const SPAIN = { name: 'Spain', kind: 'country', country: 'Spain', country_code: 'ES', lat: 40.4168, lon: -3.7038, iata: 'MAD', is_airport: false, in_pool: false, airports: [] };
const TAMPERE = { name: 'Tampere (TMP)', kind: 'city', country: 'Finland', lat: 61.4141, lon: 23.6044, iata: 'TMP', is_airport: true, airports: [{ iata: 'TMP', name: 'Tampere-Pirkkala Airport' }] };
const answers = { kat: [KTW], katowice: [KTW], heathrow: [LON], spain: [SPAIN, { ...KTW, name: 'Madrid (MAD2)', country: 'Spain' }], tamp: [TAMPERE] };

function boot(storage = {}) {
  return JSDOM.fromFile(path.join(repo, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(window) {
      // jsdom gives a page opened from a file no localStorage, so this one stands in for it
      const store = new Map(Object.entries(storage));
      Object.defineProperty(window, 'localStorage', { configurable: true, value: {
        getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }, clear: () => store.clear() } });
      window.fetch = (url) => {
        const u = new URL(String(url), 'http://x');
        if (u.pathname === '/api/places/search') {
          const q = u.searchParams.get('q');
          asked.push({ q, limit: u.searchParams.get('limit') });
          if (serverDown) return Promise.reject(new Error('down'));
          const body = { query: q, results: answers[q.toLowerCase()] || [] };
          return new Promise((resolve) => setTimeout(() => resolve({ ok: true, status: 200, json: () => Promise.resolve(body) }), delays[q] || 0));
        }
        if (u.pathname === '/api/destinations') {
          const body = { count: 3, fields: ['name', 'country', 'lat', 'lon', 'iata', 'curated'],
            places: [['Dubai', 'United Arab Emirates', 25.2, 55.3, 'DXB', 1], ['Cape Town (CPT)', 'South Africa', -33.97, 18.6, 'CPT', 0], ['Tampere (TMP)', 'Finland', 61.4, 23.6, 'TMP', 0]] };
          return poolDown ? Promise.reject(new Error('down')) : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
        }
        return Promise.reject(new Error('no network in this test'));
      };
      window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
      window.scrollTo = () => {};
      window.HTMLElement.prototype.scrollIntoView = () => {};
    },
  }).then((dom) => new Promise((resolve) => dom.window.addEventListener('load', () => setTimeout(() => resolve(dom), 400))));
}

const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };

(async () => {
  const dom = await boot();
  const w = dom.window;
  const d = w.document;
  const real = errors.filter((e) => !e.includes('Could not load'));
  ok(real.length === 0, `no script errors while the page loads ${real.length ? JSON.stringify(real.slice(0, 2)) : ''}`);
  const type = (id, text) => { const input = d.getElementById(id); input.value = text; input.dispatchEvent(new w.Event('input', { bubbles: true })); };
  const rows = (id) => [...d.getElementById(id).querySelectorAll('.menu-option')].map((b) => [b.querySelector('span').textContent, b.querySelector('small').textContent]);
  const text = (id) => d.getElementById(id).textContent.replace(/\s+/g, ' ').trim();

  ok(w.eval('PLACES.length') === 44 && w.eval('FOUND_PLACES.length') === 0, 'starts with the 44 built-in places');

  // ---- the search call
  let found = await w.eval(`searchPlaces('kat')`);
  ok(found.length === 1 && found[0].name === 'Katowice (KTW)' && asked[0].q === 'kat' && asked[0].limit === '8', 'searchPlaces asks the server and returns its list');
  const before = asked.length;
  ok((await w.eval(`searchPlaces('k')`)).length === 0 && (await w.eval(`searchPlaces('  ')`)).length === 0 && asked.length === before, 'under two characters nothing is asked');
  serverDown = true;
  ok((await w.eval(`searchPlaces('kat')`)).length === 0, 'a server that cannot be reached gives an empty list, not an error');
  serverDown = false;

  // ---- what counts as a place
  ok(w.eval(`foundPlace({ name: 'X', lat: 'nope', lon: 1 })`) === null && w.eval(`foundPlace({ lat: 1, lon: 1 })`) === null
    && w.eval(`foundPlace(null)`) === null && w.eval(`foundPlace({ name: 'X', lat: NaN, lon: 1 })`) === null, 'a place without a name or a position is refused');
  const f = w.eval(`foundPlace(${JSON.stringify(KTW)})`);
  ok(f.name === 'Katowice (KTW)' && f.country === 'Poland' && f.iata === 'KTW' && f.airport === 'Katowice International Airport' && Array.isArray(f.highlights) && f.wiki === null, 'a found place has the shape the page uses');
  ok(w.eval(`foundPlace({ name: 'Y', lat: 1, lon: 2, country: 5, iata: {}, airports: [{ name: 7 }] })`).country === '', 'odd values are not trusted');

  // ---- remembering
  const first = w.eval(`rememberPlace(${JSON.stringify(KTW)})`);
  ok(w.eval(`PLACES.length`) === 45 && w.eval(`FOUND_PLACES.length`) === 1 && w.eval(`cityNamed('katowice (ktw)')`) === w.eval(`FOUND_PLACES[0]`), 'a picked airport joins the places and is found by name in any case');
  ok(w.eval(`rememberPlace(${JSON.stringify(KTW)})`) === w.eval(`PLACES.find((p) => p.name === 'Katowice (KTW)')`) && w.eval(`PLACES.length`) === 45, 'remembering twice adds it once');
  ok(w.eval(`rememberPlace(${JSON.stringify({ ...LON })})`) === w.eval(`CITIES.find((c) => c.name === 'London')`) && w.eval(`PLACES.length`) === 45, 'a built-in city stays the built-in object');
  ok(w.eval(`cityNamed('Kraków')`).wiki === 'Krak%C3%B3w' || w.eval(`cityNamed('Kraków')`).name === 'Kraków', 'cityNamed finds a built-in city');
  ok(w.eval(`cityNamed('Spain')`) === null && w.eval(`cityNamed('')`) === null && w.eval(`cityNamed(null)`) === null && w.eval(`cityNamed('Atlantis')`) === null, 'a country, nothing and an unknown name are not cities');
  ok(w.eval(`CITIES.length`) === 32, 'the list of cities that the maps draw is not touched');
  ok(JSON.parse(w.localStorage.getItem('detour.found-places')).length === 1, 'it is kept in this browser');
  for (let i = 0; i < 90; i += 1) w.eval(`rememberPlace({ name: 'Town ${i} (T${i})', lat: ${i}, lon: ${i}, country: 'Testland' })`);
  ok(w.eval(`FOUND_PLACES.length`) === 80 && w.eval(`PLACES.length`) === 44 + 80 && !w.eval(`PLACES.some((p) => p.name === 'Katowice (KTW)')`), 'only the 80 latest are kept, and the oldest leave the places too');

  // ---- the fields
  type('to-input', 'kat');
  ok(text('to-list').includes('No match'), 'the built-in list is shown first (nothing matches "kat" there)');
  await tick(400);
  let r = rows('to-list');
  ok(r.length === 1 && r[0][0] === 'Katowice (KTW)' && r[0][1] === 'Poland · Katowice International Airport', `the server's answer replaces it: ${JSON.stringify(r)}`);
  d.getElementById('to-list').querySelector('.menu-option').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  ok(d.getElementById('to-input').value === 'Katowice (KTW)' && d.getElementById('to-list').hidden, 'picking one fills the field and closes the list');
  ok(w.eval(`cityNamed(document.getElementById('to-input').value)`).iata === 'KTW', 'the page can look the pick up by the field\'s text');
  ok(w.eval(`findPlaceIn(document.getElementById('to-input').value)`).name === 'Katowice (KTW)', 'so can the field\'s own check');

  type('to-input', 'heathrow');
  await tick(400);
  r = rows('to-list');
  ok(r.length === 1 && r[0][0] === 'London' && r[0][1] === 'United Kingdom', `a built-in city found by an airport name shows only its country: ${JSON.stringify(r)}`);

  type('to-input', 'spain');
  await tick(400);
  r = rows('to-list');
  ok(r[0][0] === 'Spain' && r[0][1] === 'Spain' && r[1][0] === 'Madrid (MAD2)', `a country is a row too: ${JSON.stringify(r)}`);
  ok(rows('to-list').length === 3 || rows('to-list').length === 2, 'the built-in matches that the server did not list follow');

  // the newest typing wins, whatever order the answers come in
  delays = { kat: 300, katowice: 20 };
  type('to-input', 'kat');
  await tick(30);
  type('to-input', 'katowice');
  await tick(500);
  ok(rows('to-list').length === 1 && rows('to-list')[0][0] === 'Katowice (KTW)' && d.getElementById('to-input').value === 'katowice', 'a slow answer to old typing does not draw over newer typing');
  delays = {};

  // closing the list stops a late answer from opening it again
  delays = { tamp: 250 };
  type('to-input', 'tamp');
  d.body.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  await tick(450);
  ok(d.getElementById('to-list').hidden, 'a list that was closed stays closed');
  delays = {};

  // a server that is down leaves the built-in list working
  serverDown = true;
  type('to-input', 'Lond');
  await tick(400);
  r = rows('to-list');
  ok(r.length === 1 && r[0][0] === 'London', 'with the server down the built-in matches stay');
  serverDown = false;
  const count = asked.length;
  type('to-input', 'L');
  await tick(400);
  ok(asked.length === count && rows('to-list').length > 1, 'one letter is only matched by the built-in list');

  // ---- the account keeps its airports
  w.eval(`window.__acc = { profile: { city: 'Town 85 (T85)' }, travellers: [{ origin: 'Town 87 (T87)' }, { origin: 'Dubai' }, { origin: null }] }; keepAccountPlaces(window.__acc);`);
  const kept = w.eval('window.__acc.places');
  ok(Object.keys(kept).sort().join() === 'Town 85 (T85),Town 87 (T87)' && kept['Town 87 (T87)'].lat === 87 && kept['Town 85 (T85)'].country === 'Testland', 'the home city and a traveller\'s start are kept inside the account, built-in cities are not');
  w.eval(`restoreAccountPlaces({ places: { 'Old Town (OLD)': { country: 'Oldland', lat: 1, lon: 2, iata: 'OLD', airport: 'Old Airport' }, Broken: { lat: 'x' } } })`);
  ok(w.eval(`cityNamed('Old Town (OLD)')`).iata === 'OLD' && w.eval(`cityNamed('Broken')`) === null, 'a restored place comes back, a broken one is skipped');
  w.eval(`restoreAccountPlaces({})`); w.eval(`restoreAccountPlaces({ places: null })`);
  ok(true, 'an account without places is fine');

  // ---- a new visit: the places picked before are back, and a damaged store does no harm
  const saved = w.localStorage.getItem('detour.found-places');
  const again = await boot({ 'detour.found-places': saved });
  ok(again.window.eval('FOUND_PLACES.length') === 80 && again.window.eval(`cityNamed('Town 89 (T89)')`) !== null, 'places picked on an earlier visit are back');
  const damaged = await boot({ 'detour.found-places': '{not json' });
  ok(damaged.window.eval('PLACES.length') === 44, 'a damaged store is ignored');
  const wrong = await boot({ 'detour.found-places': JSON.stringify([{ name: 'Ok (OK1)', lat: 1, lon: 2 }, { name: 'Bad' }, 7, null, 'x']) });
  ok(wrong.window.eval('FOUND_PLACES.length') === 1, 'a store with odd entries keeps only the good ones');
  // ---- the destination pool: airports that fly abroad join the built-in cities
  const pw = (await boot()).window;
  ok(pw.eval('destinationPool().length') === 32, 'before the pool arrives only the built-in cities are ranked');
  ok((await pw.eval('loadPool()')) === 2, 'the pool adds the airports that are not built-in cities (a curated row is not added twice)');
  ok(pw.eval('destinationPool().length') === 34 && pw.eval(`cityNamed('Cape Town (CPT)')`).iata === 'CPT' && pw.eval(`cityNamed('cape town (cpt)')`).pool === true, 'Cape Town is a destination and can be found by name');
  ok(pw.eval(`PLACES.some((p) => p.name === 'Cape Town (CPT)')`) === false, 'the pool does not crowd the place pickers (those search the server)');
  poolDown = true;
  const pd = (await boot()).window;
  ok((await pd.eval('loadPool()')) === 0 && pd.eval('destinationPool().length') === 32, 'with the server down the built-in cities still work');
  poolDown = false;
  const noScriptErrors = errors.filter((e) => !e.includes('Could not load'));
  ok(noScriptErrors.length === 0, `no script errors at any point ${noScriptErrors.length ? JSON.stringify(noScriptErrors.slice(0, 2)) : ''}`);
  process.exit(process.exitCode || 0);
})().catch((e) => { console.log('FAIL', e.stack || e); process.exit(1); });
