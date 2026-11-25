// Renders the real page in jsdom and checks Find me a layover, and its live-prices window, against the server's real answers. Needs: npm i jsdom (anywhere), then
//   python -m tools.layover_sample > /tmp/layover.json
//   python -m tools.live_sample > /tmp/live.json
//   JSDOM=/path/to/node_modules/jsdom node tools/check_layover_page.js /tmp/layover.json /tmp/live.json
// The map library fails to load without a network, so the map is replaced by a recorder; the fonts fail too, which is expected.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const fs = require('fs');
const repo = process.env.REPO || process.cwd();
const sample = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/layover.json', 'utf8'));
const live = JSON.parse(fs.readFileSync(process.argv[3] || '/tmp/live.json', 'utf8'));
const errors = [];
const opened = [];     // windows the page opened (Google Flights)
const liveAsked = [];  // what the page asked of /api/flights/live
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push(String(e.message || e).slice(0, 160)));
const asked = [];
let answer = () => Promise.resolve(sample.mixed);   // what the server says next
// The live answer for a flight: the sample with prices of our choice, 500 for the direct flight, 210 and 190 for the two flights of a stop
const priced = (base) => {
  const copy = JSON.parse(JSON.stringify(live));
  copy.options.forEach((o, i) => { o.price = base + i * 30; });
  copy.checked_at = '2026-11-25T14:20:00+00:00';
  copy.cached = false;
  return copy;
};
let liveAnswer = (q) => Promise.resolve({ status: 200, body: priced(q.get('destination') === 'Madrid' && q.get('origin') === 'Dubai' ? 500 : q.get('origin') === 'Dubai' ? 210 : 190) });
JSDOM.fromFile(path.join(repo, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(window) {
    window.fetch = (url) => {
      if (String(url).includes('/api/layover')) {
        asked.push(new URL(String(url), 'http://x').searchParams);
        return answer().then((body) => ({ ok: true, json: () => Promise.resolve(body) }));
      }
      if (String(url).includes('/api/flights/live')) {
        const q = new URL(String(url), 'http://x').searchParams;
        liveAsked.push(q);
        return liveAnswer(q).then(({ status, body }) => ({ ok: status < 400, status, json: () => Promise.resolve(body) }));
      }
      return Promise.reject(new Error('no network in this test'));
    };
    window.open = (...args) => { opened.push(args); return null; };
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
    window.scrollTo = () => {};
    window.HTMLElement.prototype.scrollIntoView = () => {};
  },
}).then((dom) => new Promise((resolve) => dom.window.addEventListener('load', () => setTimeout(() => resolve(dom), 500)))).then(async (dom) => {
  const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  const w = dom.window;
  const d = w.document;
  const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
  const real = errors.filter((e) => !e.includes('Could not load'));
  ok(real.length === 0, `no script errors while the page loads ${real.length ? JSON.stringify(real.slice(0, 2)) : ''}`);

  // The visa lines for a group are the strictest answer, not the best one
  const lines = (list, stops) => w.eval(`tripVisaLines(${JSON.stringify(list)}, ${JSON.stringify(stops)})`)[0];
  ok(lines(['Spain'], ['Japan']).includes('Visa free'), 'Spain alone: visa free for Japan');
  ok(lines(['Algeria'], ['Japan']).includes('Visa needed'), 'Algeria alone: visa needed for Japan');
  ok(lines(['Spain', 'Algeria'], ['Japan']).includes('Visa needed'), 'Spain and Algeria together: the group needs a visa (it used to say free)');
  ok(lines([['Spain', 'Algeria']], ['Japan']).includes('Visa free'), 'one traveller with both passports: the best of them');
  ok(lines([], ['Japan']).includes('add passports'), 'nobody: asks for passports');

  // A map that only records what it is given
  const fake = {
    dots: [], route: null, card: null, fitted: 0,
    unpinCard() {}, hideCard() {}, setRoute(r) { this.route = r; }, setDots(items) { this.dots = items; },
    showCard(city, node) { this.card = { city, node }; }, pinCard(city, node) { this.card = { city, node }; }, fit() { this.fitted += 1; },
  };
  w.L = {};   // the page only checks that the map library is there; the recorder stands in for the map
  w.__fakeMap = fake;
  w.eval('createTripMap = () => window.__fakeMap');
  w.eval(`layTravellers.list = () => [COUNTRIES.find((c) => c.name === 'Spain'), COUNTRIES.find((c) => c.name === 'Algeria')]`);
  d.getElementById('lay-origin').value = 'Dubai';
  d.getElementById('lay-dest').value = 'Madrid';
  const search = async () => {
    d.getElementById('lay-form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
    await tick(80);
  };
  const note = () => d.getElementById('lay-note').textContent;
  const button = d.querySelector('#lay-form .search-btn');

  // A search for a night in the stop, with a date
  w.eval(`LAY.range.from = '2026-12-20'`);
  await search();
  const q = asked[asked.length - 1];
  ok(q.get('origin') === 'Dubai' && q.get('destination') === 'Madrid' && q.get('nights') === '1', 'asks the server for Dubai to Madrid, 1 night');
  ok(q.get('depart') === '2026-12-20', 'sends the date of the first flight');
  ok(JSON.stringify(q.getAll('passport')) === '["ES","DZ"]', `sends one passport per traveller (${q.getAll('passport')})`);
  const options = fake.dots.filter((i) => i.kind === 'option');
  ok(options.length === Object.keys(sample.mixed.hubs).length && options.length > 0, `one dot per stop the server offered (${options.length})`);
  ok(options.every((i) => /^[+−]€\d+$/.test(i.label)), 'each dot shows the price against direct');
  ok(/two separate tickets/.test(note()) && /Not shown, because someone in your group would need a visa first: /.test(note()), 'the note says the stops are separate tickets and names the stops left out for a visa');
  ok(note().includes(sample.mixed.skipped.find((s) => s.reason === 'visa').hub), 'a left-out stop is named in the note');
  ok(!button.disabled && !button.classList.contains('is-busy'), 'the search button is free again');
  const hubName = Object.keys(sample.mixed.hubs)[0];
  const city = w.eval(`CITIES.find((c) => c.name === ${JSON.stringify(hubName)})`);
  ok(!!city, `${hubName} is on the page's city list`);

  // The card of a stop
  const stop = sample.mixed.hubs[hubName];
  const card = w.eval('layCard')(city);
  const text = card.textContent;
  ok(text.includes('Two separate tickets (self-transfer)'), 'card: ticket type');
  ok(text.includes('Medium risk') && !!card.querySelector('.lay-risk.is-medium'), 'card: medium risk chip');
  ok(card.querySelectorAll('.lay-risks li').length === stop.risks.length && stop.risks.length >= 2, `card: ${stop.risks.length} risks listed`);
  ok(text.includes('1 night in ' + hubName) && text.includes('estimates'), 'card: the night in the stop, as an estimate');
  ok(text.includes('Algeria passport') && text.includes('Spain passport'), 'card: each passport has its entry line');
  ok(text.includes(`Direct flight`) && text.includes('one ticket'), 'card: the direct flight is one ticket');
  ok(text.includes('an estimate') && !text.includes('a real fare'), 'card: says the fares are estimates (the sample has no real fares)');
  ok(/Fees change/.test(text) === stop.visa.travellers.some((t) => t.fee_eur > 0 || (t.fee_basis === 'unknown' && t.status)), 'card: the fee warning shows exactly when a fee does');


  // The live-prices window: two searches when a stop is chosen, a third only on request
  const button0 = [...card.querySelectorAll('button')].find((b) => b.textContent.includes('Book flights through'));
  ok(!!button0 && button0.textContent.includes(hubName), `card: a "Book flights through ${hubName}" button`);
  ok(text.includes('approximate') && text.includes('about'), 'card: says its prices are approximate');
  const money = (n) => w.eval('money')(n);
  const overlay = () => d.querySelector('.itin-overlay .sfl');
  const asLive = () => liveAsked.map((q) => `${q.get('origin')}>${q.get('destination')}@${q.get('depart')}`);
  const before = liveAsked.length;
  button0.click();
  ok(!!overlay() && overlay().textContent.includes(`Book flights through ${hubName}`), 'the window opens');
  ok(d.querySelectorAll('.sfl .fl-spinner').length === 2, 'two loaders while both flights are searched');
  await tick(120);
  ok(liveAsked.length - before === 2, `exactly two searches on opening (${liveAsked.length - before})`);
  ok(JSON.stringify(asLive().slice(before)) === JSON.stringify([`Dubai>${hubName}@2026-12-20`, `${hubName}>Madrid@2026-12-21`]), `leg 1 on the first date, leg 2 one night later (${asLive().slice(before)})`);
  ok(liveAsked.slice(before).every((q) => !q.has('return') && q.get('adults') === '2'), 'both are one way, for the two travellers');
  const perLeg = Math.min(5, live.options.length);
  ok(d.querySelectorAll('.sfl .fl-card').length === 2 * perLeg, `${perLeg} real flights listed for each leg`);
  ok([...d.querySelectorAll('.sfl .fl-card')].every((c) => c.classList.contains('is-link') || !live.options.some((o) => o.google_url)), 'each flight opens on Google Flights');
  d.querySelector('.sfl .fl-main').click();
  ok(opened.length === 1 && String(opened[0][0]).includes('google.com'), `clicking a flight opens Google Flights (${opened.length})`);
  const cheapestIn = 210, cheapestOut = 190;
  const summary = d.querySelector('.sfl-summary').textContent;
  ok(summary.includes(money(cheapestIn + cheapestOut)), `real total is the cheapest of each flight (${money(cheapestIn + cheapestOut)})`);
  ok(summary.includes(`The map said about ${money(stop.flights_eur)}`), 'the approximate price from the map is shown next to it');
  ok(summary.includes('1 night in ' + hubName) && summary.includes('about'), 'the night in the stop is added as an estimate');
  const compare = [...d.querySelectorAll('.sfl button')].find((b) => b.textContent.includes('Compare with the direct flight'));
  ok(!!compare && liveAsked.length - before === 2, 'the direct flight is offered, not searched');
  compare.click();
  await tick(120);
  ok(asLive().slice(before)[2] === 'Dubai>Madrid@2026-12-20' && liveAsked.length - before === 3, 'one more search for the direct flight on the same day');
  const gap = cheapestIn + cheapestOut - 500;
  const compared = d.querySelector('.sfl-direct .sfl-row');
  ok(!!compared && compared.textContent.includes(`${money(Math.abs(gap))} less than flying direct`) && compared.textContent.includes(money(500)), 'the comparison says how much less the stop costs than the live direct flight');
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok(!overlay(), 'Escape closes the window');

  // The same stop again: the page asks again, and the server's cache keeps it free
  button0.click();
  await tick(120);
  ok(liveAsked.length - before === 5, 'opening it again asks the server again (the server, not the page, keeps answers)');
  d.querySelector('.itin-close').click();
  ok(!overlay(), 'the cross closes the window');

  // No dates picked: a day a month ahead is used, and the window says so
  w.eval(`LAY.depart = ''`);
  const lenBefore = liveAsked.length;
  [...w.eval('layCard')(city).querySelectorAll('button')].find((b) => b.textContent.includes('Book flights through')).click();
  await tick(120);
  const first = liveAsked[lenBefore].get('depart');
  const inDays = Math.round((new Date(first) - new Date(new Date().toISOString().slice(0, 10))) / 864e5);
  ok(inDays === 30 && /You have not picked dates yet/.test(overlay().textContent), `no date: searches ${first}, 30 days ahead, and says so`);
  d.querySelector('.itin-close').click();
  w.eval(`LAY.depart = '2026-12-20'`);

  // Things that go wrong
  liveAnswer = () => Promise.resolve({ status: 503, body: { detail: { code: 'not_configured', message: 'x' } } });
  [...w.eval('layCard')(city).querySelectorAll('button')].find((b) => b.textContent.includes('Book flights through')).click();
  await tick(120);
  ok(/not switched on/.test(overlay().textContent) && !overlay().querySelector('.pill') && !/Both flights, cheapest/.test(overlay().textContent), 'live prices off: says so, no retry, no made-up total');
  d.querySelector('.itin-close').click();
  liveAnswer = () => Promise.resolve({ status: 502, body: { detail: { code: 'upstream', message: 'Google did not answer.' } } });
  [...w.eval('layCard')(city).querySelectorAll('button')].find((b) => b.textContent.includes('Book flights through')).click();
  await tick(120);
  const retries = () => [...overlay().querySelectorAll('button')].filter((b) => b.textContent === 'Try again');
  ok(overlay().textContent.includes('Google did not answer.') && retries().length === 2, 'a failed search shows the server\'s reason and a retry button for each flight');
  liveAnswer = (q) => Promise.resolve({ status: 200, body: priced(q.get('origin') === 'Dubai' ? 210 : 190) });
  const n = liveAsked.length;
  retries()[0].click();
  await tick(120);
  ok(liveAsked.length === n + 1 && retries().length === 1 && !/Both flights, cheapest/.test(overlay().textContent), 'retrying one flight searches only that flight; no total until both are in');
  retries()[0].click();
  await tick(120);
  ok(liveAsked.length === n + 2 && overlay().textContent.includes('Both flights, cheapest'), 'retrying the other flight completes the total');
  d.querySelector('.itin-close').click();

  // Closing while the answers are still on their way leaves nothing behind
  let late;
  liveAnswer = () => new Promise((resolve) => { late = () => resolve({ status: 200, body: priced(200) }); });
  [...w.eval('layCard')(city).querySelectorAll('button')].find((b) => b.textContent.includes('Book flights through')).click();
  await tick(30);
  d.querySelector('.itin-close').click();
  late();
  await tick(60);
  ok(!overlay() && d.querySelectorAll('.itin-overlay').length === 0, 'closed while loading: no window comes back');
  liveAnswer = (q) => Promise.resolve({ status: 200, body: priced(190) });

  // A same-day change is high risk
  answer = () => Promise.resolve(sample.same_day);
  w.eval(`$('lay-nights').value = '0'`);
  await search();
  ok(asked[asked.length - 1].get('nights') === '0', 'same-day change: nights=0 sent');
  const hub0 = Object.keys(sample.same_day.hubs)[0];
  const card0 = w.eval('layCard')(w.eval(`CITIES.find((c) => c.name === ${JSON.stringify(hub0)})`));
  ok(card0.textContent.includes('High risk') && !!card0.querySelector('.lay-risk.is-high') && !card0.textContent.includes('estimates, for one person'), 'same-day: high risk and no nights charged');

  // Nobody's passports: no entry check, and the page says so
  w.eval('layTravellers.list = () => [null]');
  answer = () => Promise.resolve(sample.nobody);
  w.eval(`$('lay-nights').value = '1'`);
  await search();
  ok(asked[asked.length - 1].getAll('passport').length === 0, 'no passports sent when none are picked');
  ok(/Add passports to check/.test(note()) && !/Not shown, because/.test(note()), 'note asks for passports and has nothing hidden for a visa');
  const cardN = w.eval('layCard')(w.eval(`CITIES.find((c) => c.name === ${JSON.stringify(Object.keys(sample.nobody.hubs)[0])})`));
  ok(/search again to check/.test(cardN.textContent), 'card: asks for nationalities instead of inventing a visa line');

  // The server cannot be reached: nothing is made up
  answer = () => Promise.reject(new Error('down'));
  await search();
  ok(/could not be loaded/.test(note()), 'server down: says so');
  ok(fake.dots.filter((i) => i.kind === 'option').length === 0 && w.eval('LAY.legs.size') === 0 && w.eval('LAY.direct') === 0, 'server down: no stops and no invented prices');
  ok(!button.disabled, 'server down: the button is free again');

  // An older search never draws over a newer one
  let release;
  answer = () => new Promise((resolve) => { release = () => resolve(sample.same_day); });
  d.getElementById('lay-form').dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));   // slow search
  await tick(30);
  const slow = release;
  answer = () => Promise.resolve(sample.nobody);
  await search();                                                       // fast search that finishes first
  const after = w.eval('LAY.legs.size');
  slow();
  await tick(60);
  ok(after === Object.keys(sample.nobody.hubs).length && w.eval('LAY.legs.size') === after, 'a slow older search does not overwrite the newer one');
  ok(!button.disabled && !button.classList.contains('is-busy'), 'button state follows the newest search');

  process.exit(process.exitCode || 0);
});
