// Renders the real page in jsdom and drives the AI planner (Plan a trip > AI planner). Needs: npm i jsdom (anywhere)
//   JSDOM=/path/to/node_modules/jsdom node tools/check_planner_page.js
// The network is faked: /api/planner/chat answers with whatever the test sets in `next`; no model is called.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const repo = process.env.REPO || process.cwd();
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push(String(e.message || e).slice(0, 160)));

const requests = [];
let next = { status: 200, body: { say: '', cards: [] }, delay: 0, reject: false };

const DEST = { type: 'destinations', nights: 5, travellers: 2, note: '', items: [
  { name: 'Porto', country: 'Portugal', country_code: 'PT', wiki: 'Porto', lat: 41.1, lon: -8.6, avg_pp_eur: 220, worst_pp_eur: 260, visa: 'free', visa_label: 'Visa free', basis: 'cached', snapshot_at: null },
  { name: 'Baku', country: 'Azerbaijan', country_code: 'AZ', wiki: 'Baku', lat: 40.4, lon: 49.8, avg_pp_eur: 310, worst_pp_eur: 310, visa: 'electronic', visa_label: 'e-Visa', basis: 'estimate', snapshot_at: null },
] };
const TRIP = { type: 'trip', nights: 6, people: 2,
  stops: [{ name: 'Porto', country: 'Portugal', country_code: 'PT', wiki: 'Porto', lat: 41.1, lon: -8.6, nights: 3 }, { name: 'Lisbon', country: 'Portugal', country_code: 'PT', wiki: 'Lisbon', lat: 38.7, lon: -9.1, nights: 3 }],
  travellers: [{ name: 'Gon', origin: 'Madrid', flight_eur: 120, flight_basis: 'cached' }, { name: 'Ana', origin: 'Dubai', flight_eur: 300, flight_basis: 'estimate' }],
  cost: { lines: [{ label: 'Flights', detail: 'from each city', eur: 210, basis: 'cached', source: '' }, { label: 'Stay', detail: '6 nights', eur: 180, basis: 'estimate', source: '' }], total_eur: 390, complete: false, unpriced: ['food'] },
  visa: [{ name: 'Ana', items: [{ country: 'Portugal', label: 'Visa free', status: 'F', eur: 0, detail: '' }] }] };
const VISA = { type: 'visa', destination: 'Tokyo', country: 'Japan', note: 'Check the official source.', rows: [
  { name: 'Gon', passport: 'Spain', status: 'F', label: 'Visa free', group: 'free', days: 90, fee_eur: 0, detail: '', source: '' },
  { name: 'Ana', passport: 'India', status: 'E', label: 'e-Visa', group: 'electronic', days: 30, fee_eur: 25, detail: '', source: '' }] };
const LAY = { type: 'layover', origin: 'Madrid', destination: 'Baku', nights: 1, direct_eur: 300, left_out: [], notes: ['Two tickets are not protected.'],
  stops: [{ name: 'Istanbul', flights_eur: 280, vs_direct_eur: -20, extra_eur: 40, ticket: 'two tickets', risk: 'high', priced_on: 'real' }] };

function boot() {
  return JSDOM.fromFile(path.join(repo, 'index.html'), {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(window) {
      const store = new Map();
      Object.defineProperty(window, 'localStorage', { configurable: true, value: {
        getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }, clear: () => store.clear() } });
      window.fetch = (url, options = {}) => {
        const u = new URL(String(url), 'http://x');
        if (u.pathname === '/api/planner/chat') {
          requests.push(JSON.parse(options.body));
          if (next.reject) return Promise.reject(new Error('down'));
          const { status, body, delay } = next;
          return new Promise((resolve) => setTimeout(() => resolve({ ok: status === 200, status, json: () => Promise.resolve(body) }), delay || 0));
        }
        if (u.hostname === 'en.wikipedia.org') {
          const reply = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
          if (u.pathname === '/w/api.php') return reply({ query: { search: /Charles Bridge/.test(u.searchParams.get('srsearch') || '') ? [{ title: 'Charles Bridge' }] : [] } });
          if (u.pathname.startsWith('/api/rest_v1/page/media-list/')) {
            const title = decodeURIComponent(u.pathname.split('/').pop());
            const n = title === 'Charles_Bridge' ? 2 : 0;
            return reply({ items: Array.from({ length: n }, (_, i) => ({ type: 'image', title: `File:Bridge${i}.jpg`, srcset: [{ src: `//upload.wikimedia.org/bridge${i}.jpg`, scale: '1x' }] })) });
          }
          return reply({});
        }
        return Promise.reject(new Error('no network in this test'));
      };
      window.matchMedia = window.matchMedia || (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
      window.scrollTo = () => {};
      window.HTMLElement.prototype.scrollIntoView = () => {};
    },
  }).then((dom) => new Promise((resolve) => dom.window.addEventListener('load', () => setTimeout(() => resolve(dom), 400))));
}

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const ok = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };

