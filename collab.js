/* Detour: sharing an itinerary with friends.

   An itinerary is still a document kept in this browser (itinerary-store.js). Sharing adds a copy on the server that everyone with
   the invitation can change. This file keeps the two matched:

     - a change made here is sent a moment later (itinPut calls collabQueue); the server mixes it with what others changed at the same
       time and answers with the result, which replaces the local copy when nothing newer was typed meanwhile;
     - while the itinerary page is open, the server is asked every few seconds whether anyone else changed something, and the page
       draws their change (unless the person is in the middle of typing in a form: then it waits until they are done).

   `doc.shared` on the local copy is { id, role, version, dirty }: which shared trip it is, whether this person started it, the
   version of the server's copy this one last matched, and whether there are changes the server has not seen yet. A copy that
   still has changes to send keeps them if the page is closed: they go the next time the trip is opened.

   The share sheet (who is in, the invitation link, what changed) and the page for an invitation (#join/<code>) are here too. */

const COLLAB_POLL_MS = 5000;
const COLLAB_PUSH_MS = 700;

const collab = {
  meta: new Map(),      // trip id -> what the server last said: { members, activity, invite, role, version }
  timers: new Map(),    // trip id -> the timer of a change waiting to be sent
  flying: new Set(),    // trip ids with a save on its way
  state: new Map(),     // trip id -> 'synced' | 'saving' | 'offline' | 'ended'
  watching: '',         // the trip whose page is open
  loop: 0,
  ticks: 0,
  late: false,          // someone else's change arrived while the person was typing
  sheet: null,
};

Object.assign(IP_ICONS, {
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.4 3-5.2 6-5.2s5.4 1.8 6 5.2"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18.5 14.2c1.6.8 2.5 2.4 2.8 4.8"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.2"/><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  share: '<path d="M12 15V3.5M7.5 8 12 3.5 16.5 8M5 12.5v6a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.4"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  file: '<path d="M6.5 3.5h7l4.5 4.5v12a1 1 0 0 1-1 1h-10.5a1 1 0 0 1-1-1v-15.5a1 1 0 0 1 1-1Z"/><path d="M13.5 3.5V8H18M8.5 13h7M8.5 16.5h7"/>',
  camera: '<path d="M4 8.5a1.5 1.5 0 0 1 1.5-1.5H8l1.4-2h5.2L16 7h2.5A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-9Z"/><circle cx="12" cy="13" r="3.4"/>',
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l1 12.2h9l1-12.2"/>',
  code: '<path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/>',
});

/* ---------- reading and keeping ---------- */

function collabDoc(id) {
  const doc = itinGet(id);
  return doc && doc.shared ? doc : null;
}

function collabLink(invite) {
  return `${location.origin}${location.pathname}#join/${invite}`;
}

function collabClean(doc) {
  const copy = itinClone(doc);
  delete copy.shared;
  return copy;
}

// What a document says, without the bookkeeping that changes on every save
function collabContent(doc) {
  const { shared, rev, updated, ...rest } = doc || {};
  return JSON.stringify(rest);
}

function collabLearn(id, data) {
  if (!data) return;
  const before = collab.meta.get(id) || {};
  collab.meta.set(id, {
    members: data.members || before.members || [],
    activity: data.activity || before.activity || [],
    invite: data.invite || before.invite || '',
    role: data.role || before.role || 'editor',
    version: data.version || before.version || 0,
  });
  collabPaint();
}

