// Renders the real page in jsdom and draws the Book flights results from a live answer. Needs: npm i jsdom (anywhere), then
//   python -m tools.live_sample > /tmp/live.json
//   JSDOM=/path/to/node_modules/jsdom node tools/check_flight_page.js /tmp/live.json
// The fonts and map library fail to load without a network; that is expected.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const fs = require('fs');
const repo = process.env.REPO || process.cwd();
const live = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/live.json', 'utf8'));
live.checked_at = '2026-11-24T14:20:00+00:00';
live.cached = false;
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push(String(e.message || e).slice(0, 160)));
const opened = [];
JSDOM.fromFile(path.join(repo, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(window) {
    window.fetch = () => Promise.reject(new Error('no network in this test'));
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
    window.scrollTo = () => {};
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.open = (...args) => { opened.push(args); return null; };
  },
}).then((dom) => new Promise((resolve) => dom.window.addEventListener('load', () => setTimeout(() => resolve(dom), 500)))).then((dom) => {
  const w = dom.window;
  const d = w.document;
  const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
  const real = errors.filter((e) => !e.includes('Could not load'));
  ok(real.length === 0, `no script errors while the page loads ${real.length ? JSON.stringify(real.slice(0, 2)) : ''}`);
  const base = { from: 'Dubai', to: 'Baku', depart: '2026-12-23', back: '2026-12-30', count: 2 };
  const search = { ...base, serverFare: { kind: 'real', flight: 136, stay: 61, snapshot_at: '2026-11-20T10:00:00Z', transfers: 0, on_dates: false }, live, liveProblem: null };

  // The loader, shown under the search bar while the live search runs
  w.eval('showFlightLoading')(base);
  const box = d.getElementById('flight-result');
  ok(!box.hidden && !!d.querySelector('.fl-spinner') && d.querySelectorAll('.fl-skel').length === 3, 'loader: spinner and three placeholder cards');
  ok(box.textContent.includes('Checking live prices'), 'loader says what is happening');
  ok(!!d.querySelector('.fl-city') && d.querySelector('.fl-city').textContent.includes('Baku'), 'destination card is there while loading');

  // The results
  w.eval('showFlightList')(search);
  const cards = [...d.querySelectorAll('.fl-card')];
  ok(cards.length === 2, `two live cards (${cards.length})`);
  const first = cards[0].textContent;
  ok(first.includes('flydubai') && first.includes('FZ 153') && first.includes('08:15') && first.includes('11:50') && first.includes('Direct'), 'first card: airline, number, real times, direct');
  ok(first.includes('Open on Google Flights'), 'card says it opens Google Flights');
  ok(!first.includes('Example'), 'live card is not an example');
  const kids = [...d.getElementById('flight-result').children].map((c) => c.className);
  ok(kids.indexOf('fl-city') === 1 && kids.indexOf('fl-source') === 2, `order: title, destination card, price panel (${kids.slice(0, 4).join(', ')})`);
  ok(!d.querySelector('.fl-detail') && !d.querySelector('.fl-choose') && !d.querySelector('.fl-chevron'), 'no expandable details');
  cards[1].querySelector('.fl-main').click();
  ok(!d.querySelector('.fl-card.is-open') && !d.querySelector('.fl-detail'), 'clicking a card does not open details');
  ok(opened.length === 1 && opened[0][0].startsWith('https://www.google.com/travel/flights/search?tfs=') && opened[0][2] === 'noopener', 'clicking a card opens its Google Flights link');
  cards[0].querySelector('.fl-star').click();
  ok(opened.length === 1, 'the star does not open a link');
  ok(!!d.querySelector('.fl-city'), 'destination card still there after starring');

  // The fallback: a problem and no live answer shows examples that do not link anywhere
  w.eval('showFlightList')({ ...search, live: null, liveProblem: { code: 'not_configured' } });
  const sample = [...d.querySelectorAll('.fl-card')];
  ok(sample.length === 6 && sample[0].textContent.includes('Example') && !d.querySelector('.fl-out'), 'fallback: six example cards, no links');
  ok(!!d.querySelector('.fl-city') && d.querySelector('.fl-source').textContent.includes('not switched on'), 'fallback: destination card and the reason');

  // No flights at all: the destination card stays
  w.eval('showFlightList')({ ...search, live: { ...live, options: [] } });
  ok(d.getElementById('flight-result').textContent.includes('no flights') && !!d.querySelector('.fl-city'), 'empty answer says so and keeps the destination card');
  process.exit(process.exitCode || 0);
});
