// Renders the real page in jsdom and checks the trip deck against the server's real decks. Needs: npm i jsdom (anywhere), then
//   python -m tools.deck_sample > /tmp/deck.json
//   JSDOM=/path/to/node_modules/jsdom node tools/check_deck_page.js /tmp/deck.json
// The network is faked: /api/trip-deck, Wikipedia, Commons, the booking link and the country outlines.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const fs = require('fs');
const repo = process.env.REPO || process.cwd();
const sample = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/deck.json', 'utf8'));
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push(String(e.message || e).slice(0, 160)));

const posted = [];      // what the page asked of /api/trip-deck
const opened = [];      // windows opened
const booking = [];     // booking link requests
let printed = 0;
const pptxPosted = [];  // what the page asked of /api/trip-deck/pptx
const downloads = [];   // files the page saved
let pptxAnswer = () => ({ status: 200 });
let deckAnswer = () => ({ status: 200, body: sample.group });
// Wikipedia answers by search text; a query with "nothing" finds no article, one with "nolicence" has a picture but no readable licence
const wiki = (q) => {
  if (/nothing/i.test(q)) return { query: { pages: {} } };
  const name = q.replace(/\W+/g, '_');
  return { query: { pages: { 1: { title: `Article ${name}`, pageimage: `${name}.jpg`, thumbnail: { source: `https://upload.wikimedia.org/${name}.jpg` } } } } };
};
const commons = (title) => {
  if (/nolicence/i.test(title)) return { query: { pages: { '-1': { missing: '' } } } };
  return { query: { pages: { 7: { imageinfo: [{ extmetadata: {
    Artist: { value: '<a href="https://x/y">Jane <b>Doe</b></a><img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>' },
    LicenseShortName: { value: 'CC BY-SA 4.0' }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' } } }] } } } };
};
const outlines = { features: [
  { geometry: { type: 'Polygon', coordinates: [[[10, 50], [16, 50], [16, 54], [10, 54], [10, 50]]] } },
  { geometry: { type: 'MultiPolygon', coordinates: [[[[12, 48], [19, 48], [19, 51], [12, 51], [12, 48]]]] } },
  { geometry: { type: 'Polygon', coordinates: [[[-120, 30], [-110, 30], [-110, 40], [-120, 40], [-120, 30]]] } },
] };

JSDOM.fromFile(path.join(repo, 'index.html'), {
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(window) {
    const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
    window.fetch = (url, options = {}) => {
      const u = String(url);
      if (u.includes('/api/trip-deck/pptx')) {
        pptxPosted.push(JSON.parse(options.body));
        const a = pptxAnswer();
        return Promise.resolve({ ok: a.status < 400, status: a.status, json: () => Promise.resolve(a.body || {}), blob: () => Promise.resolve({ size: 10 }) });
      }
      if (u.includes('/api/trip-deck')) {
        posted.push(JSON.parse(options.body));
        const a = deckAnswer();
        return json(a.status, a.body);
      }
      if (u.includes('en.wikipedia.org/w/api.php')) return json(200, wiki(new URL(u).searchParams.get('gsrsearch')));
      if (u.includes('commons.wikimedia.org/w/api.php')) return json(200, commons(new URL(u).searchParams.get('titles')));
      if (u.includes('data/countries.geo.json')) return json(200, outlines);
      if (u.includes('/api/book/stay')) {
        booking.push(new URL(u, 'http://x').searchParams);
        return json(200, { url: 'https://www.booking.com/x', tracking: 'none', assumed_date: false });
      }
      return Promise.reject(new Error('no network in this test'));
    };
    window.open = (...args) => { opened.push(args); return { location: {}, close() {} }; };
    window.print = () => { printed += 1; };
    window.URL.createObjectURL = () => 'blob:detour-test';
    window.URL.revokeObjectURL = () => {};
    window.HTMLAnchorElement.prototype.click = function () { downloads.push({ href: this.href, name: this.download }); };
    window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
    window.scrollTo = () => {};
    window.HTMLElement.prototype.scrollIntoView = () => {};
  },
}).then((dom) => new Promise((resolve) => dom.window.addEventListener('load', () => setTimeout(() => resolve(dom), 500)))).then(async (dom) => {
  const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
  const w = dom.window;
  const d = w.document;
  const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
  const text = (node) => node.textContent.replace(/\s+/g, ' ').trim();
  const real = errors.filter((e) => !e.includes('Could not load'));
  ok(real.length === 0, `no script errors while the page loads ${real.length ? JSON.stringify(real.slice(0, 2)) : ''}`);
  const click = (node) => node.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
  const key = (k) => d.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true }));
  const open = (deck) => { w.__d = deck; w.eval('openDeckWith(window.__d)'); };

  // ---- asking the server
  w.L = {};
  let res = await w.eval(`loadTripDeck({ stops: [{ name: 'Berlin', nights: 3 }] })`);
  ok(res.ok && res.data.title === sample.group.title && posted[0].stops[0].name === 'Berlin', 'loadTripDeck posts the trip and returns the deck');
  deckAnswer = () => ({ status: 400, body: { detail: 'Unknown place: Atlantis' } });
  res = await w.eval(`loadTripDeck({ stops: [] })`);
  ok(!res.ok && res.message === 'Unknown place: Atlantis', 'a refused request gives the server\'s reason');
  deckAnswer = () => ({ status: 422, body: { detail: [{ msg: 'bad' }] } });
  res = await w.eval(`loadTripDeck({ stops: [] })`);
  ok(!res.ok && /422/.test(res.message), 'a validation error gives a plain message, not an object');
  deckAnswer = () => ({ status: 200, body: sample.group });

  // ---- what a trip sends
  const trip = { stops: [{ name: 'Berlin' }, { name: 'Prague' }], nights: 5, people: 2, flights: 600, flightBasis: 'cached', flightsAsOf: '2026-11-20T10:00:00+00:00',
    dates: { from: '2027-03-30', to: '2027-04-04' }, travellers: [{ name: 'Gon', passports: ['Spain'], origin: 'Dubai' }, { name: 'Omar', passports: ['Egypt'], origin: 'Cairo' }],
    days: [{ from: 1, to: 3, city: { name: 'Berlin' } }, { from: 4, to: 5, city: { name: 'Prague' } }] };
  w.__trip = trip;
  const opts = w.eval('tripDeckOptions(window.__trip)');
  ok(JSON.stringify(opts.stops) === JSON.stringify([{ name: 'Berlin', nights: 3 }, { name: 'Prague', nights: 2 }]), 'the stops carry their nights');
  ok(opts.flight.eur === 300 && opts.flight.basis === 'cached' && opts.depart === '2027-03-30' && opts.people === 2, 'flight is the average per person, with its basis and the start date');
  ok(opts.travellers.length === 2 && opts.travellers[1].origin === 'Cairo' && opts.travellers[1].passports[0] === 'Egypt', 'travellers carry passports and origins');
  trip.flights = 0; trip.dates = null;
  const bare = w.eval('tripDeckOptions(window.__trip)');
  ok(bare.flight === null && bare.depart === null, 'no flight price and no dates are sent as nothing');
  trip.flights = 600; trip.dates = { from: new w.Date(2027, 2, 30), to: new w.Date(2027, 3, 4) };
  ok(w.eval('tripDeckOptions(window.__trip)').depart === '2027-03-30', 'a Date start is sent as an ISO day');

  // ---- saved discounts
  w.eval(`window.__acc = { discounts: [{ kind: 'airline', airline: 'Emirates', percent: 10, where: 'Dubai' }, { kind: 'hotel', fixed: 20, where: 'Spain' }, { kind: 'airline', airline: ANY_AIRLINE, percent: 5, where: ANYWHERE }] }; currentAccount = () => window.__acc;`);
  const disc = w.eval('deckDiscounts()');
  ok(disc[0] === '10% off, Emirates from Dubai' && /off, hotels in Spain/.test(disc[1]) && disc[2] === '5% off, any airline', `discounts read as plain lines ${JSON.stringify(disc)}`);
  w.eval('currentAccount = () => null');
  ok(w.eval('deckDiscounts()').length === 0, 'signed out: no discounts');

  // ---- opening the deck
  const opening = await w.eval(`openDeck({ stops: [{ name: 'Berlin', nights: 3 }, { name: 'Prague', nights: 2 }] })`);
  ok(opening.ok, 'openDeck opens the deck');
  ok(posted[posted.length - 1].discounts && !('depart' in posted[posted.length - 1]), 'discounts are always sent, an empty start date is not');
  const slides = [...d.querySelectorAll('.deck-slide')];
  ok(!!d.querySelector('.deck-overlay') && slides.length === 9, 'nine slides');
  ok(slides.map((s) => s.id).join() === 'deck-cover,deck-route,deck-visa,deck-cost,deck-days,deck-stay,deck-photos,deck-tips,deck-checklist', 'in the order of the spec');
  ok(d.body.classList.contains('has-deck') && d.querySelector('.deck').getAttribute('role') === 'dialog', 'a dialog, and the page is marked for printing');
  ok(slides.every((s) => s.getAttribute('aria-label')), 'every slide is labelled');

  // ---- moving between slides
  const dots = [...d.querySelectorAll('.deck-dot')];
  const prevB = d.querySelector('[aria-label="Previous slide"]');
  const nextB = d.querySelector('[aria-label="Next slide"]');
  ok(dots.length === 9 && dots[0].classList.contains('is-on') && prevB.disabled && !nextB.disabled, 'starts on the cover, no previous');
  click(nextB);
  ok(dots[1].classList.contains('is-on') && dots[1].getAttribute('aria-current') === 'true' && !dots[0].hasAttribute('aria-current'), 'next goes to the route');
  key('ArrowRight'); key('ArrowRight');
  ok(dots[3].classList.contains('is-on'), 'the right arrow key moves on');
  key('ArrowLeft');
  ok(dots[2].classList.contains('is-on'), 'the left arrow key moves back');
  click(dots[8]);
  ok(dots[8].classList.contains('is-on') && nextB.disabled && !prevB.disabled, 'a dot jumps to a slide; the last has no next');
  key('ArrowRight');
  ok(dots[8].classList.contains('is-on'), 'no going past the end');
  click(dots[0]);

  // ---- cover
  const cover = d.getElementById('deck-cover');
  ok(text(cover.querySelector('.deck-cover-title')) === 'Berlin → Prague' && /Germany, Czechia/.test(text(cover)), 'cover: the places and countries');
  ok(/Nights5/.test(text(cover)) && /2027-03-30 to 2027-04-04/.test(text(cover)) && /Travellers3/.test(text(cover)), 'cover: nights, dates, travellers');
  ok(/Per person€/.test(text(cover)), 'cover: the total per person');
  ok(/not legal advice/i.test(text(cover)), 'cover: the visa and price disclaimer');

  // ---- route
  const route = d.getElementById('deck-route');
  const svg = route.querySelector('svg.deck-map');
  ok(svg.querySelectorAll('.deck-start').length === 3 && svg.querySelectorAll('.deck-stop').length === 2, 'route: three start points, two stops');
  ok(svg.querySelectorAll('.deck-line.is-start').length === 3 && svg.querySelectorAll('.deck-line:not(.is-start)').length === 1, 'route: a line from each start, and one between the stops');
  ok([...svg.querySelectorAll('.deck-stop-n')].map((n) => n.textContent).join() === '1,2', 'route: the stops are numbered in order');
  ok(['Dubai', 'Cairo', 'Madrid', 'Berlin', 'Prague'].every((n) => text(svg).includes(n)), 'route: every place is labelled');
  const pts = [...svg.querySelectorAll('circle')].map((c) => [+c.getAttribute('cx'), +c.getAttribute('cy')]);
  ok(pts.every(([x, y]) => x >= 0 && x <= 640 && y >= 0 && y <= 340), 'route: every point is inside the map');
  const stopDots = svg.querySelectorAll('.deck-stop');
  ok(+stopDots[1].getAttribute('cx') > +stopDots[0].getAttribute('cx') - 1 && +stopDots[1].getAttribute('cy') > +stopDots[0].getAttribute('cy'), 'route: Prague is south-east of Berlin');
  await tick();
  const land = svg.querySelectorAll('.deck-land path');
  ok(land.length === 2, `route: the two outlines in view are drawn, the far one is not (${land.length})`);
  ok(/Start: Dubai/.test(text(route)) && /1\. Berlin/.test(text(route)) && /3 nights/.test(text(route)), 'route: the list beside the map');

  // ---- visa
  const visa = d.getElementById('deck-visa');
  const people = [...visa.querySelectorAll('.deck-card')];
  ok(people.length === 2, 'visa: a card for each traveller with a passport');
  const gonCard = text(people[0]); const omarCard = text(people[1]);
  ok(/Gon/.test(gonCard) && /Flying from Dubai/.test(gonCard) && /Visa free/.test(gonCard) && /Visa fees: nothing to pay/.test(gonCard), 'visa: Gon is visa free');
  ok(/Omar/.test(omarCard) && /Visa needed/.test(omarCard) && /Apply at the embassy/.test(omarCard), 'visa: Omar needs a visa and is told what to do');
  ok(people[1].querySelector('.deck-chip.is-visa') && people[0].querySelector('.deck-chip.is-free'), 'visa: the chips are coloured by group');
  ok(/No passport added for Sam/.test(text(visa)), 'visa: a traveller with no passport is named, not guessed');
  const feeLink = people[1].querySelector('.deck-fee a');
  ok(/€|\$|£/.test(omarCard) && feeLink && feeLink.target === '_blank' && feeLink.rel === 'noopener' && /^https:/.test(feeLink.href), 'visa: the fee comes with its official page');

  // ---- cost
  const cost = d.getElementById('deck-cost');
  const rows = [...cost.querySelectorAll('.deck-cost-row')];
  ok(rows.length === 6 && /Flights/.test(text(rows[0])) && /Cached/.test(text(rows[0])) && /Estimate/.test(text(rows[1])), 'cost: five lines and a total, each with how sure it is');
  ok(/Total/.test(text(rows[5])) && rows[5].textContent.includes(w.eval(`money(${sample.group.slides[3].total_eur})`)), 'cost: the total is the server\'s total');

  // ---- days
  const days = [...d.getElementById('deck-days').querySelectorAll('.deck-day')];
  ok(days.length === 6 && /Day 1/.test(text(days[0])) && /Arrive in Berlin/.test(text(days[0])) && /30 Mar/.test(text(days[0])), 'days: six days, dated');
  ok(/On to Prague/.test(text(days[3])) && /Travel from Berlin to Prague/.test(text(days[3])) && /Departure day/.test(text(days[5])), 'days: the travel day and the departure day');
  ok(days.every((x) => x.querySelectorAll('li').length >= 1), 'days: every day has something in it');
  ok(/not a booked plan/.test(text(d.getElementById('deck-days'))), 'days: says it is an idea');

  // ---- stays
  const stay = d.getElementById('deck-stay');
  const stayCards = [...stay.querySelectorAll('.deck-card')];
  ok(stayCards.length === 2 && /3 nights · about/.test(text(stayCards[0])) && stayCards[0].querySelectorAll('.deck-rows li').length >= 1, 'stays: a card for each place, with areas');
  ok(/no hotel data/.test(text(stay)), 'stays: says there are no hotel names');
  click(stayCards[1].querySelector('button.book-link'));
  await tick();
  const q = booking[0];
  ok(q && q.get('city') === 'Prague' && q.get('checkin') === '2027-04-02' && q.get('checkout') === '2027-04-04' && q.get('adults') === '3', `stays: the button asks for the right booking page (${q && q.toString()})`);

  // ---- photos
  await tick(200);
  const photos = [...d.getElementById('deck-photos').querySelectorAll('.deck-photo')];
  ok(photos.length === 6 && photos.every((p) => !p.classList.contains('is-loading')), 'photos: six, all finished loading');
  ok(photos.every((p) => /upload\.wikimedia\.org/.test(p.querySelector('.deck-photo-img').style.backgroundImage)), 'photos: each shows its picture');
  const credit = photos[0].querySelector('.deck-credit');
  ok(/^Photo: Jane Doe, CC BY-SA 4\.0 · /.test(text(credit)) && credit.querySelector('a').href.startsWith('https://creativecommons.org/'), 'photos: author and licence, the licence linked');
  ok(!w.__pwned && !credit.querySelector('script, img'), 'photos: HTML in the author field is read as text, never run');
  ok(/from the Wikipedia article Article /.test(text(credit)) && /Wikimedia Commons/.test(text(credit)), 'photos: says which article and where it is from');
  ok(/Berlin/.test(text(photos[0].querySelector('figcaption'))), 'photos: captioned with the place');
  const banner = d.querySelector('.deck-banner');
  ok(banner.classList.contains('has-photo') && /wikimedia/.test(banner.style.backgroundImage) && d.querySelector('.deck-banner-credit .deck-credit'), 'cover: the first photo is the banner, with its credit');

  // photos that fail, and a licence that cannot be read
  const odd = JSON.parse(JSON.stringify(sample.solo));
  odd.slides.find((s) => s.kind === 'photos').items = [
    { stop: 'Istanbul', name: 'Nothing here', query: 'Nothing here Istanbul' },
    { stop: 'Istanbul', name: 'Nolicence view', query: 'Nolicence view Istanbul' },
  ];
  open(odd);
  await tick(200);
  const oddPhotos = [...d.getElementById('deck-photos').querySelectorAll('.deck-photo')];
  ok(oddPhotos[0].classList.contains('is-empty') && !oddPhotos[0].querySelector('.deck-credit'), 'photos: no article found shows an empty frame, with no credit');
  const unread = oddPhotos[1].querySelector('.deck-credit');
  ok(/licence not read/.test(text(unread)) && /commons\.wikimedia\.org\/wiki\/File:/.test(unread.querySelector('a').href), 'photos: an unreadable licence says so and links to the file page');
  ok(d.querySelectorAll('.deck-overlay').length === 1, 'opening a second deck replaces the first');

  // ---- tips, checklist
  open(sample.group);
  const tips = d.getElementById('deck-tips');
  ok(/biggest part/.test(text(tips)) && /Berlin:/.test(text(tips)) && /10% off, Emirates, from Dubai/.test(text(tips)), 'tips: the biggest cost, the city tips, the saved discounts');
  const checklist = d.getElementById('deck-checklist');
  const boxes = checklist.querySelectorAll('input[type=checkbox]');
  ok(boxes.length >= 8 && [...checklist.querySelectorAll('h4')].map((h) => h.textContent).join() === 'Before you book,Book,Before you fly', 'checklist: three groups of tick boxes');
  ok(/Omar: Visa needed/.test(text(checklist)) && /3 nights in Berlin/.test(text(checklist)), 'checklist: the visa step and the nights to book');
  boxes[0].click();
  ok(boxes[0].checked, 'checklist: a box can be ticked');

  // ---- the solo deck: incomplete cost and no dates
  open(sample.solo);
  const solo = d.getElementById('deck-cost');
  ok(/Total so far/.test(text(solo)) && /Not in the total/.test(text(solo)), 'cost: an incomplete trip says "total so far" and what is left out');
  ok(/Not set/.test(text(d.getElementById('deck-cover'))), 'cover: no dates says so');
  ok(/dates about a month away/.test(text(d.getElementById('deck-stay'))), 'stays: no dates says the search dates are assumed');
  ok(![...d.getElementById('deck-days').querySelectorAll('.deck-day header')].some((h) => /\d{1,2} \w{3}/.test(h.textContent)), 'days: no dates, none shown');

  // ---- print, close
  click(d.querySelector('.deck-actions .pill'));
  ok(printed === 1, 'the print button prints the deck');
  click(d.querySelector('.deck-actions .itin-close'));
  ok(!d.querySelector('.deck-overlay') && !d.body.classList.contains('has-deck'), 'close removes the deck and the print mark');
  open(sample.solo);
  key('Escape');
  ok(!d.querySelector('.deck-overlay'), 'Escape closes it');
  open(sample.solo);
  click(d.querySelector('.deck-overlay'));
  ok(!d.querySelector('.deck-overlay'), 'a click outside closes it');
  key('ArrowRight');   // no deck open: must not throw
  ok(errors.filter((e) => !e.includes('Could not load')).length === 0, 'no script errors while using it');

  // ---- the PowerPoint
  open(sample.group);
  ok(!d.querySelector('.deck-pptx'), 'a deck with no trip behind it has no PowerPoint button');
  await w.eval(`openDeck({ stops: [{ name: 'Berlin', nights: 3 }, { name: 'Prague', nights: 2 }], travellers: [{ name: 'Gon', passports: ['Spain'], origin: 'Dubai' }] })`);
  await tick(200);
  const pptx = d.querySelector('.deck-pptx');
  ok(!!pptx && pptx.textContent === 'PowerPoint', 'a deck opened from a trip has a PowerPoint button');
  click(pptx);
  ok(pptx.disabled && /Making the file/.test(pptx.textContent), 'the button says it is working');
  await tick(200);
  const sent = pptxPosted[0];
  ok(sent && sent.stops[0].name === 'Berlin' && sent.travellers[0].origin === 'Dubai' && Array.isArray(sent.discounts), 'the PowerPoint request carries the same trip');
  ok(sent.photos.length === 6 && sent.photos.every((p) => /^https:\/\/upload\.wikimedia\.org\//.test(p.url) && /^Photo: Jane Doe, CC BY-SA 4\.0/.test(p.credit) && p.query), 'it sends each photo with its credit line');
  ok(downloads.length === 1 && downloads[0].name === 'detour-Berlin-to-Prague.pptx' && downloads[0].href === 'blob:detour-test', `the file is saved as ${downloads[0] && downloads[0].name}`);
  ok(!pptx.disabled && pptx.textContent === 'PowerPoint' && d.querySelector('.deck-export-note').hidden, 'the button is ready again');
  pptxAnswer = () => ({ status: 400, body: { detail: 'Unknown place: Atlantis' } });
  click(pptx);
  await tick(200);
  const note = d.querySelector('.deck-export-note');
  ok(!note.hidden && /Could not make the PowerPoint: Unknown place: Atlantis/.test(note.textContent) && downloads.length === 1, 'a refusal is explained and nothing is saved');
  ok(!pptx.disabled, 'and the button can be pressed again');
  pptxAnswer = () => ({ status: 200 });
  click(pptx);
  await tick(200);
  ok(d.querySelector('.deck-export-note').hidden && downloads.length === 2, 'a later success clears the message');
  click(d.querySelector('.deck-actions .itin-close'));

  // ---- the button
  deckAnswer = () => ({ status: 400, body: { detail: 'Unknown place: Atlantis' } });
  const wrap = w.eval(`deckButton(() => ({ stops: [{ name: 'Atlantis', nights: 1 }], travellers: [] }))`);
  d.body.appendChild(wrap);
  const before = posted.length;
  click(wrap.querySelector('button'));
  await tick();
  ok(posted.length === before + 1 && !d.querySelector('.deck-overlay') && /Could not build the deck: Unknown place: Atlantis/.test(text(wrap)), 'the button says why when the deck cannot be built');
  ok(!wrap.querySelector('button').disabled, 'the button can be pressed again');
  deckAnswer = () => ({ status: 200, body: sample.group });
  click(wrap.querySelector('button'));
  await tick(100);
  ok(!!d.querySelector('.deck-overlay') && wrap.querySelector('.book-link-note').hidden, 'the button opens the deck when it can');

  // ---- the buttons are on the trip pages
  const card = (() => { try { return w.eval(`tripCard(Object.assign({ id: 't', origin: 'Dubai', nationalities: ['Spain'], perPerson: 400, total: 800, origins: [{ name: 'Dubai', flights: 600 }] }, window.__trip, { stops: [{ name: 'Berlin', country: 'Germany', wiki: 'Berlin' }, { name: 'Prague', country: 'Czechia', wiki: 'Prague' }], days: [{ from: 1, to: 3, city: { name: 'Berlin', highlights: ['a'] } }, { from: 4, to: 5, city: { name: 'Prague', highlights: ['b'] } }], dates: null }))`); } catch (e) { return String(e); } })();
  ok(typeof card !== 'string' && !!card.querySelector('.deck-btn'), `the trip card has a deck button ${typeof card === 'string' ? card : ''}`);
  ok(/route\.appendChild\(deckButton\(\(\) => tripDeckOptions\(trip\)\)\)/.test(fs.readFileSync(path.join(repo, 'plan.js'), 'utf8')), 'the booking page has a deck button');
}).catch((e) => { console.log('FAIL', e.stack || e); process.exitCode = 1; });
