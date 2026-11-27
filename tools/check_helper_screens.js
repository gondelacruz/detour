// Renders the real page in jsdom and checks the helper on every screen: a bar and a see-through bubble everywhere, what is
// sent, the button the helper may offer (Book flights with a place filled in) and what happens when it cannot answer.
//   JSDOM=/path/to/node_modules/jsdom node tools/check_helper_screens.js
// The network is faked: /api/assistant answers with whatever the test sets in `next`; /api/places/search knows a few airports.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const repo = process.env.REPO || process.cwd();
const errors = [];
const vc = new VirtualConsole();
// The maps need Leaflet from a CDN, which the test has no network for: that is the only error that is left out.
vc.on('jsdomError', (e) => { const text = String(e.message || e); if (!text.includes('L is not defined')) errors.push(text.slice(0, 160)); });

const requests = [];
let next = { status: 200, body: { answer: '', say: '', action: null }, delay: 0, reject: false };
const AIRPORTS = [{ name: 'Katowice (KTW)', country: 'Poland', lat: 50.47, lon: 19.08, iata: 'KTW', airports: [{ name: 'Katowice Airport' }] }];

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
        if (u.pathname === '/api/assistant') {
          requests.push(JSON.parse(options.body));
          if (next.reject) return Promise.reject(new Error('down'));
          const { status, body, delay } = next;
          return new Promise((resolve) => setTimeout(() => resolve({ ok: status === 200, status, json: () => Promise.resolve(body) }), delay || 0));
        }
        if (u.pathname === '/api/places/search') {
          const q = (u.searchParams.get('q') || '').toLowerCase();
          const results = AIRPORTS.filter((a) => a.name.toLowerCase().includes(q) || a.country.toLowerCase().includes(q));
          return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ results }) });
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
  const real = errors.filter((e) => !e.includes('Could not load'));
  ok(real.length === 0, `no script errors while the page loads ${real.length ? JSON.stringify(real.slice(0, 2)) : ''}`);

  const goTo = async (hash) => { w.location.hash = hash; await tick(60); };
  const float = d.querySelector('.helper-float');
  const floatInput = float.querySelector('textarea');
  const bubbleOf = (container) => container.querySelector('.ai-reply');
  const say = (container) => (bubbleOf(container).hidden ? '' : bubbleOf(container).querySelector('.ai-reply-text').textContent);
  const ask = async (form, input, text, wait = 80) => {
    input.value = text;
    form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await tick(wait);
  };

  // ---- the floating bar is on every screen that has no bar of its own
  const FLOATING = [
    ['#home', 'home'], ['#plan/dashboard', 'dashboard'],
    ['#review/trips', 'trips'], ['#review/itineraries', 'itineraries'], ['#review/tracker', 'tracker'],
    ['#account/profile', 'account'], ['#book', 'book'],
  ];
  for (const [hash, id] of FLOATING) {
    await goTo(hash);
    ok(!float.hidden && d.body.classList.contains('has-helper-float'), `${id}: the floating bar shows`);
    next = { status: 200, body: { answer: '', say: `Answer for ${id}.`, action: null }, delay: 0 };
    const before = requests.length;
    await ask(float.querySelector('form'), floatInput, 'what is the weather like in Hungary in March?');
    ok(requests.length === before + 1 && requests[before].stage === id && requests[before].text === 'what is the weather like in Hungary in March?',
      `${id}: the question is sent with the screen's id ${JSON.stringify(requests[before] && requests[before].stage)}`);
    ok(say(float) === `Answer for ${id}.`, `${id}: the answer shows in the bubble above the bar`);
  }

  // ---- the bars have a text box that grows, and Enter sends
  ok(floatInput.tagName === 'TEXTAREA' && floatInput.rows === 1 && float.querySelector('form').classList.contains('has-textarea') && d.querySelectorAll('.ai-bar input').length === 0, 'every bar has a growing text box, not a one-line input');
  await goTo('#home');
  next = { status: 200, body: { answer: '', say: 'Sent with Enter.', action: null }, delay: 0 };
  const beforeEnter = requests.length;
  floatInput.value = 'first line';
  const shift = new w.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
  floatInput.dispatchEvent(shift);
  await tick(60);
  ok(!shift.defaultPrevented && requests.length === beforeEnter, 'Shift+Enter makes a new line');
  const press = new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  floatInput.dispatchEvent(press);
  await tick(80);
  ok(press.defaultPrevented && requests.length === beforeEnter + 1 && requests[beforeEnter].text === 'first line' && floatInput.value === '' && say(float) === 'Sent with Enter.', 'Enter sends it');
  for (const id of ['plan-text', 'ai-input', 'ai-input-dest', 'ai-input-lay', 'ai-input-meet', 'ai-input-visa']) {
    ok(d.getElementById(id).tagName === 'TEXTAREA' && d.getElementById(id).dataset.grows === '1', `${id} grows with what is typed`);
  }

  // ---- the floating bar is as wide as the page's panel less Plan my trip's side margin (the page has no layout here, so the sizes are made up)
  const box = (r, vw) => JSON.stringify(w.eval(`helperFloatBox(${JSON.stringify(r)}, ${vw})`));
  ok(box({ left: 260, right: 1180, width: 920 }, 1280) === '{"left":308,"right":148}', 'beside a side menu: left edge after the menu, 48px in from each side at this width');
  ok(box({ left: 0, right: 390, width: 390 }, 390) === '{"left":16,"right":16}', 'on a phone: 16px in from each side');
  ok(box({ left: 64, right: 1000, width: 936 }, 1000) === '{"left":104,"right":40}', 'a folded side menu: the margin grows with the window (4%)');
  ok(box({ left: 0, right: 0, width: 0 }, 1280) === 'null' && box(null, 1280) === 'null' && box({ left: 0, right: 100, width: 100 }, 0) === 'null', 'no size yet: CSS decides');
  ok(box({ left: 0, right: 150, width: 150 }, 1280) === 'null', 'a page too narrow for a bar leaves it to CSS');
  Object.defineProperty(d.documentElement, 'clientWidth', { configurable: true, value: 1280 });
  const panelOf = (view) => d.querySelector(`[data-view="${view}"] .panel`);
  panelOf('review').getBoundingClientRect = () => ({ left: 260, right: 1180, width: 920, top: 0, bottom: 800, height: 800 });
  await goTo('#review/trips');
  ok(float.style.left === '308px' && float.style.right === '148px', `the bar on My trips lines up with the panel ${float.style.left} ${float.style.right}`);
  panelOf('review').getBoundingClientRect = () => ({ left: 64, right: 1280, width: 1216, top: 0, bottom: 800, height: 800 });
  w.dispatchEvent(new w.Event('resize'));
  ok(float.style.left === '112px' && float.style.right === '48px', 'and follows it when the side menu folds');
  await goTo('#home');
  ok(float.style.left === '' || float.style.left.endsWith('px'), 'a page with no panel still gets a bar');
  delete panelOf('review').getBoundingClientRect;

  // ---- Meet half way: one row on top, the dates button across it and Add passenger at its right
  w.eval('buildMeetPanel()');
  const meet = d.getElementById('meet-float');
  const top = meet.querySelector(':scope > .meet-top');
  ok(!!top && top.children.length === 2 && top.children[0].classList.contains('meet-dates') && /Add passenger/.test(top.children[1].textContent) && top.children[1].classList.contains('solid'),
    'the top row holds the dates and the Add passenger button');
  const datesBtn = top.querySelector('.meet-dates-btn');
  ok(!!datesBtn && datesBtn.textContent.trim() === 'Pick dates' && !!datesBtn.querySelector('svg'), 'the dates button says Pick dates, with a calendar icon');
  ok(!meet.querySelector('.pax-form').textContent.includes('Add passenger') && meet.querySelectorAll('button.solid').length === 1, 'and the form below has no second Add passenger button');
  ok(top.children[1].disabled === true, 'Add passenger waits for a place to fly from, as before');
  ok(meet.children.length === 3 && meet.children[0] === top && meet.children[1].classList.contains('pax-builder'), 'the panel is the top row, the passenger form and the note line');
  w.eval('buildVisaPanel()');
  ok(d.getElementById('visa-float').querySelector('.pax-form .pill.solid').textContent === 'Add passenger', 'the Visa map keeps its own Add passenger button in the form');
  ok(!!d.querySelector('[data-tool-panel="meet"] > .ai-dock #ai-form-meet') && !!d.querySelector('[data-tool-panel="visa"] > .ai-dock #ai-form-visa'), 'Meet half way and the Visa map have a bar at the bottom like the other map pages');

  // ---- the bars that were already there ask the helper too, and the floating one steps aside
  const OWN = [
    ['#plan/flights', 'flights', 'ai-form', 'ai-input'],
    ['#plan/destinations', 'destinations', 'ai-form-dest', 'ai-input-dest'],
    ['#plan/layover', 'layover', 'ai-form-lay', 'ai-input-lay'],
    ['#plan/meet', 'meet', 'ai-form-meet', 'ai-input-meet'],
    ['#plan/visa', 'visa', 'ai-form-visa', 'ai-input-visa'],
  ];
  for (const [hash, id, formId, inputId] of OWN) {
    await goTo(hash);
    ok(float.hidden && !d.body.classList.contains('has-helper-float'), `${id}: the floating bar steps aside`);
    const form = d.getElementById(formId);
    ok(form.parentElement.classList.contains('helper-bar') && bubbleOf(form.parentElement) && bubbleOf(form.parentElement).nextElementSibling === form,
      `${id}: its own bar has a bubble right above it`);
    next = { status: 200, body: { answer: '', say: `Own bar ${id}.`, action: null }, delay: 0 };
    const before = requests.length;
    await ask(form, d.getElementById(inputId), 'is it warm there?');
    ok(requests.length === before + 1 && requests[before].stage === id && say(form.parentElement) === `Own bar ${id}.`, `${id}: asks the helper and shows the answer`);
  }

  // ---- facts about the form travel with the question
  await goTo('#plan/flights');
  d.getElementById('from-input').value = 'Dubai';
  d.getElementById('to-input').value = 'Baku';
  next = { status: 200, body: { answer: '', say: 'Fine.', action: null }, delay: 0 };
  await ask(d.getElementById('ai-form'), d.getElementById('ai-input'), 'any tips?');
  ok(requests[requests.length - 1].facts === 'from Dubai, to Baku', `Book flights sends what is on the form ${JSON.stringify(requests[requests.length - 1].facts)}`);

  // ---- a button: Book flights with the place filled in (the Hungary weather question)
  await goTo('#plan/dashboard');
  d.getElementById('to-input').value = '';
  next = { status: 200, body: { answer: '', say: 'Hungary is mild in March. Want to look at flights to Budapest?', action: { type: 'book_flights', place: 'Budapest' } }, delay: 0 };
  await ask(float.querySelector('form'), floatInput, 'what is the weather in Hungary in March?', 120);
  const button = float.querySelector('.ai-reply-action');
  ok(!!button && button.textContent === 'Book flights to Budapest', `the answer comes with a button ${button && button.textContent}`);
  ok(/Want to look at flights to Budapest/.test(say(float)), 'and the sentence offering it');
  button.click();
  await tick(60);
  ok(w.location.hash === '#plan/flights' && d.getElementById('to-input').value === 'Budapest', 'pressing it opens Book flights with Budapest filled in');
  ok(bubbleOf(float).hidden, 'and the bubble closes');
  ok(float.hidden, 'the floating bar steps aside on Book flights');

  // ---- a place from the server's airport list is looked up first
  await goTo('#review/trips');
  next = { status: 200, body: { answer: '', say: 'Silesia is worth a visit.', action: { type: 'book_flights', place: 'Katowice' } }, delay: 0 };
  await ask(float.querySelector('form'), floatInput, 'is Katowice any good?', 150);
  const kat = float.querySelector('.ai-reply-action');
  ok(!!kat && kat.textContent === 'Book flights to Katowice (KTW)', `an airport the server knows is named as the server names it ${kat && kat.textContent}`);
  kat.click();
  await tick(60);
  ok(d.getElementById('to-input').value === 'Katowice (KTW)' && w.cityNamed('Katowice (KTW)') !== null, 'and filled in, so the form can find it');

  // ---- a place Detour does not know: the button still opens the screen, without a place
  await goTo('#account/profile');
  next = { status: 200, body: { answer: '', say: 'Atlantis is a myth.', action: { type: 'book_flights', place: 'Atlantis' } }, delay: 0 };
  d.getElementById('to-input').value = '';
  await ask(float.querySelector('form'), floatInput, 'flights to atlantis', 150);
  const generic = float.querySelector('.ai-reply-action');
  ok(!!generic && generic.textContent === 'Open Book flights', `an unknown place gives a plain button ${generic && generic.textContent}`);
  generic.click();
  await tick(60);
  ok(w.location.hash === '#plan/flights' && d.getElementById('to-input').value === '', 'it opens the screen and fills in nothing');

  // ---- other buttons only open a screen
  await goTo('#home');
  for (const [type, label, hash] of [['visa_map', 'Open the Visa map', '#plan/visa'], ['find_destinations', 'Open Find destinations', '#plan/destinations'],
    ['meet_halfway', 'Open Meet half way', '#plan/meet'], ['plan_trip', 'Open Plan my trip', '#plan/plan-my-trip'], ['dashboard', 'Open the Dashboard', '#plan/dashboard']]) {
    await goTo('#home');
    next = { status: 200, body: { answer: '', say: 'Try this.', action: { type, place: 'Rome' } }, delay: 0 };
    await ask(float.querySelector('form'), floatInput, 'help', 100);
    const b = float.querySelector('.ai-reply-action');
    ok(!!b && b.textContent === label, `${type}: the button says ${b && b.textContent}`);
    b.click();
    await tick(40);
    ok(w.location.hash === hash, `${type}: it opens ${hash}`);
  }
  await goTo('#home');
  next = { status: 200, body: { answer: '', say: 'Odd.', action: { type: 'wipe_everything', place: '' } }, delay: 0 };
  await ask(float.querySelector('form'), floatInput, 'hello', 100);
  ok(say(float) === 'Odd.' && !float.querySelector('.ai-reply-action'), 'a button the page does not know is not shown');

  // ---- the model's words are text, never markup
  next = { status: 200, body: { answer: '', say: '<img src="x" id="evil"> <b>bold</b>', action: null }, delay: 0 };
  await ask(float.querySelector('form'), floatInput, 'show me something');
  ok(d.getElementById('evil') === null && float.querySelector('.ai-reply-text b') === null && say(float) === '<img src="x" id="evil"> <b>bold</b>', 'what the model writes is shown as plain text');

  // ---- thinking, closing, moving on, one at a time
  next = { status: 200, body: { answer: '', say: 'Slow answer.', action: null }, delay: 150 };
  const n0 = requests.length;
  await ask(float.querySelector('form'), floatInput, 'slow one', 10);
  ok(say(float) === 'Thinking…' && bubbleOf(float).classList.contains('is-thinking'), 'while it thinks the bubble says so');
  floatInput.value = 'second question';
  float.querySelector('form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await tick(10);
  ok(requests.length === n0 + 1 && floatInput.value === 'second question', 'a second question while it thinks is not sent and is not lost');
  await tick(250);
  ok(say(float) === 'Slow answer.', 'then the answer');
  float.querySelector('.ai-reply-close').click();
  ok(bubbleOf(float).hidden, 'the close button hides it');
  await ask(float.querySelector('form'), floatInput, 'again');
  ok(!bubbleOf(float).hidden, 'it comes back with the next answer');
  floatInput.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok(bubbleOf(float).hidden, 'Escape hides it');
  next = { status: 200, body: { answer: '', say: 'Too late.', action: null }, delay: 150 };
  floatInput.value = '';
  await ask(float.querySelector('form'), floatInput, 'will move on', 10);
  await goTo('#plan/visa');
  await tick(250);
  ok(bubbleOf(float).hidden, 'an answer that arrives after the person moved to another screen is dropped');
  await goTo('#home');
  next = { status: 200, body: { answer: '', say: 'Old.', action: null }, delay: 0 };
  await ask(float.querySelector('form'), floatInput, 'one');
  await goTo('#plan/visa');
  ok(bubbleOf(float).hidden, 'moving to another screen hides the answer');

  // ---- trouble
  await goTo('#home');
  next = { status: 503, body: { detail: { code: 'not_configured', message: 'x' } } };
  await ask(float.querySelector('form'), floatInput, 'hi');
  ok(/not switched on/.test(say(float)), `not set up: says so ${say(float)}`);
  next = { status: 429, body: { detail: { code: 'rate', message: 'That is a lot of questions. Try again in a little while.' } } };
  await ask(float.querySelector('form'), floatInput, 'hi');
  ok(say(float) === 'That is a lot of questions. Try again in a little while.', 'too many questions: the server\'s reason');
  next = { status: 502, body: { detail: { code: 'upstream', message: 'x' } } };
  await ask(float.querySelector('form'), floatInput, 'hi');
  ok(/could not reach the helper/.test(say(float)), 'a failing service: a plain sentence');
  next = { status: 200, body: {}, delay: 0, reject: true };
  await ask(float.querySelector('form'), floatInput, 'hi');
  ok(/could not reach the helper/.test(say(float)), 'a server that cannot be reached: a plain sentence');
  next = { status: 200, body: { answer: '', say: '', action: null }, delay: 0 };
  await ask(float.querySelector('form'), floatInput, 'hi');
  ok(/did not understand/.test(say(float)), 'an empty answer: a plain sentence');

  const late = errors.filter((e) => !e.includes('Could not load'));
  ok(late.length === 0, `no script errors at any point ${late.length ? JSON.stringify(late.slice(0, 2)) : ''}`);
  w.close();
  process.exit(process.exitCode || 0);      // the page's timers would keep the test running
})();
