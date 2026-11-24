// Renders the real page in jsdom and draws the Book flights results from a live answer. Needs: npm i jsdom (anywhere), then
//   python -m tools.live_sample > /tmp/live.json
//   JSDOM=/path/to/node_modules/jsdom node tools/check_flight_page.js /tmp/live.json
// The fonts and map library fail to load without a network; that is expected.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const fs = require('fs');
const repo = process.env.REPO || process.cwd();
const live = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/live.json', 'utf8'));
const cost = JSON.parse(fs.readFileSync(process.argv[3] || '/tmp/cost.json', 'utf8'));
const costTrip = JSON.parse(fs.readFileSync(process.argv[4] || '/tmp/cost_trip.json', 'utf8'));
live.checked_at = '2026-11-24T14:20:00+00:00';
live.cached = false;
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push(String(e.message || e).slice(0, 160)));
const opened = [];
const asked = [];   // what the page sent to /api/trip-cost
JSDOM.fromFile(path.join(repo, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(window) {
    window.fetch = (url, options) => {
      if (String(url).includes('/api/trip-cost')) {
        asked.push(JSON.parse(options.body));
        const answer = JSON.parse(options.body).travellers.length ? costTrip : cost;
        return Promise.resolve({ ok: true, json: () => Promise.resolve(answer) });
      }
      return Promise.reject(new Error('no network in this test'));
    };
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
    window.scrollTo = () => {};
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.open = (...args) => { opened.push(args); return null; };
  },
}).then((dom) => new Promise((resolve) => dom.window.addEventListener('load', () => setTimeout(() => resolve(dom), 500)))).then(async (dom) => {
  const tick = () => new Promise((r) => setTimeout(r, 40));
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
  await tick();
  const cards = [...d.querySelectorAll('.fl-card:not(.cost-card)')];
  ok(cards.length === 2, `two live cards (${cards.length})`);
  const first = cards[0].textContent;
  ok(first.includes('flydubai') && first.includes('FZ 153') && first.includes('08:15') && first.includes('11:50') && first.includes('Direct'), 'first card: airline, number, real times, direct');
  ok(first.includes('Open on Google Flights'), 'card says it opens Google Flights');
  ok(!first.includes('Example'), 'live card is not an example');
  const kids = [...d.getElementById('flight-result').children].map((c) => c.className);
  ok(kids.indexOf('fl-city') === 1 && kids.indexOf('fl-source') === 2, `order: title, destination card, price panel (${kids.slice(0, 4).join(', ')})`);
  // The cost of the whole trip
  const panel = d.querySelector('.cost-card:not(.is-waiting)');
  ok(!!panel && !d.querySelector('.cost-card.is-waiting'), 'trip cost panel is drawn once the server answers');
  ok(asked.length === 1 && asked[0].stops.length === 1 && asked[0].stops[0].name === 'Baku' && asked[0].stops[0].nights === 7, 'asks the server for Baku, 7 nights');
  const cheapestLive = Math.min(...live.options.map((o) => o.price));
  ok(asked[0].flight.basis === 'live' && asked[0].flight.eur === cheapestLive, `sends the cheapest live flight (${cheapestLive}) as live`);
  ok(['Flights', 'Stay', 'Food', 'Local transport', 'Visa'].every((l) => panel.textContent.includes(l)), 'panel has a line each for flights, stay, food, transport and visa');
  ok(!!panel.querySelector('.cost-chip.is-live') && panel.querySelectorAll('.cost-chip.is-estimate').length === 3, 'flights say Live; stay, food and transport say Estimate');
  ok(!!panel.querySelector('.cost-chip.is-unknown') && panel.textContent.includes('Not in the total yet'), 'visa says Not priced and the panel names what is left out');
  ok(panel.querySelector('.cost-total').textContent.includes('Total per person, so far'), 'an incomplete total says so');
  ok(d.getElementById('flight-result').children.length > 3 && [...d.getElementById('flight-result').children].findIndex((c) => c.querySelector && c.querySelector('.cost-card') || c.classList.contains('cost-slot')) < [...d.getElementById('flight-result').children].findIndex((c) => c.classList.contains('fl-sort')), 'panel sits above the sort tabs');
  ok(!d.querySelector('.fl-detail') && !d.querySelector('.fl-choose') && !d.querySelector('.fl-chevron'), 'no expandable details');
  cards[1].querySelector('.fl-main').click();
  ok(!d.querySelector('.fl-card.is-open') && !d.querySelector('.fl-detail'), 'clicking a card does not open details');
  ok(opened.length === 1 && opened[0][0].startsWith('https://www.google.com/travel/flights/search?tfs=') && opened[0][2] === 'noopener', 'clicking a card opens its Google Flights link');
  cards[0].querySelector('.fl-star').click();
  await tick();
  ok(opened.length === 1, 'the star does not open a link');
  ok(asked.length === 1 && !!d.querySelector('.cost-card:not(.is-waiting)'), 'redrawing the list reuses the answer instead of asking again');
  ok(!!d.querySelector('.fl-city'), 'destination card still there after starring');

  // The fallback: a problem and no live answer shows examples that do not link anywhere
  w.eval('showFlightList')({ ...search, live: null, liveProblem: { code: 'not_configured' } });
  await tick();
  ok(asked.length === 2 && asked[1].flight.basis === 'cached' && Math.round(asked[1].flight.eur) === Math.round(136 * 1.7), 'without live prices it sends the cached fare, doubled for a return, as cached');
  const sample = [...d.querySelectorAll('.fl-card:not(.cost-card)')];
  ok(sample.length === 6 && sample[0].textContent.includes('Example') && !d.querySelector('.fl-out'), 'fallback: six example cards, no links');
  ok(!!d.querySelector('.fl-city') && d.querySelector('.fl-source').textContent.includes('not switched on'), 'fallback: destination card and the reason');

  // No flights at all: the destination card stays
  w.eval('showFlightList')({ ...search, live: { ...live, options: [] } });
  await tick();
  ok(asked.length === 2 && !d.querySelector('.cost-card'), 'no flights: no cost panel and nothing asked');
  ok(d.getElementById('flight-result').textContent.includes('no flights') && !!d.querySelector('.fl-city'), 'empty answer says so and keeps the destination card');
  // The Book this trip page: the same breakdown, with each traveller's own visa
  const stop = { name: 'Berlin', country: 'Germany', wiki: 'Berlin', lat: 52.5, lon: 13.4 };
  const trip = {
    id: 't1', origin: 'Spain, Egypt', origins: [{ name: 'Spain', flights: 380 }, { name: 'Egypt', flights: 420 }], nationalities: ['Spain', 'Egypt'],
    stops: [stop], nights: 3, dates: null, people: 2, flights: 800, perPerson: 650, total: 1300,
    flightBasis: 'cached', flightsAsOf: '2026-11-20T10:00:00+00:00',
    days: [{ from: 1, to: 3, city: { name: 'Berlin', wiki: 'Berlin', highlights: [] } }],
    travellers: [{ name: 'Gon', origin: 'Spain', passports: ['Spain'] }, { name: 'Omar', origin: 'Egypt', passports: ['Egypt'] }],
  };
  const before = asked.length;
  w.eval('renderBookTrip')(trip);
  await tick();
  const sent = asked[before];
  ok(!!sent && sent.stops[0].name === 'Berlin' && sent.stops[0].nights === 3, 'trip page asks for Berlin, 3 nights');
  ok(sent.flight.basis === 'cached' && sent.flight.eur === 400 && sent.flight.checked_at === '2026-11-20T10:00:00+00:00', 'flights: the average per person (800 / 2), cached, with the day it was seen');
  ok(sent.travellers.length === 2 && sent.travellers[1].passports[0] === 'Egypt' && sent.travellers[1].origin === 'Egypt', 'sends each traveller with passport and origin');
  const tripCard = d.querySelector('#book-body .cost-card');
  ok(!!tripCard && tripCard.querySelector('.cost-chip.is-cached') && tripCard.querySelector('.cost-chip.is-published'), 'trip page: flights Cached, visa Published fee');
  const visas = tripCard.querySelector('.cost-visas');
  ok(!!visas && visas.textContent.includes('Omar') && visas.textContent.includes('Berlin') && visas.textContent.includes('€90'), 'Omar pays a €90 Schengen visa');
  const link = visas.querySelector('a');
  ok(!!link && link.href.includes('auswaertiges-amt.de') && link.textContent.includes('EUR 90') && link.textContent.includes('checked'), 'the fee links to the page it came from, with the day it was checked');
  ok(tripCard.querySelector('.cost-total').textContent.includes('Total per person') && !tripCard.querySelector('.cost-total').textContent.includes('so far'), 'a complete total says Total per person');
  ok(d.getElementById('book-body').textContent.includes('no visa'), 'the older totals now say they leave visa out');
  process.exit(process.exitCode || 0);
});