(async () => {
  const dom = await boot();
  const w = dom.window;
  const d = w.document;
  const real = errors.filter((e) => !e.includes('Could not load') && !e.includes('L is not defined'));
  ok(real.length === 0, `no script errors while the page loads ${real.length ? JSON.stringify(real.slice(0, 2)) : ''}`);

  w.eval(`commonTravellers = () => [{ name: 'Gon', you: true, nationalities: [{ name: 'Spain' }], origin: { name: 'Madrid' } }, { name: 'Ana', nationalities: [{ name: 'India' }], origin: { name: 'Dubai' } }, { name: 'Nobody', nationalities: [], origin: null }]`);
  w.location.hash = '#plan/ai-planner';
  await tick(80);
  const panel = d.querySelector('[data-tool-panel="ai-planner"]');
  ok(panel && !panel.hidden, 'the AI planner panel opens from the menu route');
  ok(d.querySelector('[data-tool="ai-planner"]').getAttribute('aria-current') === 'true', 'its menu item is the current one');
  ok(panel.classList.contains('plan-tool') && panel.lastElementChild === d.querySelector('.pl-thread') && d.querySelectorAll('.pl-top').length === 1, 'it uses the full-screen chat layout of Plan my trip, and the conversation is the last part of the panel');
  ok(!panel.querySelector('form, textarea, .ai-bar'), 'the planner has no bar of its own');
  const floatBar = d.querySelector('.helper-float');
  ok(floatBar && !floatBar.hidden && floatBar.querySelector('form.ai-bar textarea') && d.querySelectorAll('.helper-float:not([hidden])').length === 1, 'the bar is the usual floating AI bar of every other screen, shown once');
  ok(d.querySelectorAll('.pl-act.is-starter').length === 4, 'four starter questions are offered when the chat is empty');
  ok(d.querySelector('.pl-thread').getAttribute('role') === 'log', 'it has a text box and a log for the conversation');
  ok(d.querySelector('.pl-top .pill').hidden, 'New chat is hidden while the chat is empty');

  const type = async (text, wait = 80) => {
    d.querySelector('.helper-float textarea').value = text;
    d.querySelector('.helper-float form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await tick(wait);
  };

  // A first answer with the destinations card
  next = { status: 200, body: { say: 'Porto looks cheapest.', cards: [DEST] }, delay: 30 };
  await type('Where could we go for 5 nights? <b>x</b>', 10);
  ok(!!d.querySelector('.pl-msg.is-wait'), 'a busy line shows while the answer is on its way');
  await type('And a second one while it thinks', 5);
  ok(d.querySelector('.helper-float textarea').value === 'And a second one while it thinks' && requests.length === 1, 'a message typed while the answer is on its way waits in the bar and is not sent');
  d.querySelector('.helper-float textarea').value = '';
  await tick(120);
  ok(requests.length === 1 && requests[0].messages.length === 1 && requests[0].messages[0].role === 'user', 'one request with the person\'s message');
  ok(JSON.stringify(requests[0].travellers) === JSON.stringify([{ name: 'Gon', origin: 'Madrid', passports: ['Spain'], you: true }, { name: 'Ana', origin: 'Dubai', passports: ['India'], you: false }, { name: 'Nobody', origin: '', passports: [], you: false }]), 'everyone saved in the account goes along as an option, with whatever is known (name, city, passports) and which one is the person using the app: not as the party');
  ok(d.querySelector('.pl-msg.is-user .pl-text').textContent.includes('<b>x</b>') && !d.querySelector('.pl-msg.is-user b'), 'what the person typed is shown as text, not markup');
  ok(d.querySelector('.pl-msg.is-ai .pl-text').textContent === 'Porto looks cheapest.', 'the answer is shown');
  ok(d.querySelector('.pl-msg.is-ai > .pl-ai .ai-reply-head') && /Detour AI/.test(d.querySelector('.pl-ai .ai-reply-head').textContent), 'the answer is in the same kind of box as the helper\'s answer, with its Detour AI heading');
  ok(d.querySelector('.pl-msg.is-ai .pl-cards .pl-card') && d.querySelectorAll('.pl-msg.is-ai .pl-cards > .pl-card').length === 1, 'its card sits under its words');
  ok(d.querySelectorAll('.pl-dest .pl-tile').length === 2 && /€220/.test(d.querySelector('.pl-dest .pl-tile').textContent), 'the destinations card has its rows with euro prices');
  ok(d.querySelector('.pl-dest .pl-chip.is-free') && d.querySelector('.pl-dest .pl-chip.is-electronic'), 'visa chips follow the group');
  ok(d.querySelector('.pl-dest .cost-chip.is-cached') && d.querySelector('.pl-dest .cost-chip.is-estimate'), 'each price says whether it is cached or an estimate');
  ok(!d.querySelector('.pl-starters'), 'the starters are gone once the chat has begun');
  ok(!d.querySelector('.pl-top .pill').hidden, 'New chat shows');
  ok(JSON.parse(w.localStorage.getItem('detour.planner')).length === 2, 'the conversation is kept on this device');

  // Plan this sends a message
  next = { status: 200, body: { say: 'Here is Porto.', cards: [TRIP] }, delay: 0 };
  d.querySelector('.pl-dest .pl-tile .pl-act').click();
  await tick(100);
  ok(requests.length === 2 && requests[1].messages.length === 3 && /Porto/.test(requests[1].messages[2].text), 'Plan this sends a message about that place, with the history');
  ok(requests[1].messages.every((m) => Object.keys(m).sort().join() === 'role,text'), 'only role and text go with each message (no cards)');

  // Trip card
  const trip = d.querySelector('.pl-trip');
  ok(trip && /Porto → Lisbon/.test(trip.querySelector('h3').textContent), 'the trip card is titled with its stops');
  ok(trip.querySelectorAll('.pl-line').length === 2 && /€390/.test(trip.querySelector('.pl-total').textContent) && /so far/.test(trip.querySelector('.pl-total').textContent), 'it lists the cost lines and a total that says so far');
  ok(/Not in the total yet: food/.test(trip.querySelector('.pl-warn').textContent), 'it says what is not priced');
  ok(/Ana from Dubai: €300/.test(trip.textContent) && /Ana · Portugal: Visa free/.test(trip.textContent), 'it lists each traveller\'s flights and visa');
  const labels = () => [...d.querySelectorAll('.pl-trip .pl-act')].map((b) => b.textContent);
  ok(labels().join('|') === 'Save to My trips|Make an itinerary|Check live flight prices', `trip actions: ${labels().join('|')}`);
  const before = w.eval('savedStore.list.length');
  [...d.querySelectorAll('.pl-trip .pl-act')][0].click();
  const saved = w.eval('savedStore.list[0]');
  ok(w.eval('savedStore.list.length') === before + 1 && saved.stops.length === 2 && saved.nights === 6 && saved.perPerson === 390 && saved.total === 780, 'Save to My trips adds the trip, per person and in total');
  ok(saved.days.length === 2 && saved.days[0].from === 1 && saved.days[0].to === 3 && saved.days[1].from === 4 && saved.days[1].to === 6, 'its days follow the nights per stop');
  ok(saved.travellers[1].name === 'Ana' && saved.travellers[1].passports[0] === 'India' && saved.origins.length === 2, 'travellers keep their passports and cities');
  ok(labels()[0] === 'Saved in My trips', 'the button then says it is saved');
  [...d.querySelectorAll('.pl-trip .pl-act')][1].click();
  await tick(60);
  ok(w.eval('savedStore.list.length') === before + 1, 'Make an itinerary does not save the same trip twice');
  ok(/^#itinerary\//.test(w.location.hash), `it opens the itinerary (${w.location.hash})`);
  w.location.hash = '#plan/ai-planner';
  await tick(80);

  // Visa and layover cards
  next = { status: 200, body: { say: 'Japan.', cards: [VISA, LAY] }, delay: 0 };
  await type('Can we enter Japan?');
  ok(d.querySelectorAll('.pl-visa .pl-row').length === 2 && /about €25/.test(d.querySelector('.pl-visa').textContent) && d.querySelector('.pl-visa .pl-chip.is-electronic'), 'the visa card shows each passport with its status and fee');
  ok(/Istanbul/.test(d.querySelector('.pl-layover').textContent) && d.querySelector('.pl-layover .pl-chip.is-risk-high') && /\+€40/.test(d.querySelector('.pl-layover').textContent), 'the layover card shows the stop, its risk and the extra cost');

  // An unknown card type and a damaged saved message are left out
  next = { status: 200, body: { say: 'Odd.', cards: [{ type: 'weird' }, { type: 'trip' }] }, delay: 0 };
  await type('Odd card');
  ok(/Odd\./.test(d.querySelector('.pl-thread').textContent) && !d.querySelector('.pl-msg:last-child .pl-cards'), 'an unknown card type is dropped and a card that cannot be drawn leaves nothing behind');

  // Quick answers: buttons under the last answer, only there, that send what they say
  next = { status: 200, body: { say: 'Who is going?', cards: [], choices: ['Just me', 'Ana and me', '<b>x</b>'] }, delay: 0 };
  await type('Somewhere warm in December');
  const buttons = () => [...d.querySelectorAll('.pl-choices .pl-act')];
  ok(buttons().length === 3 && buttons()[2].textContent === '<b>x</b>' && !d.querySelector('.pl-choices b'), 'the quick answers show under the last answer, as text');
  ok(d.querySelector('.pl-thread').lastElementChild.previousElementSibling.classList.contains('pl-choices'), 'they sit at the end of the conversation');
  next = { status: 200, body: { say: 'And where do you start from?', cards: [], choices: [] }, delay: 0 };
  const sent = requests.length;
  buttons()[1].click();
  await tick(100);
  ok(requests.length === sent + 1 && requests[sent].messages[requests[sent].messages.length - 1].text === 'Ana and me', 'pressing one sends it as the person\'s message');
  ok(!d.querySelector('.pl-choices') && /where do you start/.test(d.querySelector('.pl-thread').textContent), 'they are gone once answered, and none show when the answer has none');
  w.eval("plannerState.messages.push({ role: 'assistant', text: 'One option only', choices: ['Only'] })");
  w.eval('plannerRender()');
  ok(!d.querySelector('.pl-choices'), 'fewer than two quick answers are not shown');
  w.eval('plannerState.messages.pop()');
  ok(JSON.stringify(w.eval("plannerClean([{ role: 'assistant', text: 'x', choices: ['a', 5, '', 'b', 'c', 'd', 'e', 'f'] }])[0].choices")) === JSON.stringify(['a', 'b', 'c', 'd', 'e']), 'stored quick answers are kept as at most five texts');

  // The newest question is kept at the top: the room under the answer is only what it takes
  const thread = d.querySelector('.pl-thread');
  const mine = [...d.querySelectorAll('.pl-msg.is-user')];
  Object.defineProperty(mine[mine.length - 1], 'offsetTop', { configurable: true, value: 300 });
  Object.defineProperty(thread, 'clientHeight', { configurable: true, value: 600 });
  Object.defineProperty(d.querySelector('.pl-spacer'), 'offsetTop', { configurable: true, value: 500 });
  w.eval('plannerFit()');
  ok(d.querySelector('.pl-spacer').style.height === '282px', `the room under a short answer lets the newest question reach the top (${d.querySelector('.pl-spacer').style.height})`);
  w.eval('plannerToLastQuestion()');
  ok(thread.scrollTop === 286, `the screen is scrolled so that the newest question is at the top (${thread.scrollTop})`);
  Object.defineProperty(d.querySelector('.pl-spacer'), 'offsetTop', { configurable: true, value: 1500 });
  w.eval('plannerFit()');
  ok(d.querySelector('.pl-spacer').style.height === '0px', 'a long answer needs no extra room');

  // Errors and retry
  next = { status: 429, body: { detail: { code: 'rate' } }, delay: 0 };
  const count = requests.length;
  await type('Again');
  ok(d.querySelector('.pl-msg.is-error') && /lot of messages/.test(d.querySelector('.pl-msg.is-error').textContent), 'a rate limit gives a plain message');
  next = { status: 200, body: { say: 'Fine now.', cards: [] }, delay: 0 };
  [...d.querySelectorAll('.pl-msg.is-error .pl-act')][0].click();
  await tick(100);
  ok(requests.length === count + 2 && !d.querySelector('.pl-msg.is-error') && /Fine now/.test(d.querySelector('.pl-thread').textContent), 'Try again sends the last message again and shows the answer');
  ok(requests[count + 1].messages.filter((m) => m.text === 'Again').length === 1, 'the retried message is not sent twice');
  next = { reject: true };
  await type('Offline?');
  ok(/Could not reach Detour/.test(d.querySelector('.pl-msg.is-error').textContent), 'a network failure says so');
  next = { status: 200, body: { detail: { code: 'not_configured' } }, delay: 0 };
  next = { status: 503, body: { detail: { code: 'not_configured' } }, delay: 0 };
  [...d.querySelectorAll('.pl-msg.is-error .pl-act')][0].click();
  await tick(100);
  ok(/not set up/.test(d.querySelector('.pl-msg.is-error').textContent), 'a server without a key says the planner is not set up');

  next = { status: 502, body: { detail: { code: 'upstream', message: 'The planner needed too many steps for that. Try a simpler request.' } }, delay: 0 };
  [...d.querySelectorAll('.pl-msg.is-error .pl-act')][0].click();
  await tick(100);
  ok(/too many steps/.test(d.querySelector('.pl-msg.is-error').textContent), 'the server\'s own plain message is shown when it sends one');

  // Pictures: the card looks each place up and shows what it finds
  next = { status: 200, body: { say: 'Here they are. Which one do you like?', cards: [{ type: 'photos', items: [{ name: 'Charles Bridge', town: 'Prague' }, { name: 'A place nobody wrote about', town: 'Prague' }] }] }, delay: 0 };
  await type('Can you give me some pictures?', 200);
  const figs = [...d.querySelectorAll('.pl-photos .pl-fig')];
  ok(figs.length === 2 && /Charles Bridge/.test(figs[0].textContent) && /Prague/.test(figs[0].textContent), 'a card of pictures has a figure for each place, with its name and town');
  const shot = figs[0].querySelector('.pl-fig-photo');
  ok(shot.style.backgroundImage.includes('bridge0.jpg') && /1\/2/.test(shot.textContent) && !shot.classList.contains('is-wait'), 'the first picture is shown, with a count');
  shot.click();
  ok(shot.style.backgroundImage.includes('bridge1.jpg') && /2\/2/.test(shot.textContent), 'pressing it shows the next one');
  ok(figs[1].querySelector('.pl-fig-photo').disabled && /No picture found/.test(figs[1].textContent), 'a place with no picture says so');
  ok(d.querySelectorAll('.pl-msg.is-ai .pl-photos').length === 1 && !!d.querySelector('.pl-photos .pl-card-head'), 'the card is drawn once, with its heading');

  // Keeping and starting again
  w.eval('plannerState.ui = null');
  w.eval("showPlanner()");
  ok(d.querySelectorAll('.pl-msg.is-user').length > 3 && d.querySelector('.pl-trip'), 'the conversation and its cards come back after the page is opened again');
  w.localStorage.setItem('detour.planner', JSON.stringify([{ role: 'system', text: 'x' }, { role: 'assistant', text: 'ok', cards: [{ type: 'bad' }, { type: 'visa' }] }, 5, null]));
  w.eval('plannerState.ui = null; showPlanner()');
  ok(d.querySelectorAll('.pl-msg').length === 1 && d.querySelectorAll('.pl-card').length === 0, 'damaged stored messages are dropped');
  d.querySelector('.pl-top .pill').click();
  ok(d.querySelectorAll('.pl-msg').length === 0 && d.querySelector('.pl-starters') && w.localStorage.getItem('detour.planner') === '[]', 'New chat clears the conversation');

  const real2 = errors.filter((e) => !e.includes('Could not load') && !e.includes('L is not defined'));
  ok(real2.length === 0, `no script errors while using it ${real2.length ? JSON.stringify(real2.slice(0, 2)) : ''}`);
  dom.window.close();
})();
