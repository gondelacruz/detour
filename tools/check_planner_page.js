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
  ok(d.querySelector('.pl-msg.is-ai > .pl-ai .ai-reply-head') && /Dar\(IA\)/.test(d.querySelector('.pl-ai .ai-reply-head').textContent), 'the answer is in the same kind of box as the helper\'s answer, with its Detour AI heading');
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
  ok(requests[1].messages.every((m) => ['role,text', 'role,shown,text'].includes(Object.keys(m).sort().join())), 'each message is its role and text, an answer with cards also says what was shown');
  ok(/places card \(5 nights\): .*€220/.test((requests[1].messages[1].shown || [])[0] || ''), `what was shown under an answer goes with it (${JSON.stringify(requests[1].messages[1].shown)})`);

  // Trip card
  const trip = d.querySelector('.pl-trip2');
  ok(trip && /Porto → Lisbon/.test(trip.querySelector('h3').textContent), 'the trip card is titled with its stops');
  ok(trip.querySelectorAll('.pl-trip-line').length === 2 && /€390/.test(trip.querySelector('.pl-trip-total').textContent) && /so far/.test(trip.querySelector('.pl-trip-total').textContent), 'it lists the cost lines and a total that says so far');
  ok(trip.querySelectorAll('.cost-chip').length === 1, 'only the flights say whether they are cached or an estimate');
  ok(/Not in the total yet: food/.test(trip.querySelector('.pl-warn').textContent), 'it says what is not priced');
  ok(/Ana\s*from Dubai · €300 in flights/.test(trip.textContent) && /Gon\s*from Madrid/.test(trip.textContent), 'with two travellers it lists each one\'s flights');
  const labels = () => [...d.querySelectorAll('.pl-trip2 .pl-act')].map((b) => b.textContent);
  ok(labels().join('|') === 'Save to My trips|Plan the days|Live flight prices', `trip actions: ${labels().join('|')}`);
  const before = w.eval('savedStore.list.length');
  [...d.querySelectorAll('.pl-trip2 .pl-act')][0].click();
  const saved = w.eval('savedStore.list[0]');
  ok(w.eval('savedStore.list.length') === before + 1 && saved.stops.length === 2 && saved.nights === 6 && saved.perPerson === 390 && saved.total === 780, 'Save to My trips adds the trip, per person and in total');
  ok(saved.days.length === 2 && saved.days[0].from === 1 && saved.days[0].to === 3 && saved.days[1].from === 4 && saved.days[1].to === 6, 'its days follow the nights per stop');
  ok(saved.travellers[1].name === 'Ana' && saved.travellers[1].passports[0] === 'India' && saved.origins.length === 2, 'travellers keep their passports and cities');
  ok(labels()[0] === 'Saved in My trips', 'the button then says it is saved');
  next = { status: 200, body: { say: 'Here are the days.', cards: [] }, delay: 0 };
  const sentBefore = requests.length;
  [...d.querySelectorAll('.pl-trip2 .pl-act')][1].click();
  await tick(100);
  ok(requests.length === sentBefore + 1 && /day-by-day itinerary for this trip: Porto, 3 nights; Lisbon, 3 nights/.test(requests[requests.length - 1].messages.slice(-1)[0].text), 'Plan the days asks the planner for the days of this trip');
  ok(w.eval('savedStore.list.length') === before + 1, 'and saves nothing more');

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
  ok(shot.style.backgroundImage.includes('bridge0.jpg') && /2 photos/.test(shot.textContent) && !shot.classList.contains('is-wait'), 'the first picture is shown, with how many there are');
  ok(d.querySelector('.pl-photos').classList.contains('is-2'), 'the card knows how many pictures it holds (their size depends on it)');
  figs[0].dispatchEvent(new w.MouseEvent('mouseenter'));
  await tick(220);
  const peek = d.querySelector('.pl-peek');
  ok(peek && !peek.hidden && /Charles Bridge/.test(peek.querySelector('.pl-peek-name').textContent) && /1\/2/.test(peek.textContent), 'pointing at a picture opens it bigger in a pop-up, with a count');
  peek.querySelector('.pl-peek-step.is-next').click();
  ok(peek.querySelector('.pl-peek-shot').style.backgroundImage.includes('bridge1.jpg'), 'the pop-up\'s arrow shows the next picture');
  figs[0].dispatchEvent(new w.MouseEvent('mouseleave'));
  await tick(260);
  ok(peek.hidden, 'and it goes when the mouse leaves');
  ok(/No picture found/.test(figs[1].textContent) && !figs[1].classList.contains('has-peek'), 'a place with no picture says so and opens nothing');
  ok(d.querySelectorAll('.pl-msg.is-ai .pl-photos').length === 1, 'the card is drawn once');

  // An itinerary, day by day, and a comparison: cards from the server's own sample (tools/planner_sample_cards.json)
  const SAMPLE = JSON.parse(require('fs').readFileSync(path.join(repo, 'tools/planner_sample_cards.json'), 'utf8'));
  next = { status: 200, body: { say: 'Here is a plan.', cards: [SAMPLE.itinerary] }, delay: 0 };
  await type('Give me an itinerary for Prague', 200);
  const itin = d.querySelector('.pl-itin');
  const days = SAMPLE.itinerary.doc.days;
  ok(itin && /Prague/.test(itin.querySelector('.pl-itin-title').textContent) && new RegExp(`${days.length} days`).test(itin.textContent), 'an itinerary card has its title and number of days');
  ok(itin.querySelectorAll('.itin-dot').length === days.length && itin.querySelector('.itin-dot.is-on b').textContent === '1', 'it has the line of days with a dot for each, the first one on');
  ok(itin.querySelectorAll('.pl-it-place').length === days[0].items.length && itin.querySelector('.pl-itin-dayhead h4').textContent === days[0].title, 'the first day shows its places');
  itin.querySelectorAll('.itin-dot')[2].click();
  ok(itin.querySelector('.pl-itin-dayhead h4').textContent === days[2].title && itin.querySelectorAll('.itin-dot.is-done').length === 2, 'pressing a dot opens that day');
  itin.querySelectorAll('.itin-arrow')[1].click();
  ok(itin.querySelector('.pl-itin-dayhead h4').textContent === days[3].title, 'the arrow moves to the next day');
  const sight = itin.querySelector('.pl-it-place.has-peek');
  sight.dispatchEvent(new w.MouseEvent('mouseenter'));
  await tick(220);
  ok(!peek.hidden && peek.querySelector('.pl-peek-name').textContent === sight.querySelector('.pl-it-name').textContent, 'pointing at a place opens a pop-up with its name');
  sight.click();
  sight.dispatchEvent(new w.MouseEvent('mouseleave'));
  await tick(260);
  ok(!peek.hidden && peek.classList.contains('is-pinned') && sight.classList.contains('is-peeked'), 'pressing it keeps the pop-up open');
  peek.querySelector('.pl-peek-close').click();
  ok(peek.hidden, 'the cross closes it');
  ok([...itin.querySelectorAll('.pl-act')].map((b) => b.textContent).join('|') === 'Make it my itinerary|What would it cost?|Make it more relaxed', 'its actions');
  const trips = w.eval('savedStore.list.length');
  itin.querySelector('.pl-act.is-primary').click();
  await tick(80);
  const madeId = decodeURIComponent(w.location.hash.replace('#itinerary/', ''));
  ok(w.eval('savedStore.list.length') === trips + 1 && /^ai-/.test(madeId), `Make it my itinerary saves the trip and opens its page (${w.location.hash})`);
  ok(w.eval(`itinGet(${JSON.stringify(madeId)}).days.length`) === days.length && w.eval(`itinGet(${JSON.stringify(madeId)}).days[1].items[0].name`) === days[1].items[0].name, 'with these very days as its itinerary');
  w.location.hash = '#plan/ai-planner';
  await tick(80);
  ok(/Open my itinerary/.test(d.querySelector('.pl-itin .pl-act.is-primary').textContent), 'back in the chat, the card opens it instead of making another');

  next = { status: 200, body: { say: 'Budapest is cheapest.', cards: [SAMPLE.compare] }, delay: 0 };
  await type('Compare Prague, Vienna and Budapest', 200);
  const cmp = d.querySelector('.pl-compare');
  const totals = SAMPLE.compare.items.map((c) => c.cost.total_eur);
  ok(cmp && cmp.querySelectorAll('.pl-cmp-head').length === 3 && /Comparing 3 trips/.test(cmp.textContent), 'a comparison has a column for each place');
  ok(/Cheapest/.test(cmp.querySelector('.pl-cmp-head.is-best').textContent) && cmp.querySelector('.pl-cmp-head.is-best strong').textContent === SAMPLE.compare.cheapest, 'the cheapest is marked');
  ok([...cmp.querySelectorAll('.pl-cmp-cell.is-total strong')].map((n) => n.textContent).join() === totals.map((t) => `€${t.toLocaleString('en-GB')}`).join(), 'each total is the server\'s');
  ok(['Flights', 'Stay', 'Food', 'Local transport', 'Entry', 'Known for'].every((l) => [...cmp.querySelectorAll('.pl-cmp-label')].some((n) => n.textContent === l)), 'every part of the cost has its row, with entry and what each place is known for');
  ok(/Priced for you alone/.test(cmp.textContent), 'it says who it was priced for when nobody was named');
  const asked = requests.length;
  cmp.querySelector('.pl-cmp-cell.is-actions .pl-act').click();
  await tick(100);
  ok(requests.length === asked + 1 && /itinerary for Prague, 3 nights/.test(requests[requests.length - 1].messages.slice(-1)[0].text), 'Plan the days asks for an itinerary of that place');
  ok(/comparison table \(3 nights/.test((requests[requests.length - 1].messages.slice(-2)[0].shown || [])[0] || ''), 'and the model is told the comparison was shown');

  // The app's real searches in the chat
  next = { status: 200, body: { say: 'Four near Sultanahmet.', cards: [SAMPLE.hotels] }, delay: 0 };
  await type('Can you give me some options for the hotel', 200);
  const hotels = d.querySelector('.pl-hotels');
  ok(hotels && hotels.querySelectorAll('.pl-hotel').length === SAMPLE.hotels.items.length && /Hotels in Istanbul, near Sultanahmet/.test(hotels.textContent), 'a hotels card with a tile for each hotel');
  const first = SAMPLE.hotels.items[0];
  ok(new RegExp(`€${first.per_night}`).test(hotels.querySelector('.pl-hotel').textContent) && hotels.querySelector('.pl-hotel-pic').style.backgroundImage.includes(first.images[0]), 'each with its price a night and its picture');
  ok(hotels.querySelector('.pl-hotel a.pl-act').href === first.maps_url, 'and a link to its reviews');
  hotels.querySelector('.pl-hotel').dispatchEvent(new w.MouseEvent('mouseenter'));
  await tick(220);
  ok(!peek.hidden && peek.querySelector('.pl-peek-name').textContent === first.name && /Google Hotels/.test(peek.textContent), 'pointing at a hotel opens its pictures');
  hotels.querySelector('.pl-hotel').dispatchEvent(new w.MouseEvent('mouseleave'));
  await tick(260);

  next = { status: 200, body: { say: 'Two classics.', cards: [SAMPLE.restaurants] }, delay: 0 };
  await type('Where should we have dinner near Galata?', 200);
  const food = d.querySelector('.pl-food');
  ok(food && food.querySelectorAll('.pl-food-row').length === SAMPLE.restaurants.items.length && food.querySelector('.pl-it-thumb').style.backgroundImage.includes(SAMPLE.restaurants.items[0].photo), 'a restaurants card with Google\'s picture of each');
  food.querySelector('.pl-food-row').dispatchEvent(new w.MouseEvent('mouseenter'));
  await tick(220);
  ok(!peek.hidden && /Picture from Google Maps/.test(peek.textContent), 'pointing at a restaurant opens its picture');
  food.querySelector('.pl-food-row').dispatchEvent(new w.MouseEvent('mouseleave'));
  await tick(260);

  // putting a restaurant or a hotel from the chat into a saved itinerary
  w.eval(`Object.keys(itinAll()).forEach((k) => itinRemove(k))`);
  const addRow = food.querySelectorAll('.pl-food-row')[0];
  addRow.querySelector('.pl-add-btn').click();
  ok(!addRow.querySelector('.pl-add-panel').hidden && /no saved itinerary/.test(addRow.querySelector('.pl-add-panel').textContent), 'with no saved itinerary the panel says so and does not offer a day');
  w.eval(`itinPut({ v: 1, id: 'ist-1', title: 'Istanbul, 3 nights', rev: 0, days: [1, 2, 3].map((n) => ({ title: 'Day ' + n, stop: 'Istanbul', items: [] })), pool: {}, stay: [], tips: [], hotels: [], flights: [], guide: { ai: [], curated: [], none: [] } })`);
  addRow.querySelector('.pl-add-btn').click();           // closes
  addRow.querySelector('.pl-add-btn').click();           // opens again, now with an itinerary
  const panelA = addRow.querySelector('.pl-add-panel');
  const selA = [...panelA.querySelectorAll('select')];
  ok(selA.length === 3 && [...selA[0].options].some((o) => o.value === 'ist-1') && selA[2].value === 'dinner', 'it offers the itinerary, the day and the meal (dinner first)');
  selA[1].value = '1';
  [...panelA.querySelectorAll('button')].find((b) => b.textContent === 'Add').click();
  const placed = JSON.parse(w.eval(`JSON.stringify(itinGet('ist-1').days[1].items)`));
  ok(placed.length === 1 && placed[0].name === SAMPLE.restaurants.items[0].name && placed[0].meal === 'dinner' && placed[0].kind === 'food', 'Add puts the restaurant in that day as dinner');
  ok(/Added to Istanbul, 3 nights, Day 2/.test(panelA.textContent) && [...panelA.querySelectorAll('button')].some((b) => b.textContent === 'Open the itinerary'), 'and says where, with a way to open the itinerary');
  ok(w.eval(`itinGet('ist-1').rev`) === 2, 'the itinerary was saved once more');
  const second = food.querySelectorAll('.pl-food-row')[1];
  second.querySelector('.pl-add-btn').click();
  const selB = [...second.querySelectorAll('.pl-add-panel select')];
  selB[1].value = '1';
  [...second.querySelectorAll('.pl-add-panel button')].find((b) => b.textContent === 'Add').click();
  ok(JSON.parse(w.eval(`JSON.stringify(itinGet('ist-1').days[1].items.map((i) => i.name))`)).length === 2, 'a second restaurant goes in the same day beside the first');
  addRow.querySelector('.pl-add-btn').click();
  ok(true, 'pressing the button of an added place does not break');
  hotels.querySelector('.pl-add-btn').click();
  const hp = hotels.querySelector('.pl-add-panel');
  const hsel = [...hp.querySelectorAll('select')];
  ok(hsel.length === 2 && hsel[1].value === 'Istanbul', 'a hotel asks which stay it is for, Istanbul first');
  [...hp.querySelectorAll('button')].find((b) => b.textContent === 'Add').click();
  ok(w.eval(`itinHotel(itinGet('ist-1'), 'Istanbul').name`) === first.name && /Google Hotels/.test(w.eval(`itinHotel(itinGet('ist-1'), 'Istanbul').note`)), 'Add as my hotel saves it with its price note');
  ok(/Saved as your hotel in Istanbul/.test(hp.textContent), 'and says so');

  // typical weather
  next = { status: 200, body: { say: 'Mild in April, hot in summer.', cards: [SAMPLE.climate] }, delay: 0 };
  await type('What is the weather like in Istanbul in April?', 200);
  const clim = d.querySelector('.pl-clim');
  ok(clim && clim.querySelectorAll('.pl-clim-col').length === 12 && /not a forecast/.test(clim.textContent), 'a weather card has a column for each month and says it is not a forecast');
  ok(/April/.test(clim.querySelector('.pl-clim-detail').textContent) && /18° by day, 10° at night, about 50 mm/.test(clim.querySelector('.pl-clim-detail').textContent), 'the month asked about is read out: highs, lows and rain');
  clim.querySelectorAll('.pl-clim-col')[7].click();
  ok(/August/.test(clim.querySelector('.pl-clim-detail').textContent) && clim.querySelectorAll('.pl-clim-col.is-on').length === 1, 'pressing another month reads that one');
  const lastTurn = JSON.stringify(requests[requests.length - 1].messages);
  ok(Array.isArray(requests[requests.length - 1].itineraries), 'the saved itineraries are sent with every message');
  next = { status: 200, body: { say: 'Dubai leads for March.', cards: [SAMPLE.climate_picks] }, delay: 0 };
  await type('Somewhere warm in March', 200);
  const picks = d.querySelector('.pl-clim-picks');
  ok(picks && picks.querySelectorAll('.pl-tile').length === 3 && /Dubai/.test(picks.textContent) && /28°/.test(picks.textContent) && /12 mm rain/.test(picks.textContent), 'places that fit a month show their usual high, night and rain');
  picks.querySelector('.pl-tile .pl-act').click();
  await tick(120);
  ok(/How much would Dubai cost\?/.test(JSON.stringify(requests[requests.length - 1].messages)), 'Price it asks for the price of that place');
  next = { status: 200, body: { say: 'Ok.', cards: [] }, delay: 0 };
  await tick(200);

  // changing a saved itinerary from the chat
  const pristineEdit = JSON.stringify(SAMPLE.itin_edit);
  w.eval(`itinPut({ v: 1, id: 'ist-2', title: 'Istanbul, 3 nights', rev: 0, days: [{ title: 'Old city', stop: 'Istanbul', items: [{ id: 'i_aya0001', when: 'Morning', kind: 'sight', name: 'Hagia Sophia', area: 'Sultanahmet', hours: 2, note: '', source: 'guide', ai: false }] }, { title: 'Day 2', stop: 'Istanbul', items: [] }], pool: {}, stay: [], tips: [], hotels: [], flights: [], guide: { ai: [], curated: [], none: [] } })`);
  next = { status: 200, body: { say: 'A park instead of the museum?', cards: [JSON.parse(pristineEdit)] }, delay: 0 };
  await type('Make day 1 calmer', 200);
  const sentIt = requests[requests.length - 1].itineraries;
  ok(sentIt.length >= 1 && sentIt.some((x) => x.id === 'ist-2') && sentIt.length <= 3, 'the newest saved itineraries go with the message, three at most');
  let edit = d.querySelector('.pl-edit');
  ok(edit && /A calmer first day/.test(edit.textContent) && edit.querySelectorAll('.ip-op').length === 2 && /Remove Hagia Sophia/.test(edit.textContent) && /Add Gülhane Park walk/.test(edit.textContent), 'a proposed change lists what it would do');
  ok(JSON.parse(w.eval(`JSON.stringify(itinGet('ist-2').days[0].items.map((i) => i.name))`)).join() === 'Hagia Sophia', 'nothing is changed until Accept is pressed');
  [...edit.querySelectorAll('button')].find((b) => b.textContent === 'Accept').click();
  edit = d.querySelector('.pl-edit');
  ok(JSON.parse(w.eval(`JSON.stringify(itinGet('ist-2').days[0].items.map((i) => i.name))`)).join() === 'Gülhane Park walk', 'Accept makes the change in the saved itinerary');
  ok(/Done\./.test(edit.textContent) && [...edit.querySelectorAll('button')].map((b) => b.textContent).join('|') === 'Undo|Open the itinerary', 'and offers Undo and a way to open it');
  [...edit.querySelectorAll('button')].find((b) => b.textContent === 'Undo').click();
  ok(JSON.parse(w.eval(`JSON.stringify(itinGet('ist-2').days[0].items.map((i) => i.name))`)).join() === 'Hagia Sophia' && /Undone/.test(d.querySelector('.pl-edit').textContent), 'Undo puts the itinerary back');
  ok(/proposed change to the saved itinerary/.test(w.eval(`plannerCardWords(plannerState.messages[plannerState.messages.length - 1].cards[0])`)), 'the model is told a change was proposed, so it does not repeat it');
  // a change after the proposal makes it stale
  const stale = JSON.parse(pristineEdit);
  w.eval(`itinPut({ ...itinGet('ist-2'), title: 'Istanbul, 3 nights' })`);
  next = { status: 200, body: { say: 'Another idea.', cards: [stale] }, delay: 0 };
  await type('And again please', 200);
  [...d.querySelectorAll('.pl-edit')].pop().querySelectorAll('button').forEach((b) => { if (b.textContent === 'Accept') b.click(); });
  ok(/changed after I suggested/.test([...d.querySelectorAll('.pl-edit')].pop().textContent), 'a proposal made on an older version of the itinerary is not applied');
  // a small change is made at once
  const small = JSON.parse(pristineEdit);
  small.auto = true;
  small.rev = w.eval(`itinGet('ist-2').rev`);
  small.ops = [JSON.parse(pristineEdit).ops[1]];
  next = { status: 200, body: { say: 'Added a park walk.', cards: [small] }, delay: 0 };
  await type('Add a park walk in the morning', 200);
  ok(/Gülhane Park walk/.test(w.eval(`JSON.stringify(itinGet('ist-2').days[0].items.map((i) => i.name))`)) && /small change, so I made it at once/.test([...d.querySelectorAll('.pl-edit')].pop().textContent), 'a small change marked auto by the server is made at once, and says so');
  w.eval(`itinRemove('ist-2')`);

  next = { status: 200, body: { say: 'Direct or cheap.', cards: [SAMPLE.flights, SAMPLE.actions] }, delay: 0 };
  await type('Live flights to Istanbul on the 18th', 200);
  const flights = d.querySelector('.pl-flights');
  ok(flights && flights.querySelectorAll('.pl-flight').length === SAMPLE.flights.options.length && /Cheapest/.test(flights.textContent) && /Direct/.test(flights.textContent), 'a live flights card marks the cheapest and the direct ones');
  ok(flights.querySelector('.pl-flight a.is-primary').href.startsWith('https://www.google.com/'), 'each flight has a Book link to Google Flights');
  const appButtons = [...d.querySelectorAll('.pl-app-actions .pl-act')];
  ok(appButtons.map((b) => b.textContent).join('|') === 'Open the visa map|Open the flight tracker', 'buttons to other screens of the app');
  appButtons[0].click();
  await tick(60);
  ok(w.location.hash === '#plan/visa', `a button opens its screen (${w.location.hash})`);
  w.location.hash = '#plan/ai-planner';
  await tick(80);

  next = { status: 200, body: { say: 'Yerevan is fairest.', cards: [SAMPLE.meet] }, delay: 0 };
  await type('Me and my friend from Berlin, where should we meet?', 200);
  const meet = d.querySelector('.pl-meet');
  ok(meet && meet.querySelectorAll('.pl-meet-place').length === SAMPLE.meet.items.length && meet.querySelectorAll('.pl-meet-place')[0].querySelectorAll('.pl-meet-people li').length === 2, 'a meet half way card lists what each person pays at each place');
  ok(/hotels card for Istanbul/.test(JSON.stringify(requests[requests.length - 1].messages)) && /live flights card Dubai to Istanbul/.test(JSON.stringify(requests[requests.length - 1].messages)), 'the model is told the hotels and flights it showed');

  // Keeping and starting again
  w.eval('plannerState.ui = null');
  w.eval("showPlanner()");
  ok(d.querySelectorAll('.pl-msg.is-user').length > 3 && d.querySelector('.pl-meet') && d.querySelector('.pl-edit') && d.querySelector('.pl-clim-picks'), 'the conversation and its cards come back after the page is opened again (the newest ones are kept)');
  w.localStorage.setItem('detour.planner', JSON.stringify([{ role: 'system', text: 'x' }, { role: 'assistant', text: 'ok', cards: [{ type: 'bad' }, { type: 'visa' }] }, 5, null]));
  w.eval('plannerState.ui = null; showPlanner()');
  ok(d.querySelectorAll('.pl-msg').length === 1 && d.querySelectorAll('.pl-card').length === 0, 'damaged stored messages are dropped');
  d.querySelector('.pl-top .pill').click();
  ok(d.querySelectorAll('.pl-msg').length === 0 && d.querySelector('.pl-starters') && w.localStorage.getItem('detour.planner') === '[]', 'New chat clears the conversation');

  const real2 = errors.filter((e) => !e.includes('Could not load') && !e.includes('L is not defined'));
  ok(real2.length === 0, `no script errors while using it ${real2.length ? JSON.stringify(real2.slice(0, 2)) : ''}`);
  dom.window.close();
})();
