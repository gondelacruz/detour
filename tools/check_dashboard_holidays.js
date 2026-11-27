// Renders the real page in jsdom and checks that the dashboard's "next holiday" comes from the server's table (GET /api/holidays) for the
// country of the place, and falls back to the short list when the server cannot be reached.
//   JSDOM=/path/to/node_modules/jsdom node tools/check_dashboard_holidays.js
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const repo = process.env.REPO || process.cwd();
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push(String(e.message || e).slice(0, 160)));
const asked = [];
let mode = 'server';

function boot() {
  return JSDOM.fromFile(path.join(repo, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(window) {
      const store = new Map();
      Object.defineProperty(window, 'localStorage', { configurable: true, value: {
        getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }, clear: () => store.clear() } });
      window.fetch = (url) => {
        const u = new URL(String(url), 'http://x');
        if (u.pathname === '/api/holidays') {
          asked.push(u.searchParams.get('country'));
          if (mode === 'down') return Promise.reject(new Error('down'));
          const future = (days) => { const d = new Date(Date.now() + days * 864e5); return d.toISOString().slice(0, 10); };
          return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ holidays: [
            { start: future(-3), end: future(-3), name: 'Already past', estimated: false },
            { start: future(40), end: future(41), name: 'Eid al-Fitr', estimated: true }] }) });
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
  for (const kind of ['server', 'down']) {
    mode = kind;
    asked.length = 0;
    const dom = await boot();
    const w = dom.window;
    const d = w.document;
    w.location.hash = '#plan/dashboard';
    await tick(600);
    const card = () => d.querySelector('.dash-ticket');
    if (kind === 'server') {
      ok(asked.length >= 1 && asked.every((c) => c === 'United Arab Emirates'), `it asks the server for the country of the place (${asked[0]})`);
      ok(card() && /Eid al-Fitr/.test(card().textContent), 'the card shows the next holiday from the server, not one already past');
      ok(card() && /may move/.test(card().textContent), 'an estimated date says it may move');
    } else {
      const expected = w.eval("DASH_HOLIDAYS.find((h) => new Date(h.date + 'T00:00:00') >= new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()))");
      ok(card() && (expected ? card().textContent.includes(expected.name) : /None listed/.test(card().textContent)), 'when the server cannot be reached the short list is used');
      ok(w.eval('dashHolidayCache.size') === 0, 'and it is asked again next time');
    }
    const real = errors.filter((e) => !e.includes('Could not load') && !e.includes('L is not defined'));
    ok(real.length === 0, `no script errors ${real.length ? JSON.stringify(real.slice(0, 2)) : ''}`);
    dom.window.close();
  }
})();