function collabAgo(iso) {
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (!(seconds === seconds)) return '';
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

/* ---------- sending what changed here ---------- */

// Called by itinPut after a shared itinerary was changed on this device
function collabQueue(id) {
  collab.state.set(id, 'saving');
  collabPaint();
  clearTimeout(collab.timers.get(id));
  collab.timers.set(id, setTimeout(() => {
    collab.timers.delete(id);
    collabFlush(id);
  }, COLLAB_PUSH_MS));
}

async function collabFlush(id) {
  const doc = collabDoc(id);
  if (!doc || !authUser()) return;
  if (!doc.shared.dirty) {
    if (collab.state.get(id) === 'saving') { collab.state.set(id, 'synced'); collabPaint(); }
    return;
  }
  if (collab.flying.has(id)) {
    collabQueue(id);        // saved again once the one on its way is done
    return;
  }
  collab.flying.add(id);
  const sent = doc.rev;
  let res;
  try {
    res = await authCall('PUT', `shared/${doc.shared.id}`, { doc: collabClean(doc), base_version: doc.shared.version });
  } finally {
    collab.flying.delete(id);
  }
  if (res.status === 409) {                                   // someone saved at the same moment
    setTimeout(() => collabFlush(id), 400);
    return;
  }
  if (res.status === 404 || res.status === 403) { collabEnded(id); return; }
  if (!res.ok) {
    collab.state.set(id, 'offline');
    collabPaint();
    setTimeout(() => collabFlush(id), 8000);                  // the change stays marked, so nothing is lost
    return;
  }
  collabLearn(id, res.data);
  const now = collabDoc(id);
  if (now && now.rev === sent) collabAdopt(id, res.data.doc, res.data.version, res.data.role);
  else if (now && now.shared.dirty && !collab.timers.has(id)) collabQueue(id);
}

// Takes the server's copy as this device's copy (nothing newer was typed here)
function collabAdopt(id, serverDoc, version, role) {
  const cur = collabDoc(id);
  if (!cur) return;
  const next = { ...serverDoc, shared: { id: cur.shared.id, role: role || cur.shared.role, version, dirty: false } };
  const changed = collabContent(cur) !== collabContent(next);
  itinStore(next);
  collab.state.set(id, 'synced');
  collabPaint();
  if (changed) document.dispatchEvent(new CustomEvent('detour:itinerary-synced', { detail: { id } }));
}

// The shared copy is gone (the owner stopped sharing) or this person was taken out: the local copy stays, unshared
function collabEnded(id) {
  const doc = itinGet(id);
  if (doc && doc.shared) {
    const copy = { ...doc };
    delete copy.shared;
    itinStore(copy);
  }
  collab.state.set(id, 'ended');
  collab.meta.delete(id);
  collabPaint();
  document.dispatchEvent(new CustomEvent('detour:itinerary-synced', { detail: { id, ended: true } }));
}

/* ---------- asking whether others changed something ---------- */

async function collabPull(id) {
  const doc = collabDoc(id);
  if (!doc || !authUser()) return;
  const res = await authCall('GET', `shared/${doc.shared.id}?since=${doc.shared.version}`);
  if (res.status === 404 || res.status === 403) { collabEnded(id); return; }
  if (!res.ok) { collab.state.set(id, 'offline'); collabPaint(); return; }
  collabLearn(id, res.data);
  const now = collabDoc(id);
  if (res.data.changed && res.data.doc && now && !now.shared.dirty) collabAdopt(id, res.data.doc, res.data.version, res.data.role);
  else if (collab.state.get(id) !== 'saving') { collab.state.set(id, 'synced'); collabPaint(); }
}

async function collabTick() {
  const id = collab.watching;
  if (!id) return;
  if (!document.hidden && collabDoc(id) && authUser()) {
    const doc = collabDoc(id);
    if (doc.shared.dirty) await collabFlush(id);
    else await collabPull(id);
    collab.ticks += 1;
    if (collab.ticks % 4 === 0 && typeof walletRefresh === 'function') walletRefresh();
  }
  if (collab.watching === id) collabSchedule(document.hidden ? COLLAB_POLL_MS * 3 : COLLAB_POLL_MS);
}

function collabSchedule(ms) {
  clearTimeout(collab.loop);
  if (collab.watching) collab.loop = setTimeout(collabTick, ms);
}

// The itinerary page of a trip opened (workspace.js): look for news now, then every few seconds while it stays open
function collabWatch(id) {
  collab.watching = id;           // a trip that is not shared yet may become so while its page is open
  collabSchedule(collabDoc(id) ? 0 : COLLAB_POLL_MS);
}

function collabUnwatch() {
  collab.watching = '';
  clearTimeout(collab.loop);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) collabSchedule(0);
});

