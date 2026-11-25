// Renders the real page in jsdom and checks the Explore itinerary pop-up against the server's real plans. Needs: npm i jsdom (anywhere), then
//   python -m tools.itinerary_sample > /tmp/itin.json
//   JSDOM=/path/to/node_modules/jsdom node tools/check_itinerary_page.js /tmp/itin.json
// The network is faked: /api/itinerary answers with whatever the test sets in `answer`; Wikipedia is not reachable.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const fs = require('fs');
const repo = process.env.REPO || process.cwd();
const sample = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/itin.json', 'utf8'));
const errors = [];
const vc = new VirtualConsole();
// The fonts, Leaflet and its style sheet come from CDNs the test has no network for: those are the only errors that are left out.
vc.on('jsdomError', (e) => { const text = String(e.message || e); if (!text.includes('L is not defined') && !text.includes('Could not load')) errors.push(text.slice(0, 160)); });

const posted = [];
let answer = () => ({ status: 200, body: sample.two, delay: 0 });

JSDOM.fromFile(path.join(repo, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(window) {
    window.fetch = (url, options = {}) => {
      const u = new URL(String(url), 'http://x');
      if (u.pathname === '/api/itinerary') {
        posted.push(JSON.parse(options.body));
        const a = answer();
        if (a.reject) return Promise.reject(Object.assign(new Error('down'), { name: a.name || 'TypeError' }));
        return new Promise((resolve) => setTimeout(() => resolve({ ok: a.status < 400, status: a.status, json: () => Promise.resolve(a.body || {}) }), a.delay || 0));
      }
      return Promise.reject(new Error('no network in this test'));
    };
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
    window.scrollTo = () => {};
    window.HTMLElement.prototype.scrollIntoView = () => {};
  },
}).then((dom) => new Promise((resolve) => dom.window.addEventListener('load', () => setTimeout(() => resolve(dom), 500)))).then(async (dom) => {
  const tick = (ms = 80) => new Promise((r) => setTimeout(r, ms));
  const w = dom.window;
  const d = w.document;
  const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
  const text = (node) => node.textContent.replace(/\s+/g, ' ').trim();
  const click = (node) => node.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const key = (k) => d.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true }));
  const dayText = () => text(d.querySelector('.itin-text'));
  ok(errors.length === 0, `no script errors while the page loads ${errors.length ? JSON.stringify(errors.slice(0, 2)) : ''}`);

  // ---- what the pop-up asks for
  w.eval(`openItinerary({ stops: ['Berlin', 'Prague'], nights: 5, from: '2027-03-30' })`);
  ok(!!d.querySelector('.itin-overlay') && d.querySelector('.itin').classList.contains('is-loading'), 'it opens at once, in a loading state');
  ok(/Writing the itinerary/.test(text(d.querySelector('.itin-wait'))) && d.querySelector('.itin-wait').getAttribute('role') === 'status', 'and says it is writing the plan');
  ok(/Berlin · Prague/.test(text(d.querySelector('.itin-head h3'))), 'with the places in the title');
  await tick(120);
  ok(posted.length === 1, 'one request to the server');
  ok(JSON.stringify(posted[0].stops) === JSON.stringify([{ name: 'Berlin', nights: 3 }, { name: 'Prague', nights: 2 }]) && posted[0].depart === '2027-03-30',
    `sends each place with its nights, and the start date ${JSON.stringify(posted[0])}`);

  // ---- the plan
  ok(!d.querySelector('.itin').classList.contains('is-loading') && !d.querySelector('.itin-wait'), 'the loading box is gone once the plan arrives');
  ok(d.querySelectorAll('.itin-dot').length === 6, 'a circle for each of the six days');
  ok(/6 days/.test(text(d.querySelector('.itin-head p'))) && /30 Mar/.test(text(d.querySelector('.itin-head p'))), 'the header counts the days and shows the dates');
  ok(/Arrive in Berlin/.test(dayText()) && /Brandenburg Gate/.test(dayText()), 'day 1 is the arrival, with a real place from the guide');
  ok(/Afternoon/.test(dayText()) && /Evening/.test(dayText()), 'with its parts of the day');
  const where = [...d.querySelectorAll('.itin-parts small')].map(text);
  ok(where.length >= 2 && where.every((x) => x.length > 2), `each place shows its area and time ${JSON.stringify(where)}`);
  ok(!!d.querySelector('.itin-tip') && /Tip/.test(text(d.querySelector('.itin-tip'))), 'the first day in a place carries that place\'s tip');
  const note = text(d.querySelector('.itin-source'));
  ok(/written by an AI model/.test(note) && /Berlin/.test(note) && /have not been checked by a person/.test(note), 'it says an AI model wrote Berlin\'s places and no person checked them');
  ok(/not a booked plan/.test(note) && /Prague were written for Detour/.test(note), 'it says it is not a booked plan, and that Prague\'s places are hand-written');
  ok(!d.querySelector('.itin-source.is-problem') && !d.querySelector('.itin-retry'), 'no problem box when it worked');
  ok(!/€|\$|visa/i.test(d.querySelector('.itin').textContent), 'no prices or visa rules in the pop-up');

  // ---- moving between days
  const dots = [...d.querySelectorAll('.itin-dot')];
  ok(dots[0].classList.contains('is-on') && d.querySelector('[aria-label="Previous day"]').disabled, 'starts on day 1');
  key('ArrowRight'); key('ArrowRight');
  ok(dots[2].classList.contains('is-on') && /Potsdam/.test(dayText()), 'the arrow keys move between days');
  ok(/All day/.test(dayText()) && !d.querySelector('.itin-tip'), 'a later day in the same place has no second tip');
  click(dots[3]);
  ok(/On to Prague/.test(dayText()) && /Travel from Berlin to Prague/.test(dayText()) && !!d.querySelector('.itin-tip'), 'the first day in Prague is the travel day, with Prague\'s tip');
  ok(dots[3].classList.contains('is-city') && dots[0].classList.contains('is-city') && !dots[1].classList.contains('is-city'), 'the circles mark where each city starts');
  ok(/Prague, /.test(text(d.querySelector('.itin-photo-tag'))), 'the picture tag names the city of the day');
  click(dots[5]);
  ok(/Departure day/.test(dayText()) && d.querySelector('[aria-label="Next day"]').disabled, 'the last day is departure');

  // ---- closing
  key('Escape');
  ok(!d.querySelector('.itin-overlay'), 'Escape closes it');

  // ---- no dates, one place
  answer = () => ({ status: 200, body: sample.solo, delay: 0 });
  w.eval(`openItinerary({ stops: [{ name: 'Istanbul' }], nights: 3 })`);
  await tick(120);
  ok(posted[1].stops.length === 1 && posted[1].stops[0].nights === 3 && !('depart' in posted[1]), 'one place gets all the nights, and no start date is sent');
  ok(d.querySelectorAll('.itin-dot').length === 4 && !/Mar|Apr/.test(text(d.querySelector('.itin-head p'))), 'four days with no dates');
  ok(/written for Detour/.test(text(d.querySelector('.itin-source'))) && !/AI model/.test(text(d.querySelector('.itin-source'))), 'a hand-written guide is not called AI');
  key('Escape');

  // ---- the trip's own split of nights, and a Date start
  w.eval(`openItinerary({ stops: ['Berlin', 'Prague'], nights: 5, stopNights: [1, 4], from: new Date(2027, 2, 30) })`);
  await tick(120);
  ok(JSON.stringify(posted[2].stops) === JSON.stringify([{ name: 'Berlin', nights: 1 }, { name: 'Prague', nights: 4 }]) && posted[2].depart === '2027-03-30', 'the trip\'s own night split and a Date start are sent as they are');
  key('Escape');
  w.__trip = { stops: [{ name: 'Berlin' }, { name: 'Prague' }], nights: 5, days: [{ from: 1, to: 3, city: { name: 'Berlin' } }, { from: 4, to: 5, city: { name: 'Prague' } }] };
  ok(JSON.stringify(w.eval('itinStopNights(window.__trip)')) === '[3,2]', 'a trip card gives its nights per place');
  ok(w.eval('itinStopNights({ stops: [] , nights: undefined })') === null || JSON.stringify(w.eval('itinStopNights({ stops: [], nights: undefined })')) === '[]', 'a trip without nights does not break');
  ok(JSON.stringify(w.eval('itinNights(3, 7, null)')) === '[3,2,2]' && w.eval('itinNights(2, 99, null)').reduce((a, b) => a + b, 0) === 20, 'nights are shared out evenly and capped at 20');
  ok(w.eval('itinNights(2, 5, [30, 30])').reduce((a, b) => a + b, 0) === 20, 'given nights are capped at 20 in all');

  // ---- when the server cannot give the plan
  for (const [name, a, pattern] of [
    ['a refused place', () => ({ status: 400, body: { detail: 'Unknown place: Berlin' } }), /Unknown place: Berlin/],
    ['a server error', () => ({ status: 500, body: {} }), /500/],
    ['no network', () => ({ reject: true }), /Could not reach the server/],
    ['an answer with no days', () => ({ status: 200, body: { days: [] } }), /no days/],
    ['a timeout', () => ({ reject: true, name: 'AbortError' }), /too long/],
  ]) {
    answer = a;
    w.eval(`openItinerary({ stops: ['Berlin', 'Prague'], nights: 5 })`);
    await tick(120);
    ok(d.querySelectorAll('.itin-dot').length === 6, `${name}: the fixed outline is shown instead, with the same days`);
    const box = d.querySelector('.itin-source.is-problem');
    ok(!!box && pattern.test(text(box)) && /general outline/.test(text(box)), `${name}: it says why, and that this is a general outline`);
    ok(!/AI model/.test(text(box)) && !/AI model/.test(text(d.querySelector('.itin'))), `${name}: and does not claim an AI wrote it`);
    key('Escape');
  }

  // ---- try again
  answer = () => ({ status: 500, body: {} });
  const before = posted.length;
  w.eval(`openItinerary({ stops: ['Berlin', 'Prague'], nights: 5 })`);
  await tick(120);
  answer = () => ({ status: 200, body: sample.two, delay: 0 });
  click(d.querySelector('.itin-retry'));
  ok(d.querySelector('.itin').classList.contains('is-loading'), 'Try again goes back to the loading box');
  await tick(120);
  ok(posted.length === before + 2 && !d.querySelector('.itin-source.is-problem') && /written by an AI model/.test(text(d.querySelector('.itin-source'))), 'and asks the server again, and shows the real plan this time');
  key('Escape');

  // ---- closed while it is loading: a late answer must not open it again
  answer = () => ({ status: 200, body: sample.two, delay: 150 });
  w.eval(`openItinerary({ stops: ['Berlin', 'Prague'], nights: 5 })`);
  await tick(30);
  click(d.querySelector('.itin-close'));
  await tick(250);
  ok(!d.querySelector('.itin-overlay'), 'closing it while it loads leaves it closed when the plan arrives');
  w.eval(`openItinerary({ stops: ['Berlin'], nights: 2 })`);
  await tick(30);
  w.eval(`openItinerary({ stops: ['Prague'], nights: 2 })`);
  await tick(300);
  ok(d.querySelectorAll('.itin-overlay').length === 1, 'opening a second one while the first loads leaves only one');
  key('Escape');

  // ---- the text of a guide is never read as markup
  const evil = JSON.parse(JSON.stringify(sample.solo));
  evil.days[1].slots[0].name = '<img src=x onerror="window.__pwned=1">Tower';
  evil.note = '<b>bold</b> note';
  answer = () => ({ status: 200, body: evil, delay: 0 });
  w.eval(`openItinerary({ stops: ['Istanbul'], nights: 3 })`);
  await tick(120);
  key('ArrowRight');
  ok(!d.querySelector('.itin-text img') && w.__pwned === undefined && /<img/.test(dayText()), 'a place name with markup shows as plain text');
  ok(!d.querySelector('.itin-source b') && /<b>bold<\/b> note/.test(text(d.querySelector('.itin-source'))), 'so does the note');
  key('Escape');

  ok(errors.length === 0, `no script errors at the end ${errors.length ? JSON.stringify(errors.slice(0, 3)) : ''}`);
  w.close();
  process.exit(process.exitCode || 0);
});
