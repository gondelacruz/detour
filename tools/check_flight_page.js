// Renders the real page in jsdom and draws the flight list from a live answer. Needs: npm i jsdom (anywhere), then
//   JSDOM=/path/to/node_modules/jsdom python -m tools.live_sample > /tmp/live.json && JSDOM=... node tools/check_flight_page.js /tmp/live.json
// The fonts and map library fail to load without a network; that is expected.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const fs = require('fs');
const repo = process.env.REPO || process.cwd();
const live = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/live.json', 'utf8'));
live.checked_at = '2026-11-24T14:20:00+00:00'; live.cached = false;
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push(String(e.message || e).slice(0, 160)));
JSDOM.fromFile(path.join(repo, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(window) {
    window.fetch = () => Promise.reject(new Error('no network in this test'));
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
    window.scrollTo = () => {};
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.open = () => null;
  },
}).then((dom) => new Promise((resolve) => dom.window.addEventListener('load', () => setTimeout(() => resolve(dom), 500)))).then((dom) => {
  const w = dom.window;
  const d = w.document;
  console.log('page scripts errors:', errors.length ? errors.slice(0, 3) : 'none');
  const search = { from: 'Dubai', to: 'Baku', depart: '2026-12-23', back: '2026-12-30', count: 2, serverFare: { kind: 'real', flight: 136, stay: 61, snapshot_at: '2026-11-20T10:00:00Z', transfers: 0, on_dates: false }, live, liveProblem: null };
  w.eval('showFlightList')(search);
  const cards = [...d.querySelectorAll('.fl-card')];
  const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
  ok(cards.length === 2, `two live cards rendered (${cards.length})`);
  const first = cards[0] ? cards[0].textContent : '';
  ok(first.includes('flydubai') && first.includes('FZ 153') && first.includes('08:15') && first.includes('11:50') && first.includes('Direct'), 'first card: airline, flight number, real times, direct');
  ok(!first.includes('Example'), 'live card is not labelled Example');
  ok(d.querySelector('.fl-source') && d.querySelector('.fl-source').textContent.includes('Live prices'), 'live panel on top');
  // Open the second card (one stop) and look at the detail
  cards[1].querySelector('.fl-main').click();
  const open = d.querySelector('.fl-card.is-open');
  ok(!!open, 'a card opens');
  const detail = open ? open.querySelector('.fl-detail').textContent : '';
  ok(detail.includes('Istanbul Airport') && detail.includes('wait in Istanbul Airport') && detail.includes('Heydar Aliyev'), 'detail: airports and the wait');
  ok(detail.includes('Return on') && detail.includes('Aviasales'), 'detail: return note');
  ok(open && open.querySelector('.fl-book') && open.querySelector('.fl-book').textContent === 'Book on Aviasales', 'live card has the Book on Aviasales button');
  const tickets = cards.map((c) => c.querySelector('.fl-price').textContent);
  console.log('price cells:', tickets.map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 60)));
  // The fallback: a problem and no live answer shows examples with the warning
  w.eval('showFlightList')({ ...search, live: null, liveProblem: { code: 'not_configured' } });
  const sample = [...d.querySelectorAll('.fl-card')];
  ok(sample.length === 6 && sample[0].textContent.includes('Example'), 'fallback shows six example cards');
  ok(d.querySelector('.fl-source').textContent.includes('not switched on'), 'fallback explains why');
  // Empty live answer
  w.eval('showFlightList')({ ...search, live: { ...live, options: [] } });
  ok(d.querySelector('.fl-result').textContent.includes('no flights'), 'empty live answer says so');
  process.exit(process.exitCode || 0);
});
