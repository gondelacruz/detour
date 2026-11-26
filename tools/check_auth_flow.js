/* Checks auth.js against a running server, with two pretend browsers (a laptop and a phone).
   Start the server first (uvicorn server.app:app --port 8765), then:  node tools/check_auth_flow.js
   It creates throwaway accounts with random emails and deletes the one it can. */
const fs = require('fs');
const vm = require('vm');
const ROOT = require('path').join(__dirname, '..') + '/';
const BASE = 'http://127.0.0.1:8765';
const ui = fs.readFileSync(ROOT + 'ui.js', 'utf8');
const pick = (name) => ui.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`))[0];
const authSrc = fs.readFileSync(ROOT + 'auth.js', 'utf8').replace(/\(async function checkSession[\s\S]*$/, '');

function device(name) {
  const store = new Map();
  const jar = {};
  const reloads = { n: 0 };
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const fakeFetch = async (url, opts = {}) => {
    const headers = { ...(opts.headers || {}) };
    if (jar.c) headers.cookie = jar.c;
    let res; try { res = await fetch(BASE + url, { ...opts, headers }); } catch (e) { console.log('FETCHERR', e.message, e.cause && e.cause.message); throw e; }
    const set = res.headers.get('set-cookie');
    if (set) {
      const [pair] = set.split(';');
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(set)) delete jar.c; else jar.c = pair;
    }
    return res;
  };
  const ctx = vm.createContext({
    localStorage, sessionStorage: { getItem: () => null, setItem() {} }, location: { reload: () => { reloads.n += 1; }, hash: '' },
    window: { addEventListener() {} }, fetch: fakeFetch, AbortController, setTimeout, clearTimeout, console,
  });
  vm.runInContext(pick('readStore') + pick('writeStore') + authSrc +
    '\nthis.api = { authUser, authRegister, authLogin, authLogout, authChangePassword, authDeleteAccount, writeStore, readStore, syncPull };', ctx);
  return { name, api: ctx.api, store, reloads, jar };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label} ${ok ? '' : extra}`); if (!ok) failed += 1; };

(async () => {
  const email = `e2e${Date.now()}@example.com`;
  const a = device('laptop');
  a.api.writeStore('detour.saved', [{ id: 'mine' }, { id: 'sample-1', sample: true }]);
  check('anonymous: nothing signed in', a.api.authUser() === null);
  check('wrong password gives a message', /do not match|could not be reached/.test((await a.api.authLogin(email, 'nothing at all')) || ''));
  const reg = await a.api.authRegister('Ana', email, 'password123'); check('register works', reg === null, String(reg));
  check('session remembered locally', a.api.authUser().email === email);
  check('sample trips dropped from this browser', JSON.stringify(a.api.readStore('detour.saved')) === '[{"id":"mine"}]', JSON.stringify(a.api.readStore('detour.saved')));
  a.api.writeStore('detour.currency', 'USD');
  const tinyDoc = { id: 't1', title: 'Lisbon', stops: [{ name: 'Lisbon', nights: 2 }], days: [{ stop: 'Lisbon', title: 'Arrive', items: [{ name: 'Old Gate', when: 'Morning' }] }] };
  a.api.writeStore('detour.itineraries', { t1: tinyDoc });
  a.api.writeStore('detour.account', { profile: { name: 'Ana' }, travellers: [{ name: 'Sam' }], loyalty: [], discounts: [] });
  await sleep(1500);

  const b = device('phone');
  check('login on a second device', (await b.api.authLogin(email, 'password123')) === null);
  check('phone got saved trips', JSON.stringify(b.api.readStore('detour.saved')) === '[{"id":"mine"}]', JSON.stringify(b.api.readStore('detour.saved')));
  check('phone got currency', b.api.readStore('detour.currency') === 'USD');
  check('phone got the itinerary, as the server cleaned it', ((b.api.readStore('detour.itineraries') || {}).t1 || {}).days?.[0]?.items?.[0]?.name === 'Old Gate' && b.api.readStore('detour.itineraries').t1.v === 1);
  check('phone got travellers', (b.api.readStore('detour.account') || {}).travellers?.[0]?.name === 'Sam');

  b.api.writeStore('detour.saved', [{ id: 'mine' }, { id: 'from-phone' }]);
  await sleep(1500);
  check('laptop pulls the phone change', (await a.api.syncPull()) === true && a.api.readStore('detour.saved').length === 2);
  check('nothing new, nothing replaced', (await a.api.syncPull()) === false);

  check('wrong current password refused', !!(await a.api.authChangePassword('wrong one', 'another pass 1')));
  check('password changed', (await a.api.authChangePassword('password123', 'another pass 1')) === null);
  check('old password no longer works', !!(await device('x').api.authLogin(email, 'password123')));

  await a.api.authLogout();
  check('logout clears this browser', a.api.authUser() === null && a.api.readStore('detour.saved', null) === null && a.reloads.n > 0);
  const c = device('new person');
  check('another account starts empty', (await c.api.authRegister('Bo', `bo${Date.now()}@example.com`, 'password123')) === null && c.api.readStore('detour.saved', null) === null);
  check('delete needs the right password', !!(await c.api.authDeleteAccount('wrong wrong')));
  await c.api.authDeleteAccount('password123');
  check('delete forgets the browser', c.api.authUser() === null);
  console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
  process.exit(failed ? 1 : 0);
})();