// When the site opens: every shared trip is matched with the server once, so My trips is up to date before it is opened
function collabSyncAll() {
  if (!authUser()) return;
  Object.values(itinAll()).forEach((doc) => {
    if (!doc || !doc.shared) return;
    if (doc.shared.dirty) collabFlush(doc.id);
    else collabPull(doc.id);
  });
}
setTimeout(collabSyncAll, 1200);

/* ---------- starting, joining, leaving ---------- */

// Starts sharing a trip. Returns an error text, or null when it is shared.
async function collabStart(id) {
  const doc = itinGet(id);
  if (!doc) return 'This trip has no itinerary yet. Write one first.';
  const res = await authCall('POST', 'shared', { doc: collabClean(doc) });
  if (!res.ok) return authProblem(res, 'The trip could not be shared.');
  itinStore({ ...doc, shared: { id: res.data.id, role: 'owner', version: res.data.version, dirty: false } });
  collabLearn(id, res.data);
  collab.state.set(id, 'synced');
  return null;
}

// The trip entry My trips needs, made from a shared document (a person who joins has the itinerary, not the plan it came from)
function collabEnsureTrip(doc) {
  if (allTrips().some((t) => t.id === doc.id)) return;
  const nights = doc.stops.reduce((n, s) => n + (s.nights || 0), 0);
  const from = doc.depart || '';
  const trip = {
    id: doc.id,
    origin: '',
    origins: [],
    nationalities: [],
    stops: doc.stops.map((s) => {
      const known = cityNamed(s.name) || {};
      return { name: s.name, country: known.country, wiki: known.wiki, lat: s.lat !== undefined ? s.lat : known.lat, lon: s.lon !== undefined ? s.lon : known.lon };
    }),
    nights,
    dates: from ? { from, to: isoDay(addDays(parseIso(from), nights)) } : null,
    travellers: [],
    people: doc.people || 1,
    flights: 0,
    perPerson: 0,
    total: 0,
    days: [],
    sharedWithYou: true,
  };
  savedStore.list.unshift(trip);
  storeSavedTrips(savedStore.list);
}

// Joins with an invitation. Returns { id } or { error }.
async function collabJoin(invite) {
  const res = await authCall('POST', `shared/invite/${encodeURIComponent(invite)}`);
  if (!res.ok) return { error: authProblem(res, 'You could not join this trip.') };
  const data = res.data;
  const doc = { ...data.doc, shared: { id: data.id, role: data.role, version: data.version, dirty: false } };
  collabEnsureTrip(doc);
  itinStore(doc);
  collabLearn(doc.id, data);
  return { id: doc.id };
}

async function collabLeave(id) {
  const doc = collabDoc(id);
  if (!doc) return null;
  const res = await authCall('POST', `shared/${doc.shared.id}/leave`);
  if (!res.ok && res.status !== 404) return authProblem(res, 'You could not leave the trip.');
  collabEnded(id);
  return null;
}

async function collabStop(id) {
  const doc = collabDoc(id);
  if (!doc) return null;
  const res = await authCall('DELETE', `shared/${doc.shared.id}`);
  if (!res.ok && res.status !== 404) return authProblem(res, 'The sharing could not be stopped.');
  collabEnded(id);
  return null;
}

/* ---------- the little status in the page ---------- */

const COLLAB_STATE_TEXT = { synced: 'Up to date', saving: 'Saving…', offline: 'Offline, will retry', ended: 'Not shared any more' };

function collabStatusText(id) {
  const meta = collab.meta.get(id);
  const people = meta && meta.members ? meta.members.length : 0;
  const state = COLLAB_STATE_TEXT[collab.state.get(id) || 'synced'];
  return `${people ? `${people} ${people === 1 ? 'person' : 'people'} · ` : ''}${state}`;
}

// Keeps every status chip and an open sheet in step
function collabPaint() {
  document.querySelectorAll('[data-collab-status]').forEach((node) => {
    const text = collabStatusText(node.dataset.collabStatus);
    if (node.textContent !== text) node.textContent = text;
    node.dataset.state = collab.state.get(node.dataset.collabStatus) || 'synced';
  });
  if (collab.sheet && collab.sheet.paint) collab.sheet.paint();
}

