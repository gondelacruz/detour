/* Detour: signing in, and keeping your saved things on the server.

   The browser keeps a copy of everything in localStorage so the site opens at once; while someone is signed in,
   every change is also sent to the server (a moment later, one request per item), and on every visit the
   server's newer copies replace older local ones. If two devices change the same item, the last change wins.
   Who is signed in is remembered here only as { email, name } so the page can show it straight away; the real
   proof is the session cookie, which the page cannot read. */

const SESSION_KEY = 'detour.session';
const SYNC_TIMES_KEY = 'detour.sync-times';   // item -> the server's time for our copy
const SYNC_DIRTY_KEY = 'detour.sync-dirty';   // items changed here that the server has not confirmed yet
const SYNC_SEEN_KEY = 'detour.sync-seen';     // item -> a fingerprint of the copy the server has, so a write that changes nothing is not sent
const SYNC_BASE_KEY = 'detour.sync-base';     // the account as the server last had it, to merge edits made on two devices
// Local store name -> name on the server
const SYNC_KEYS = {
  'detour.account': 'account',
  'detour.saved': 'saved',
  'detour.booked': 'booked',
  'detour.currency': 'currency',
  'detour.units': 'units',
  'detour.itineraries': 'itineraries',
};
const AUTH_TIMEOUT_MS = 20000;   // the free server can need a minute to wake up
const SYNC_DELAY_MS = 600;

function authUser() {
  const user = readStore(SESSION_KEY, null);
  return user && user.email ? user : null;
}

