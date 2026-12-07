// Renders the real page in jsdom and checks the helper in Plan my trip: what happens to a sentence the question does not understand,
// and the see-through bubble above the chat bar that shows what the helper says.
//   JSDOM=/path/to/node_modules/jsdom node tools/check_helper_page.js
// The network is faked: /api/assistant answers with whatever the test sets in `next`.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const repo = process.env.REPO || process.cwd();
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push(String(e.message || e).slice(0, 160)));

const requests = [];       // the bodies the page sent to /api/assistant
let next = { status: 200, body: { answer: '', say: '' }, delay: 0, reject: false };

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
  const stage = () => w.eval('plan.stage');
  const replyBox = () => d.getElementById('plan-reply');
  const note = () => (replyBox().hidden ? '' : d.getElementById('plan-reply-text').textContent);   // what the bubble above the bar says
  const question = () => d.getElementById('plan-question').textContent;
  const goTo = (s) => { w.eval(`helperBusy = false; plan.stage = '${s}'; renderStage();`); };
  const type = async (text, wait = 60) => {
    d.getElementById('plan-text').value = text;
    d.getElementById('plan-composer').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await tick(wait);
  };
  const HELP_FLEX = w.eval('HELP.flex');
  w.eval('startPlan()');
  ok(stage() === 'intro', 'the plan starts at its introduction');
  d.getElementById('plan-start').click();
  await tick();
  ok(stage() === 'dates' && question() === 'Do you already have dates?', 'Start opens the dates question');

  // ---- what the page understands by itself never goes to the server
  goTo('flex');
  await type('weekend');
  ok(requests.length === 0 && stage() === 'pax' && w.eval('plan.nights') === 3, 'a typed form the question knows is read at once, with no request');

  // ---- a sentence the question does not know goes to the helper, and its answer goes back through the same handler
  w.eval('plan.facts = {}; renderFacts();');
  goTo('dates');
  next = { status: 200, body: { answer: 'not yet', say: 'No problem, we will keep it flexible.' }, delay: 0 };
  await type('maybe in spring, not sure');
  ok(requests.length === 1 && requests[0].stage === 'dates' && requests[0].text === 'maybe in spring, not sure' && requests[0].facts === '' && requests[0].region === '',
    `the sentence is sent with the question it was typed at ${JSON.stringify(requests[0])}`);
  ok(stage() === 'flex' && question() === 'Roughly how long is the trip?', 'the helper\'s answer moved the plan on, as if it had been typed');
  ok(note() === 'No problem, we will keep it flexible.', 'its sentence shows under the next question');

  next = { status: 200, body: { answer: 'two weeks', say: 'Two weeks it is.' }, delay: 0 };
  await type('around ten days');
  ok(stage() === 'pax' && w.eval('plan.nights') === 14 && d.getElementById('plan-facts').textContent === 'Flexible, 14 nights', 'a translated length is applied (14 nights)');

  // ---- the facts so far travel with the next question
  next = { status: 200, body: { answer: '', say: 'Tell me where each person flies from.' }, delay: 0 };
  await type('hmm what now');
  ok(requests[requests.length - 1].facts === 'Flexible, 14 nights' && requests[requests.length - 1].stage === 'pax', 'what has been decided so far is sent');
  ok(stage() === 'pax' && note() === 'Tell me where each person flies from.', 'no answer: the plan stays and the helper\'s sentence shows');

  // ---- an answer the page cannot use changes nothing
  goTo('dest');
  next = { status: 200, body: { answer: 'Narnia', say: 'Narnia sounds lovely.' }, delay: 0 };
  await type('somewhere with a wardrobe');
  ok(stage() === 'dest' && w.eval('plan.place') === null && note() === 'Narnia sounds lovely.', 'a place the list does not have is not set');
  next = { status: 200, body: { answer: 'Lisbon', say: 'Lisbon, good choice.' }, delay: 0 };
  await type('that city with the yellow trams in Portugal');
  ok(stage() === 'countries' && w.eval('plan.place.name') === 'Lisbon' && note() === 'Lisbon, good choice.', 'a place the list has is set, and the helper\'s sentence stays');

  // ---- a question typed where an answer was expected
  goTo('countries');
  next = { status: 200, body: { answer: '', say: 'Many people pick two or three. How many do you want?' }, delay: 0 };
  await type('how many do people usually do?');
  ok(stage() === 'countries' && /How many/.test(note()), 'a question is answered and the question stays');
  next = { status: 200, body: { answer: '99', say: 'Ninety-nine!' }, delay: 0 };
  await type('all of them');
  ok(stage() === 'countries' && w.eval('plan.countries') !== 99, 'a number outside 1 to 6 is refused by the page');

  // ---- trouble: the page falls back to its own hint
  goTo('flex');
  next = { status: 429, body: { detail: { code: 'rate', message: 'That is a lot of questions. Try again in a little while.' } } };
  await type('as long as the money lasts');
  ok(note() === `That is a lot of questions. Try again in a little while. ${HELP_FLEX}`, 'too many questions: the reason and the hint');
  next = { status: 429, body: { detail: { code: 'budget', message: 'The helper has had its questions for today. Pick one of the options above.' } } };
  await type('whatever works');
  ok(note().startsWith('The helper has had its questions for today.') && note().endsWith(HELP_FLEX), 'the daily limit: the reason and the hint');
  next = { status: 502, body: { detail: { code: 'upstream', message: 'x' } } };
  await type('surprise us');
  ok(note() === HELP_FLEX, 'a failing service: only the hint');
  w.eval('helperOn = null');
  next = { status: 200, body: {}, delay: 0, reject: true };
  const before = requests.length;
  await type('no idea honestly');
  ok(note() === HELP_FLEX && requests.length === before + 1 && w.eval('helperOn') === null, 'a server that cannot be reached: the hint, and it tries again next time');
  next = { status: 200, body: { answer: '', say: 'Back again.' }, delay: 0, reject: false };
  await type('hello again');
  ok(note() === 'Back again.' && w.eval('helperOn') === true, 'it works again when the server is back');

  // ---- not set up: asked once, then not again
  w.eval('helperOn = null');
  next = { status: 503, body: { detail: { code: 'not_configured', message: 'The helper is not set up on this server yet.' } } };
  const n0 = requests.length;
  await type('something odd');
  ok(note() === HELP_FLEX && w.eval('helperOn') === false && requests.length === n0 + 1, 'not set up: the hint, and the page remembers');
  await type('something else odd');
  ok(note() === HELP_FLEX && requests.length === n0 + 1, 'and does not ask again');
  w.eval('helperOn = null');

  // ---- moving on while it thinks
  goTo('dest');
  next = { status: 200, body: { answer: '', say: 'Late sentence.' }, delay: 150 };
  await type('slow one', 10);
  ok(note() === 'Thinking…' && replyBox().classList.contains('is-thinking'), 'while it thinks the bubble says so');
  w.eval("plan.stage = 'region'; renderStage();");
  await tick(250);
  ok(stage() === 'region' && note() !== 'Late sentence.' && note() !== 'Thinking…', 'an answer that arrives after the person moved on is dropped');

  // ---- one at a time
  goTo('flex');
  next = { status: 200, body: { answer: '', say: 'First answer.' }, delay: 120 };
  const n1 = requests.length;
  await type('one', 10);
  await type('two', 10);
  ok(requests.length === n1 + 1 && note() === HELP_FLEX, 'a second sentence while it thinks gets the hint and no second request');
  await tick(250);

  // ---- not in the results
  goTo('results');
  const n2 = requests.length;
  await type('something about the trips');
  ok(requests.length === n2, 'the results stage asks the helper nothing');
  ok(/Swipe the trip above/.test(note()), 'the results stage answers with its own hint, in the bubble');

  // ---- a button in the bubble: a travel question that leads to Book flights with the place filled in
  goTo('dates');
  next = { status: 200, body: { answer: '', say: 'Hungary is mild in March. Want to look at flights to Budapest?', action: { type: 'book_flights', place: 'Budapest' } }, delay: 0 };
  await type('what is the weather like in Hungary?', 120);
  const planButton = d.querySelector('#plan-reply .ai-reply-action');
  ok(!!planButton && planButton.textContent === 'Book flights to Budapest', `the answer comes with a button ${planButton && planButton.textContent}`);
  ok(stage() === 'dates' && /flights to Budapest/.test(note()), 'the question stays and the sentence offers the button');
  planButton.click();
  await tick(60);
  ok(w.location.hash === '#plan/flights' && d.getElementById('to-input').value === 'Budapest', 'pressing it opens Book flights with Budapest filled in');
  ok(replyBox().hidden, 'and the bubble closes');
  w.location.hash = '#plan/plan-my-trip';
  await tick(40);

  // ---- the bubble above the bar
  const bar = d.getElementById('plan-bar');
  const bubble = replyBox();
  ok(bubble.parentElement === bar && bar.lastElementChild === d.getElementById('plan-composer') && bubble.nextElementSibling === d.getElementById('plan-composer'),
    'the bubble sits in the bar\'s wrapper, right above the text box');
  ok(!!bubble.textContent.match(/\bAI\b/) && bubble.getAttribute('role') === 'status', 'it is labelled AI and announced politely');
  goTo('dest');
  ok(bubble.hidden, 'it is hidden until the helper says something');
  next = { status: 200, body: { answer: '', say: 'Prague is cold in January, so pack a warm coat.' }, delay: 100 };
  await type('is it cold in prague in january?', 10);
  ok(!bubble.hidden && bubble.classList.contains('is-thinking') && note() === 'Thinking…', 'a question shows the bubble at once, thinking');
  await tick(200);
  ok(!bubble.hidden && !bubble.classList.contains('is-thinking') && note() === 'Prague is cold in January, so pack a warm coat.', 'then the answer');
  ok(stage() === 'dest' && question() === 'Do you have a destination or region in mind?', 'and the question underneath stays');
  d.getElementById('plan-reply-close').click();
  ok(bubble.hidden && d.getElementById('plan-reply-text').textContent === '', 'the close button hides it');
  next = { status: 200, body: { answer: '', say: 'Another answer.' }, delay: 0 };
  await type('anything else to know?');
  ok(!bubble.hidden, 'it comes back with the next answer');
  d.getElementById('plan-text').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  ok(bubble.hidden, 'Escape in the text box hides it');
  next = { status: 200, body: { answer: '', say: 'Old answer.' }, delay: 0 };
  await type('one more question');
  d.getElementById('plan-text').value = 'surprise me';
  d.getElementById('plan-composer').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await tick(30);
  ok(note() !== 'Old answer.', 'a new question does not leave the old answer hanging');
  next = { status: 200, body: { answer: '', say: 'Move on.' }, delay: 0 };
  goTo('flex');
  await type('hmm, what now?');
  ok(!bubble.hidden, 'an answer is showing before the person moves on');
  d.querySelector('#plan-answer button, #plan-answer [role="button"], #plan-answer .pill, #plan-answer .option')?.click();
  await tick(30);
  if (stage() === 'flex') w.eval("plan.stage = 'dest'; renderStage();");
  ok(bubble.hidden, 'moving to another question hides it');
  next = { status: 200, body: { answer: '', say: '<img src="x" id="evil"> <b>bold</b> **hi**' }, delay: 0 };
  await type('can you show me something fancy?');
  ok(d.getElementById('evil') === null && d.querySelector('#plan-reply b') === null && note() === '<img src="x" id="evil"> <b>bold</b> **hi**',
    'the helper\'s words are shown as plain text, never as markup');
  w.eval("plan.stage = 'intro'; renderStage();");
  ok(!bar.hidden && bubble.hidden, 'on the introduction the bar shows (it opens the AI assistant) and the bubble does not');

  const late = errors.filter((e) => !e.includes('Could not load'));
  ok(late.length === 0, `no script errors at any point ${late.length ? JSON.stringify(late.slice(0, 2)) : ''}`);
})();