// The line under "Day by day": what is kept and where, with the people it is shared with
function collabKeptText(doc) {
  if (!doc || !doc.shared) return '';
  const meta = collab.meta.get(doc.id);
  const others = meta ? meta.members.filter((m) => !m.you).map((m) => m.name) : [];
  const who = others.length ? `Shared with ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}.` : 'Shared trip.';
  return `${who} Everyone's changes arrive within seconds.`;
}

/* ---------- the share sheet ---------- */

function collabClose() {
  if (!collab.sheet) return;
  collab.sheet.node.remove();
  document.removeEventListener('keydown', collab.sheet.key);
  collab.sheet = null;
}

function collabInitials(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

const COLLAB_TONES = ['#d8695d', '#dca03f', '#5aa079', '#4a91b5', '#7e6fc4', '#c4689a'];

function collabAvatar(name, i = 0) {
  const a = ipNode('span', 'sh-avatar', collabInitials(name));
  a.style.background = COLLAB_TONES[i % COLLAB_TONES.length];
  a.title = name;
  return a;
}

// The row of faces next to the Share button
function collabFaces(id) {
  const meta = collab.meta.get(id);
  const row = ipNode('span', 'sh-faces');
  (meta && meta.members ? meta.members : []).slice(0, 4).forEach((m, i) => row.appendChild(collabAvatar(m.name, i)));
  return row;
}

function collabOpenSheet() {
  collabClose();
  const id = ipItem.id;
  const overlay = ipNode('div', 'sh-overlay');
  const card = ipNode('div', 'sh-sheet');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Share this trip');
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  const key = (event) => { if (event.key === 'Escape') collabClose(); };
  document.addEventListener('keydown', key);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) collabClose(); });
  collab.sheet = { node: overlay, key, busy: '', error: '', copied: false, paint: () => draw() };

  function draw() {
    const doc = itinGet(id);
    const sheet = collab.sheet;
    if (!sheet) return;
    card.replaceChildren();
    const close = ipNode('button', 'sh-close');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close');
    close.appendChild(ipIcon('close'));
    close.addEventListener('click', collabClose);
    card.appendChild(close);

    if (ipItem.sample) {
      card.append(ipNode('h2', '', 'Share this trip'), ipNode('p', 'sh-lede', 'This is an example trip. Plan one of your own, or write an itinerary for a trip you saved, and you can share it with friends.'));
      return;
    }
    if (!authUser()) {
      card.append(ipNode('h2', '', 'Plan it together'),
        ipNode('p', 'sh-lede', 'Friends you invite can add places, hotels and transport, and attach their boarding passes. You all see the same plan. Sign in so Detour knows who changed what.'));
      const go = ipNode('button', 'ip-primary', 'Log in or register');
      go.type = 'button';
      go.addEventListener('click', () => { collabClose(); openAccountPop(); });
      card.appendChild(go);
      return;
    }
    if (!doc) {
      card.append(ipNode('h2', '', 'Plan it together'), ipNode('p', 'sh-lede', 'Write this trip\'s itinerary first, then you can share it.'));
      return;
    }
    if (!doc.shared) {
      card.append(ipNode('h2', '', 'Plan it together'),
        ipNode('p', 'sh-lede', 'Send friends a link. They sign in, join, and from then on everyone edits the same itinerary: places, hotels, transport and documents. Changes show up within seconds.'));
      const ul = ipNode('ul', 'sh-points');
      ['Anyone with the link can edit, so only send it to people on the trip.', 'You can stop sharing at any time. Everyone keeps their own copy.', `Up to ${12} people.`].forEach((t) => ul.appendChild(ipNode('li', '', t)));
      card.appendChild(ul);
      const go = ipNode('button', 'ip-primary', sheet.busy ? 'Making the link…' : 'Create invite link');
      go.type = 'button';
      go.disabled = !!sheet.busy;
      go.addEventListener('click', async () => {
        sheet.busy = 'start';
        sheet.error = '';
        draw();
        const problem = await collabStart(id);
        sheet.busy = '';
        sheet.error = problem || '';
        if (!problem) document.dispatchEvent(new CustomEvent('detour:itinerary-synced', { detail: { id } }));
        draw();
      });
      card.appendChild(go);
      if (sheet.error) card.appendChild(ipNode('p', 'sh-error', sheet.error));
      return;
    }

    const meta = collab.meta.get(id) || { members: [], activity: [], invite: '', role: doc.shared.role };
    const owner = meta.role === 'owner' || doc.shared.role === 'owner';
    card.append(ipNode('h2', '', 'This trip is shared'), ipNode('p', 'sh-lede', 'Anyone with the link can join and edit. Send it to the people on the trip.'));

    if (meta.invite) {
      const link = collabLink(meta.invite);
      const field = ipNode('div', 'sh-link');
      const input = el('input');
      input.type = 'text';
      input.readOnly = true;
      input.value = link;
      input.setAttribute('aria-label', 'Invitation link');
      input.addEventListener('focus', () => input.select());
      const copy = ipNode('button', 'ip-primary is-small');
      copy.type = 'button';
      copy.append(ipIcon(sheet.copied ? 'check' : 'copy'), document.createTextNode(sheet.copied ? 'Copied' : 'Copy'));
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(link); } catch (error) { input.select(); document.execCommand('copy'); }
        sheet.copied = true;
        draw();
        setTimeout(() => { if (collab.sheet === sheet) { sheet.copied = false; draw(); } }, 1800);
      });
      field.append(input, copy);
      card.appendChild(field);
      const row = ipNode('div', 'sh-sendrow');
      const text = `Join our trip to ${ipItem.title} on Detour:`;
      const wa = ipNode('a', 'ip-ghost is-small', 'WhatsApp');
      wa.href = `https://wa.me/?text=${encodeURIComponent(`${text} ${link}`)}`;
      wa.target = '_blank';
      wa.rel = 'noopener noreferrer';
      row.appendChild(wa);
      if (navigator.share) {
        const more = ipNode('button', 'ip-ghost is-small');
        more.type = 'button';
        more.append(ipIcon('share'), document.createTextNode('Share…'));
        more.addEventListener('click', () => navigator.share({ title: ipItem.title, text, url: link }).catch(() => {}));
        row.appendChild(more);
      }
      const mail = ipNode('a', 'ip-ghost is-small', 'Email');
      mail.href = `mailto:?subject=${encodeURIComponent(`Join our trip: ${ipItem.title}`)}&body=${encodeURIComponent(`${text}\n${link}`)}`;
      row.appendChild(mail);
      card.appendChild(row);
    }

    card.appendChild(ipNode('h3', 'sh-h', `On this trip · ${meta.members.length}`));
    const people = ipNode('ul', 'sh-people');
    meta.members.forEach((m, i) => {
      const li = ipNode('li');
      const name = ipNode('span', 'sh-name');
      name.append(ipNode('b', '', m.you ? `${m.name} (you)` : m.name), ipNode('small', '', m.role === 'owner' ? 'Started the trip' : 'Can edit'));
      li.append(collabAvatar(m.name, i), name);
      if (owner && !m.you) {
        const out = ipNode('button', 'ip-textbtn is-remove', 'Remove');
        out.type = 'button';
        out.addEventListener('click', async () => {
          const res = await authCall('DELETE', `shared/${doc.shared.id}/members/${m.id}`);
          sheet.error = res.ok ? '' : authProblem(res, 'That person could not be removed.');
          if (res.ok) await collabPull(id);
          draw();
        });
        li.appendChild(out);
      }
      people.appendChild(li);
    });
    card.appendChild(people);

    if (meta.activity.length) {
      card.appendChild(ipNode('h3', 'sh-h', 'Latest changes'));
      const list = ipNode('ul', 'sh-activity');
      meta.activity.slice(0, 6).forEach((a) => {
        const li = ipNode('li');
        li.append(ipNode('b', '', a.who), document.createTextNode(` ${a.text}`), ipNode('small', '', collabAgo(a.at)));
        list.appendChild(li);
      });
      card.appendChild(list);
    }

    if (sheet.error) card.appendChild(ipNode('p', 'sh-error', sheet.error));
    const foot = ipNode('div', 'sh-foot');
    if (owner) {
      const fresh = ipNode('button', 'ip-textbtn', 'Make a new link');
      fresh.type = 'button';
      fresh.title = 'The old link stops working';
      fresh.addEventListener('click', async () => {
        const res = await authCall('POST', `shared/${doc.shared.id}/invite`);
        if (res.ok) { collabLearn(id, { invite: res.data.invite }); sheet.error = ''; } else sheet.error = authProblem(res, 'The link could not be changed.');
        draw();
      });
      const stop = ipNode('button', 'ip-textbtn is-remove', 'Stop sharing');
      stop.type = 'button';
      stop.addEventListener('click', async () => {
        if (!sheet.confirm) { sheet.confirm = true; stop.textContent = 'Stop sharing for everyone? Press again'; return; }
        const problem = await collabStop(id);
        if (problem) { sheet.error = problem; sheet.confirm = false; draw(); return; }
        collabClose();
      });
      foot.append(fresh, stop);
    } else {
      const leave = ipNode('button', 'ip-textbtn is-remove', 'Leave this trip');
      leave.type = 'button';
      leave.addEventListener('click', async () => {
        if (!sheet.confirm) { sheet.confirm = true; leave.textContent = 'Leave? You keep your copy. Press again'; return; }
        const problem = await collabLeave(id);
        if (problem) { sheet.error = problem; sheet.confirm = false; draw(); return; }
        collabClose();
      });
      foot.appendChild(leave);
    }
    card.appendChild(foot);
  }

  draw();
  const doc = itinGet(id);
  if (doc && doc.shared && authUser()) collabPull(id);
  const first = card.querySelector('input, button');
  if (first) first.focus();
}