// One call to the server. Returns { ok, status, data }, or { ok: false, status: 0 } when it cannot be reached.
async function authCall(method, path, body, keepalive = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);
  try {
    const response = await fetch(`/api/${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      keepalive,
    });
    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

function authProblem(result, fallback) {
  if (result.status === 0) return 'Detour could not be reached. If it was asleep, wait a minute and try again.';
  const detail = result.data && result.data.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return 'Check the details you entered.';
  return fallback;
}

/* ---------- keeping items in step ---------- */

function syncRead(name, fallback) {
  return readStore(name, fallback);
}

// Example trips made for a first visit are never sent to the server
function withoutSamples(value) {
  return Array.isArray(value) ? value.filter((item) => !(item && item.sample)) : value;
}

function markDirty(serverKey, on) {
  const dirty = new Set(syncRead(SYNC_DIRTY_KEY, []));
  if (on) dirty.add(serverKey);
  else dirty.delete(serverKey);
  try {
    localStorage.setItem(SYNC_DIRTY_KEY, JSON.stringify([...dirty]));
  } catch (error) {
    // Nothing to do
  }
}

function rememberSyncTime(serverKey, time) {
  const times = syncRead(SYNC_TIMES_KEY, {});
  times[serverKey] = time;
  try {
    localStorage.setItem(SYNC_TIMES_KEY, JSON.stringify(times));
  } catch (error) {
    // Nothing to do
  }
}

// A short fingerprint of a value, to tell whether a write changed anything
function syncPrint(value) {
  const text = JSON.stringify(value === undefined ? null : value);
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${text.length}:${hash}`;
}

// What the server now holds for an item: remembered so later writes can be compared with it
function syncSeen(serverKey, value) {
  const seen = syncRead(SYNC_SEEN_KEY, {});
  seen[serverKey] = syncPrint(value);
  try {
    localStorage.setItem(SYNC_SEEN_KEY, JSON.stringify(seen));
    if (serverKey === 'account') localStorage.setItem(SYNC_BASE_KEY, JSON.stringify(value));
  } catch (error) {
    // Nothing to do
  }
}

/* Both devices changed the account: each part (travellers, loyalty, discounts, visited, profile...) is taken from
   the device that changed it, so a passport added on the phone and a country visited on the laptop both stay. */
function mergeAccount(mine, theirs, base) {
  if (!mine || typeof mine !== 'object') return theirs;
  if (!theirs || typeof theirs !== 'object') return mine;
  const merged = { ...theirs };
  Object.keys(mine).forEach((part) => {
    const value = theirs[part];
    const theirsEmpty = value == null || value === '' || (typeof value === 'object' && !Object.keys(value).length);
    // Without the last shared copy, this device's part only fills what the server has empty
    const changedHere = base ? JSON.stringify(mine[part]) !== JSON.stringify(base[part]) : theirsEmpty;
    if (changedHere) merged[part] = mine[part];
  });
  return merged;
}

const syncPending = new Map();   // server key -> timer
async function syncSend(serverKey, keepalive = false) {
  const storeKey = Object.keys(SYNC_KEYS).find((k) => SYNC_KEYS[k] === serverKey);
  if (!storeKey || !authUser()) return;
  const value = withoutSamples(syncRead(storeKey, null));
  const result = await authCall('PUT', `me/data/${serverKey}`, { value }, keepalive);
  if (result.ok) {
    rememberSyncTime(serverKey, result.data.updated_at);
    syncSeen(serverKey, value);
    markDirty(serverKey, false);
  } else if (result.status === 401) {
    authForget(); // the session ended elsewhere
  }
}

// Called by writeStore (ui.js) after every local write
function syncPush(storeKey) {
  const serverKey = SYNC_KEYS[storeKey];
  if (!serverKey || !authUser()) return;
  // A write that leaves the item as the server has it is not a change: sending it could undo another device's edit
  const seen = syncRead(SYNC_SEEN_KEY, {});
  if (seen[serverKey] && seen[serverKey] === syncPrint(withoutSamples(syncRead(storeKey, null)))) {
    markDirty(serverKey, false);
    return;
  }
  markDirty(serverKey, true);
  clearTimeout(syncPending.get(serverKey));
  syncPending.set(serverKey, setTimeout(() => {
    syncPending.delete(serverKey);
    syncSend(serverKey);
  }, SYNC_DELAY_MS));
}

// Leaving the page: send whatever is still waiting
window.addEventListener('pagehide', () => {
  syncPending.forEach((timer, serverKey) => {
    clearTimeout(timer);
    syncSend(serverKey, true);
  });
  syncPending.clear();
});

// Example trips shown to a visitor are not part of anyone's account: drop them from this browser on sign-in
function dropLocalSamples() {
  ['detour.saved', 'detour.booked'].forEach((key) => {
    const list = syncRead(key, null);
    if (Array.isArray(list) && list.some((item) => item && item.sample)) {
      try {
        localStorage.setItem(key, JSON.stringify(withoutSamples(list)));
      } catch (error) {
        // Nothing to do
      }
    }
  });
}

/* The server's copies against ours. Returns true when something local was replaced. */
async function syncPull() {
  dropLocalSamples();
  const result = await authCall('GET', 'me/data');
  if (result.status === 401) {
    authForget();
    return false;
  }
  if (!result.ok) return false;
  const times = syncRead(SYNC_TIMES_KEY, {});
  const dirty = new Set(syncRead(SYNC_DIRTY_KEY, []));
  let changed = false;
  for (const [storeKey, serverKey] of Object.entries(SYNC_KEYS)) {
    const theirs = result.data[serverKey];
    const newer = theirs && (!times[serverKey] || theirs.updated_at > times[serverKey]);
    if (dirty.has(serverKey) && newer && serverKey === 'account') {
      // Changed here and on another device since we last spoke: keep both sets of edits
      const merged = mergeAccount(withoutSamples(syncRead(storeKey, null)), theirs.value, syncRead(SYNC_BASE_KEY, null));
      try {
        localStorage.setItem(storeKey, JSON.stringify(merged));
      } catch (error) {
        continue;
      }
      await syncSend(serverKey);
      changed = true;
    } else if (dirty.has(serverKey)) {
      await syncSend(serverKey);                       // we changed it here and it never arrived
    } else if (theirs && (!times[serverKey] || theirs.updated_at > times[serverKey])) {
      try {
        localStorage.setItem(storeKey, JSON.stringify(theirs.value));
      } catch (error) {
        continue;
      }
      rememberSyncTime(serverKey, theirs.updated_at);
      syncSeen(serverKey, theirs.value);
      changed = true;
    } else if (theirs && !(syncRead(SYNC_SEEN_KEY, {}))[serverKey]) {
      syncSeen(serverKey, theirs.value);               // in step already: remember what the server holds
    } else if (!theirs && localStorage.getItem(storeKey) !== null) {
      const mine = withoutSamples(syncRead(storeKey, null));
      const empty = mine === null || (Array.isArray(mine) && !mine.length);
      if (!empty) await syncSend(serverKey);           // made before signing in: it comes along
    }
  }
  return changed;
}

/* ---------- signing in and out ---------- */

function authSetSession(user) {
  writeStore(SESSION_KEY, { email: user.email, name: user.name });
}

// Forget this person on this browser: the session, every synced item, the airports they picked (ui.js FOUND_KEY) and what they said to the itinerary AI (workspace-chat.js), so the next person starts clean
function authForget() {
  [SESSION_KEY, SYNC_TIMES_KEY, SYNC_DIRTY_KEY, SYNC_SEEN_KEY, SYNC_BASE_KEY, 'detour.found-places', 'detour.itinchat', ...Object.keys(SYNC_KEYS)].forEach((key) => {
    try {
      localStorage.removeItem(key);
    } catch (error) {
      // Nothing to do
    }
  });
  location.reload();
}

// The first versions kept demo accounts in this browser. The travellers, miles and discounts in one of them move
// to the new account (never its password), and the old copy is removed.
function authMoveOldAccount(user) {
  const old = readStore('detour.accounts', null);
  if (!old || typeof old !== 'object') return;
  const found = old.gonzalo || Object.values(old)[0];
  if (found && typeof found === 'object') {
    const profile = { ...(found.profile || {}), name: user.name, email: user.email };
    writeStore('detour.account', {
      profile,
      travellers: found.travellers || [],
      loyalty: found.loyalty || [],
      discounts: found.discounts || [],
    });
  }
  try {
    localStorage.removeItem('detour.accounts');
    localStorage.removeItem('detour.session-old');
  } catch (error) {
    // Nothing to do
  }
}

// Returns a message when it fails, or null when the person is in
async function authRegister(name, email, password) {
  const result = await authCall('POST', 'auth/register', { name, email, password });
  if (!result.ok) return authProblem(result, 'The account could not be made.');
  localStorage.removeItem('detour.account');
  authSetSession(result.data.user);
  authMoveOldAccount(result.data.user);
  await syncPull();
  return null;
}

async function authLogin(email, password) {
  const result = await authCall('POST', 'auth/login', { email, password });
  if (!result.ok) return authProblem(result, 'The log-in did not work.');
  authSetSession(result.data.user);
  await syncPull();
  return null;
}

async function authLogout() {
  await authCall('POST', 'auth/logout');
  authForget();
}

async function authChangePassword(current, next) {
  const result = await authCall('POST', 'me/password', { current, new: next });
  return result.ok ? null : authProblem(result, 'The password could not be changed.');
}

/* ---------- a forgotten password ---------- */

// Whether this server can email reset links. Only a real answer is kept, so a server that was asleep is asked again.
let authConfigAnswer = null;
async function authConfig() {
  if (authConfigAnswer) return authConfigAnswer;
  const result = await authCall('GET', 'auth/config');
  if (!result.ok) return { reset: false };
  authConfigAnswer = { reset: Boolean(result.data && result.data.reset) };
  return authConfigAnswer;
}

// Asks for a link by email. The server answers the same whether or not the address has an account, so this says nothing about that.
async function authForgot(email) {
  const result = await authCall('POST', 'auth/forgot', { email });
  return result.ok ? null : authProblem(result, 'The email could not be sent.');
}

// Spends the link's token: the password changes, every other device is signed out, and this one is signed in
async function authReset(token, password) {
  const result = await authCall('POST', 'auth/reset', { token, password });
  if (!result.ok) return authProblem(result, 'The password could not be changed.');
  authSetSession(result.data.user);
  await syncPull();
  return null;
}

async function authDeleteAccount(password) {
  const result = await authCall('DELETE', 'me', { password });
  if (!result.ok) return authProblem(result, 'The account could not be deleted.');
  authForget();
  return null;
}

/* ---------- on every visit ---------- */

(async function checkSession() {
  const user = authUser();
  if (!user) return;
  const result = await authCall('GET', 'me');
  if (result.status === 401) {
    authForget();
    return;
  }
  if (!result.ok) return;   // the server is asleep or away: work from the local copy
  authSetSession(result.data.user);
  // One refresh at most when another device changed something, so the page shows it
  const changed = await syncPull();
  const last = Number(sessionStorage.getItem('detour.synced-reload') || 0);
  if (changed && Date.now() - last > 15000) {
    sessionStorage.setItem('detour.synced-reload', String(Date.now()));
    location.reload();
  }
})();
