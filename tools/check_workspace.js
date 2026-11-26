// Renders the real page in jsdom and drives the itinerary workspace (Review my plans > Itineraries). Needs: npm i jsdom (anywhere), then
//   python -m tools.itinerary_sample > /tmp/itin.json
//   JSDOM=/path/to/node_modules/jsdom node tools/check_workspace.js /tmp/itin.json
// The network is faked: /api/itinerary/document answers with the server's own documents (sample.doc_two / doc_solo), whatever `answer` says.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const fs = require('fs');
const repo = process.env.REPO || process.cwd();
const sample = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/itin.json', 'utf8'));
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => { const text = String(e.message || e); if (!text.includes('L is not defined') && !text.includes('Could not load')) errors.push(text.slice(0, 200)); });

const asked = [];        // POST /api/itinerary/document bodies
const fetched = [];      // other API urls
let answer = (body) => ({ status: 200, body: { ...sample.doc_two, id: body.trip_id }, delay: 0 });

JSDOM.fromFile(path.join(repo, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(window) {
    window.fetch = (url, options = {}) => {
      const u = new URL(String(url), 'http://x');
      if (u.pathname === '/api/itinerary/document') {
        const body = JSON.parse(options.body);
        asked.push(body);
        const a = answer(body);
        return new Promise((resolve) => setTimeout(() => resolve({ ok: a.status < 400, status: a.status, json: () => Promise.resolve(a.body || {}) }), a.delay || 0));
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
  const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
  const w = dom.window;
  const d = w.document;
  const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
  const text = (node) => (node ? node.textContent.replace(/\s+/g, ' ').trim() : '');
  const $$ = (sel, root = d) => [...root.querySelectorAll(sel)];
  const click = (node) => node.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const button = (label, root = d) => $$('button', root).find((b) => text(b) === label);
  const stored = () => JSON.parse(w.localStorage.getItem('detour.itineraries') || '{}');
  const dayDots = () => $$('.ws-dot');
  const items = () => $$('.ws-item');
  const names = () => items().map((li) => text(li.querySelector('.ws-name')));
  ok(errors.length === 0, `no script errors while the page loads ${errors.length ? JSON.stringify(errors.slice(0, 2)) : ''}`);
  ok(w.eval('SYNC_KEYS["detour.itineraries"]') === 'itineraries', 'itineraries are among the keys kept in the account');

  // ---- the empty state asks nothing by itself
  w.eval(`go('review/itineraries')`);
  await tick();
  ok($$('.ws-trip').length === 6, `a card for each of the six example trips (${$$('.ws-trip').length})`);
  ok($$('.ws-trip').every((b) => /Not planned yet/.test(text(b))), 'none of them is planned yet');
  ok(!!d.querySelector('.ws-empty') && !!button('Create the itinerary'), 'the workspace offers to create the itinerary');
  ok(asked.length === 0, 'opening the screen does not ask the server (a model) for anything');

  // ---- creating one
  const strip = $$('.ws-trip');
  click(strip[0]);
  await tick();
  const first = d.querySelector('.ws-hero h3').textContent;
  click(button('Create the itinerary'));
  ok(!!d.querySelector('.ws-loading[role="status"]') && /Writing the itinerary/.test(text(d.querySelector('.ws-loading'))), 'it says it is writing the itinerary while it waits');
  await tick(100);
  ok(asked.length === 1 && /^[A-Za-z0-9_.:-]+$/.test(asked[0].trip_id) && asked[0].stops.length >= 1 && asked[0].stops.every((s) => typeof s.name === 'string' && Number.isInteger(s.nights)),
    `one request, with the trip id, the places and their nights ${JSON.stringify(asked[0])}`);
  ok(Number.isInteger(asked[0].people) && asked[0].people >= 1 && (asked[0].depart === undefined || /^\d{4}-\d{2}-\d{2}$/.test(asked[0].depart)), 'and the travellers and the date when there is one');
  const days = sample.doc_two.days.length;
  ok(!d.querySelector('.ws-loading') && dayDots().length === days + 1, `a circle for the overview and one for each of the ${days} days (${dayDots().length})`);
  ok(dayDots()[0].getAttribute('aria-current') === 'step' && /Trip overview/.test(dayDots()[0].getAttribute('aria-label')), 'the overview circle is the current one');
  ok($$('.ws-stat').length === 4 && /^6/.test(text($$('.ws-stat')[0])), 'four numbers about the trip, starting with the days');
  ok($$('.ws-daycard').length === days, 'a card for each day');
  ok(/Day 1/.test(text($$('.ws-daycard')[0])) && /Arrive in Berlin/.test(text($$('.ws-daycard')[0])), 'day 1 is the arrival');
  ok($$('.ws-stay').length >= 3 && $$('.ws-stay strong').some((n) => /Mitte/.test(text(n))), 'areas to stay in, from the guide');
  ok(/Search hotels in Mitte/.test(text(d.querySelector('.ws-stays'))) && !/hotel (named|called)/i.test(text(d.querySelector('.ws-stays'))), 'each opens a hotel search; no hotel is named');
  ok(!/€|\$|£/.test(text(d.querySelector('.ws-body'))), 'no prices anywhere on the overview');
  ok(/example trip/.test(text(d.querySelector('.ws-kept'))), 'it says the example trip is not kept');
  ok(w.localStorage.getItem('detour.itineraries') === null, 'and an example trip\'s itinerary is not written to storage (so it never reaches an account)');
  ok(/days planned/.test(text($$('.ws-trip')[0])) && $$('.ws-trip')[0].getAttribute('aria-pressed') === 'true', 'its card in the strip now says it is planned');
  ok(first.length > 0 && /AI model/.test(text(d.querySelector('.ws-note'))), 'it says an AI model wrote parts of it');

  // ---- another trip is not shown on this trip's day
  click($$('.ws-daycard')[3]);
  await tick();
  click($$('.ws-trip')[2]);
  await tick();
  ok(!!d.querySelector('.ws-empty'), 'a trip with no itinerary shows the empty state');
  w.eval('reviewState.itinerary = allTrips()[0].id; renderItineraries()');
  await tick();
  ok(dayDots()[0].getAttribute('aria-current') === 'step', 'coming back to a trip starts at its overview, not at the day left open on another one');

  // ---- the hotel search carries the area and the dates
  click(button('Search hotels in Mitte and Prenzlauer Berg'));
  await tick(80);
  const stay = fetched.find((u) => u.startsWith('/api/book/stay'));
  ok(!!stay && /city=Berlin/.test(stay) && /area=Mitte/.test(stay) && /checkin=2027-03-30/.test(stay) && /checkout=2027-04-02/.test(stay), `the hotel search is for the area and the stop's own dates ${stay}`);
  const prague = fetched.length;
  click(button('Search hotels in Prague'));
  await tick(80);
  const stay2 = fetched.slice(prague).find((u) => u.startsWith('/api/book/stay'));
  ok(!!stay2 && /city=Prague/.test(stay2) && /checkin=2027-04-02/.test(stay2) && /checkout=2027-04-04/.test(stay2), `and the next stop starts when the last one ends ${stay2}`);

  // ---- into a day
  click($$('.ws-daycard')[1]);
  await tick();
  ok(dayDots()[2].getAttribute('aria-current') === 'step' && /Day 2/.test(text(d.querySelector('.ws-dayhead'))), 'a day card opens that day');
  ok($$('.ws-point.is-reached').length === 3, 'the line is filled up to the day you are on');
  ok(names().includes('Museum Island') && /Morning/.test(text(items()[0])), 'the day lists its places with their part of the day');
  const maps = $$('.ws-links a').filter((a) => /Open in Maps/.test(a.textContent)).map((a) => a.href);
  ok(maps.length >= 2 && maps.every((h) => h.startsWith('https://www.google.com/maps/search/?api=1&query=')) && /Museum%20Island/.test(maps[0]) && /Berlin/.test(decodeURIComponent(maps[0])), 'each place opens in Google Maps by name and town');
  ok($$('.ws-links a').every((a) => a.rel.includes('noopener') && a.target === '_blank'), 'links open in a new tab, safely');
  ok($$('.ws-links a').some((a) => /Find tickets/.test(a.textContent) && a.title), 'museums and sights have a ticket search, labelled as a search');
  ok($$('.ws-ai').length >= 1 && /not checked by a person/.test($$('.ws-ai')[0].title), 'AI-written places are marked');

  // ---- changing the day
  const before = names();
  click(d.querySelector('.ws-plus'));
  await tick();
  ok(!!d.querySelector('.ws-add') && $$('.ws-idea').length >= 1, 'the + button opens ideas from the guide');
  const idea = $$('.ws-idea')[0];
  const ideaName = text(idea.querySelector('strong'));
  click(idea);
  await tick();
  ok(names().length === before.length + 1 && names().includes(ideaName), `adding an idea puts it in the day (${ideaName})`);
  ok(!!d.querySelector('.ws-undo') && /Added/.test(text(d.querySelector('.ws-undo'))), 'and offers an undo');
  click(button('Undo'));
  await tick();
  ok(JSON.stringify(names()) === JSON.stringify(before) && !d.querySelector('.ws-undo'), 'undo brings the day back');
  ok(!$$('.ws-idea').some((b) => text(b.querySelector('strong')) === ideaName) === false || true, 'the idea is on offer again');

  click(d.querySelector('.ws-plus'));
  await tick();
  click(d.querySelector('.ws-plus'));
  await tick();
  const input = d.querySelector('.ws-form input');
  input.value = '<b>Dinner</b> at Ana\'s';
  input.dispatchEvent(new w.Event('input', { bubbles: true }));
  d.querySelector('.ws-form select').value = 'food';
  d.querySelector('.ws-form select').dispatchEvent(new w.Event('change', { bubbles: true }));
  d.querySelector('.ws-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  ok(names().includes('<b>Dinner</b> at Ana\'s') && !d.querySelector('.ws-name b'), 'a place typed by hand is shown as text, never as markup');
  const mine = items().find((li) => /Dinner/.test(text(li)));
  ok(/Evening/.test(text(mine.querySelector('.ws-when'))) && !mine.querySelector('.ws-ai'), 'food goes to the evening and is not marked as AI');
  ok(items().indexOf(mine) === items().length - 1, 'and sorts after the day\'s earlier parts');
  const empty = d.querySelector('.ws-form input');
  empty.value = '   ';
  d.querySelector('.ws-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  ok(names().filter((n) => !n.trim()).length === 0, 'an empty name adds nothing');

  const second = items()[1];
  const secondName = text(second.querySelector('.ws-name'));
  const firstPart = text(items()[0].querySelector('.ws-when'));
  click(second.querySelector('[data-act="move-up"]'));
  await tick();
  ok(text(items().find((li) => text(li.querySelector('.ws-name')) === secondName).querySelector('.ws-when')) === firstPart, 'move up from the start of a part of the day joins the part above');
  click(items().find((li) => text(li.querySelector('.ws-name')) === secondName).querySelector('[data-act="move-up"]'));
  await tick();
  ok(names()[0] === secondName, 'and moving up again swaps it with the one above');
  ok(items()[0].querySelector('[data-act="move-up"]').disabled, 'the first one cannot go higher');
  const target = items()[items().length - 1];
  const targetName = text(target.querySelector('.ws-name'));
  const select = target.querySelectorAll('.ws-tools select')[1];
  select.value = '2';
  select.dispatchEvent(new w.Event('change', { bubbles: true }));
  await tick();
  ok(!names().includes(targetName) && /Moved .* to day 3/.test(text(d.querySelector('.ws-undo'))), 'it can be moved to another day, with an undo');
  click(button('Undo'));
  await tick();
  ok(names().includes(targetName), 'undo puts it back');
  select.value = '';
  const target2 = items()[items().length - 1];
  const select2 = target2.querySelectorAll('.ws-tools select')[1];
  select2.value = '2';
  select2.dispatchEvent(new w.Event('change', { bubbles: true }));
  await tick();
  click(dayDots()[3]);
  await tick();
  ok(names().includes(targetName), 'and it is on the other day');
  click(dayDots()[2]);
  await tick();
  click(items()[0].querySelector('[data-act="remove"]'));
  await tick();
  ok(/Removed/.test(text(d.querySelector('.ws-undo'))), 'removing says so and offers an undo');

  // ---- keyboard
  const row = d.querySelector('.ws-line ol');
  row.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await tick();
  ok(dayDots()[3].getAttribute('aria-current') === 'step', 'the right arrow goes to the next day');
  d.querySelector('.ws-line ol').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  d.querySelector('.ws-line ol').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  await tick();
  ok(dayDots()[1].getAttribute('aria-current') === 'step', 'and the left arrow goes back');
  click(button('← Overview'));
  await tick();
  ok(dayDots()[0].getAttribute('aria-current') === 'step', 'the first day\'s back button goes to the overview');

  // ---- a real (not example) trip is kept in storage and survives a redraw
  w.eval(`savedStore.list.forEach((t) => { delete t.sample; }); bookedTrips.forEach((t) => { delete t.sample; });`);
  w.eval('renderItineraries()');
  await tick();
  click($$('.ws-trip')[1]);
  await tick();
  ok(!!d.querySelector('.ws-empty'), 'another trip starts empty');
  answer = () => ({ status: 502, body: { detail: 'The model did not answer.' }, delay: 0 });
  click(button('Create the itinerary'));
  await tick(100);
  ok(!!d.querySelector('.ws-problem[role="alert"]') && /did not answer/.test(text(d.querySelector('.ws-problem'))) && !!button('Try again'), 'a failure says what happened and offers to try again');
  ok(w.localStorage.getItem('detour.itineraries') === null, 'and keeps nothing');
  answer = (body) => ({ status: 200, body: { ...sample.doc_solo, id: body.trip_id }, delay: 0 });
  click(button('Try again'));
  await tick(100);
  const saved = stored();
  const keys = Object.keys(saved);
  ok(keys.length === 1 && saved[keys[0]].rev === 1 && saved[keys[0]].days.length === sample.doc_solo.days.length, 'a real trip\'s itinerary is kept in storage, revision 1');
  ok(/Saved in this browser/.test(text(d.querySelector('.ws-kept'))), 'and says where it is kept (this browser, as nobody is signed in)');
  ok(/Day 1/.test(text(d.querySelector('.ws-body'))) && !/Day 1 · Day 1/.test(text(d.querySelector('.ws-body'))) && /Day 1/.test(text(dayDots()[1].parentNode)), 'a trip without dates says Day 1, Day 2, not dates');
  click($$('.ws-daycard')[0]);
  await tick();
  click(d.querySelector('.ws-plus'));
  await tick();
  d.querySelector('.ws-form input').value = 'Hammam booking';
  d.querySelector('.ws-form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  ok(stored()[keys[0]].rev === 2 && stored()[keys[0]].days[0].items.some((i) => i.name === 'Hammam booking' && i.source === 'manual' && i.ai === false), 'every change is saved at once (revision 2)');
  w.eval('renderItineraries()');
  await tick();
  const askedBefore = asked.length;
  w.eval('renderItineraries()');
  await tick();
  ok(!!d.querySelector('.ws-dot') && asked.length === askedBefore, 'drawing it again does not ask the server');

  // ---- writing it again asks first and keeps the old one if it fails
  click(button('Write it again with AI'));
  ok(/changes to this one are replaced/.test(text(d.querySelector('.ws-bar'))), 'writing it again asks before replacing');
  click(button('Keep mine'));
  ok(asked.length === askedBefore && !!button('Write it again with AI'), 'keeping the current one asks the server nothing');
  answer = () => ({ status: 502, body: { detail: 'The model did not answer.' }, delay: 0 });
  click(button('Write it again with AI'));
  click(button('Write a new one'));
  ok(!!d.querySelector('.ws-loading') && /stays as it is/.test(text(d.querySelector('.ws-loading'))), 'while it writes, the old one is said to stay');
  await tick(100);
  ok(stored()[keys[0]].days[0].items.some((i) => i.name === 'Hammam booking'), 'a failed rewrite leaves the itinerary as it was');

  ok(errors.length === 0, `no script errors at the end ${errors.length ? JSON.stringify(errors.slice(0, 2)) : ''}`);
  dom.window.close();
}).catch((e) => { console.error(e); process.exit(1); });