/* ---------- the page for an invitation: #join/<code> ---------- */

let joinWatch = 0;

async function showJoin(invite) {
  const host = $('join-page');
  clearInterval(joinWatch);
  host.replaceChildren(ipNode('p', 'jn-wait', 'Opening the invitation…'));
  let code = '';
  try { code = decodeURIComponent(invite || ''); } catch (error) { code = ''; }
  const preview = await authCall('GET', `shared/invite/${encodeURIComponent(code)}`);
  if (document.body.dataset.screen !== 'join') return;

  const card = ipNode('div', 'jn-card');
  if (!preview.ok) {
    card.append(ipNode('h2', '', preview.status === 0 ? 'Detour could not be reached' : 'This link does not work any more'),
      ipNode('p', '', preview.status === 0 ? 'If it was asleep, wait a minute and open the link again.' : 'It may have been replaced by a new one, or the trip is no longer shared. Ask for a new link.'));
    const back = ipNode('a', 'ip-ghost', 'Go to Detour');
    back.href = '#home';
    card.appendChild(back);
    host.replaceChildren(card);
    return;
  }
  const info = preview.data;
  const when = info.depart ? new Date(`${info.depart}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  card.append(ipNode('small', 'jn-kicker', `${info.owner} invited you`), ipNode('h2', '', info.title || info.stops.join(' · ')));
  card.appendChild(ipNode('p', 'jn-facts', [info.stops.join(' → '), when, `${info.people} ${info.people === 1 ? 'person' : 'people'} so far`].filter(Boolean).join(' · ')));
  card.appendChild(ipNode('p', '', 'Join to see the plan, add your own ideas and keep your boarding passes with everyone else\'s.'));
  const note = ipNode('p', 'sh-error');
  note.hidden = true;

  const act = ipNode('button', 'ip-primary');
  act.type = 'button';
  const paint = () => {
    const signedIn = !!authUser();
    act.textContent = signedIn ? 'Join this trip' : 'Log in or register to join';
  };
  paint();
  act.addEventListener('click', async () => {
    if (!authUser()) { openAccountPop(); return; }
    act.disabled = true;
    act.textContent = 'Joining…';
    const result = await collabJoin(code);
    if (result.error) {
      note.textContent = result.error;
      note.hidden = false;
      act.disabled = false;
      paint();
      return;
    }
    go(`itinerary/${encodeURIComponent(result.id)}`);
  });
  card.append(act, note);
  host.replaceChildren(card);
  // signing in happens in the account pop-up; the button follows
  joinWatch = setInterval(() => {
    if (document.body.dataset.screen !== 'join') { clearInterval(joinWatch); return; }
    if (!act.disabled) paint();
  }, 800);
}
