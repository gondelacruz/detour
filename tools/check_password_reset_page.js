// Renders the real page in jsdom and checks the forgotten-password screens: the link on the log-in form only when the server can email,
// the "email me a link" form and its answer, and the page a reset link opens (token taken off the address, passwords checked, what is sent).
//   JSDOM=/path/to/node_modules/jsdom node tools/check_password_reset_page.js
// The network is faked: auth/config, auth/forgot, auth/reset and me/data answer from `server` below.
const { JSDOM, VirtualConsole } = require(process.env.JSDOM || 'jsdom');
const path = require('path');
const { pathToFileURL } = require('url');
const repo = process.env.REPO || process.cwd();
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => { const text = String(e.message || e); if (!text.includes('L is not defined')) errors.push(text.slice(0, 160)); });

const server = { reset: true, forgot: { status: 200, body: { ok: true } }, resetAnswer: { status: 200, body: { user: { email: 'ana@example.com', name: 'Ana' } } }, calls: [] };

function boot(hash = '') {
  const url = pathToFileURL(path.join(repo, 'index.html')).href + hash;
  return JSDOM.fromFile(path.join(repo, 'index.html'), {
    url, runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(window) {
      const store = new Map();
      Object.defineProperty(window, 'localStorage', { configurable: true, value: {
        getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }, clear: () => store.clear() } });
      window.fetch = (u, options = {}) => {
        const p = new URL(String(u), 'http://x').pathname;
        const body = options.body ? JSON.parse(options.body) : null;
        server.calls.push({ path: p, method: options.method || 'GET', body });
        const answer = (status, data) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(data) });
        if (p === '/api/auth/config') return answer(200, { reset: server.reset });
        if (p === '/api/auth/forgot') return answer(server.forgot.status, server.forgot.body);
        if (p === '/api/auth/reset') return answer(server.resetAnswer.status, server.resetAnswer.body);
        if (p === '/api/me/data') return answer(200, {});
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
const TOKEN = 'abcDEF123_-abcDEF123_-abcDEF123_-abcDEF12';

async function type(w, input, value) {
  input.value = value;
  input.dispatchEvent(new w.Event('input', { bubbles: true }));
}
async function submit(w, form) {
  form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await tick(80);
}

(async () => {
  // ---- the log-in form ----
  server.reset = true;
  let dom = await boot();
  let w = dom.window;
  let d = w.document;
  const loadErrors = errors.filter((e) => !e.includes('Could not load'));
  ok(loadErrors.length === 0, `no script errors while the page loads ${loadErrors.length ? JSON.stringify(loadErrors.slice(0, 2)) : ''}`);
  d.querySelector('.account').click();
  await tick();
  let pop = d.querySelector('.account-pop');
  ok(pop && !pop.hidden, 'the account popover opens');
  const forgot = pop.querySelector('.acct-forgot .acct-link');
  ok(forgot && forgot.textContent === 'Forgot password?', 'the log-in form offers "Forgot password?" when the server can email');

  // register tab: no link
  [...pop.querySelectorAll('.acct-switch button')].find((b) => b.textContent === 'Register').click();
  await tick();
  ok(!pop.querySelector('.acct-forgot'), 'the register form does not offer it');
  [...pop.querySelectorAll('.acct-switch button')].find((b) => b.textContent === 'Log in').click();
  await tick();

  // ---- ask for a link ----
  await type(w, pop.querySelector('input[type="email"]'), 'ana@example.com');
  pop.querySelector('.acct-forgot .acct-link').click();
  await tick();
  ok(pop.querySelector('.acct-head h3').textContent === 'Forgot your password?', 'it opens the forgot-password form');
  ok(pop.querySelector('input[type="email"]').value === 'ana@example.com', 'the email typed on the log-in form is carried over');
  ok(!pop.querySelector('.acct-switch'), 'the Log in / Register tabs are not shown there');
  let form = pop.querySelector('form');
  await type(w, pop.querySelector('input[type="email"]'), 'not an email');
  server.calls.length = 0;
  await submit(w, form);
  ok(pop.querySelector('.acct-error').textContent === 'Enter a valid email address.' && !server.calls.some((c) => c.path === '/api/auth/forgot'), 'a badly typed email is stopped before anything is sent');
  await type(w, pop.querySelector('input[type="email"]'), '  ana@example.com ');
  await submit(w, form);
  const asked = server.calls.find((c) => c.path === '/api/auth/forgot');
  ok(asked && asked.method === 'POST' && asked.body.email === 'ana@example.com', 'the email is sent (trimmed) to /api/auth/forgot');
  const note = pop.querySelector('.acct-note');
  ok(note && /If there is an account for ana@example.com, a link is on its way/.test(note.textContent), 'the answer says a link is on its way, without saying whether the account exists');
  ok(!pop.querySelector('input'), 'the form is replaced by the message');
  pop.querySelector('.acct-link').click();
  await tick();
  ok(pop.querySelector('.acct-head h3').textContent === 'Welcome back', '"Back to log in" returns to the log-in form');

  // a server that cannot send
  server.forgot = { status: 503, body: { detail: 'Resetting a password by email is not set up on this server yet.' } };
  pop.querySelector('.acct-forgot .acct-link').click();
  await tick();
  await type(w, pop.querySelector('input[type="email"]'), 'ana@example.com');
  await submit(w, pop.querySelector('form'));
  ok(/not set up on this server/.test(pop.querySelector('.acct-error').textContent), 'a server that cannot send says so');
  server.forgot = { status: 429, body: { detail: 'Too many requests. Wait a while and try again.' } };
  await submit(w, pop.querySelector('form'));
  ok(/Too many requests/.test(pop.querySelector('.acct-error').textContent), 'a rate limit message is shown');
  server.forgot = { status: 200, body: { ok: true } };

  // ---- a server that cannot email: no link ----
  server.reset = false;
  dom = await boot();
  w = dom.window;
  d = w.document;
  d.querySelector('.account').click();
  await tick();
  ok(!d.querySelector('.account-pop .acct-forgot .acct-link'), 'no "Forgot password?" when the server cannot email');

  // ---- opening a reset link on a fresh visit ----
  server.reset = true;
  dom = await boot(`#reset/${TOKEN}`);
  w = dom.window;
  d = w.document;
  pop = d.querySelector('.account-pop');
  ok(pop && !pop.hidden && pop.querySelector('.acct-head h3').textContent === 'Choose a new password', 'a reset link opens "Choose a new password"');
  ok(!w.location.hash, 'the token is taken off the address');
  form = pop.querySelector('form');
  const [first, again] = pop.querySelectorAll('input[type="password"]');
  server.calls.length = 0;
  await type(w, first, 'short');
  await type(w, again, 'short');
  await submit(w, form);
  ok(/at least 8 characters/.test(pop.querySelector('.acct-error').textContent) && !server.calls.some((c) => c.path === '/api/auth/reset'), 'a short password is stopped before anything is sent');
  await type(w, first, 'a brand new one');
  await type(w, again, 'a different one');
  await submit(w, form);
  ok(/not the same/.test(pop.querySelector('.acct-error').textContent) && !server.calls.some((c) => c.path === '/api/auth/reset'), 'two different passwords are stopped');

  server.resetAnswer = { status: 400, body: { detail: 'This link has expired or was already used. Ask for a new one.' } };
  await type(w, again, 'a brand new one');
  await submit(w, form);
  const tried = server.calls.find((c) => c.path === '/api/auth/reset');
  ok(tried && tried.body.token === TOKEN && tried.body.password === 'a brand new one', 'the token and the new password are sent to /api/auth/reset');
  ok(/expired or was already used/.test(pop.querySelector('.acct-error').textContent), 'an expired link says so');
  ok(!w.localStorage.getItem('detour.session'), 'nobody is signed in after a failure');
  const newLink = [...pop.querySelectorAll('.acct-link')].find((b) => b.textContent === 'Send me a new link');
  ok(!!newLink, 'the form offers "Send me a new link"');
  newLink.click();
  await tick();
  ok(pop.querySelector('.acct-head h3').textContent === 'Forgot your password?', 'which opens the forgot-password form');

  // success: back to the reset form by a second link, in the same page (hash change)
  server.resetAnswer = { status: 200, body: { user: { email: 'ana@example.com', name: 'Ana' } } };
  w.location.hash = `#reset/${TOKEN}`;
  await tick(100);
  ok(pop.querySelector('.acct-head h3').textContent === 'Choose a new password', 'a reset link opened in a page that is already open works too');
  const fields = pop.querySelectorAll('input[type="password"]');
  await type(w, fields[0], 'a brand new one');
  await type(w, fields[1], 'a brand new one');
  await submit(w, pop.querySelector('form'));
  await tick(150);
  const session = JSON.parse(w.localStorage.getItem('detour.session') || 'null');
  ok(session && session.email === 'ana@example.com', 'after a good reset this browser is signed in');
  ok(server.calls.some((c) => c.path === '/api/me/data'), 'and its saved things are fetched');

  // ---- a link that is not a reset link is left alone ----
  dom = await boot('#privacy');
  d = dom.window.document;
  const quiet = d.querySelector('.account-pop');
  ok(!quiet || quiet.hidden, 'other addresses do not open the popover');
  ok(/Email/.test(d.querySelector('.privacy-body').textContent) && /Resend or Brevo/.test(d.querySelector('.privacy-body').textContent), 'the privacy page says who sends the mail');

  // jsdom cannot reload a page: that is what a good reset does last, so its complaint is expected
  const real = errors.filter((e) => !e.includes('Could not load') && !e.includes('Not implemented: navigation'));
  ok(real.length === 0, `no script errors at any point ${real.length ? JSON.stringify(real.slice(0, 2)) : ''}`);
  process.exit(process.exitCode || 0);
})();
