/* Detour on a phone, as an app: a green header (logo, notifications, account), a floating bar at the bottom (Home, Book, AI,
   Explore, Review), and an AI bar that rises above it when AI is pressed. A question about the screen is answered on that screen;
   a question about planning a trip opens the AI planner's full conversation. The dashboard (Home) starts with the trips coming
   up, a to-do list made from them and their itineraries, and the flights being tracked; it does so on a laptop too.
   Nothing in the phone part shows above 760px (styles.css, "the phone app"). */

const PN_PHONE = window.matchMedia('(max-width: 760px)');
const PN_TODO_DONE = 'detour.todoDone';
const PN_NOTES_SEEN = 'detour.notesSeen';

const PN_ICONS = {
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="pn-fill" d="M4 10.5L12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9.5V7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2.5a2.5 2.5 0 0 0 0 5V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2.5a2.5 2.5 0 0 0 0-5z"/><path d="M15 6v2M15 11v2M15 16v2"/><path d="M6.5 14.2l3.6-1.2-1.3-2.9.9-.4 2 2.5 1.7-.6"/></svg>',
  ai: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="pn-fill" d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path class="pn-fill" d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z"/></svg>',
  explore: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  review: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle class="pn-dot" cx="5" cy="7" r="1.2"/><circle class="pn-dot" cx="5" cy="12" r="1.2"/><circle class="pn-dot" cx="5" cy="17" r="1.2"/><path d="M9 7h11M9 12h11M9 17h11"/></svg>',
  bell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6v3.5L4.5 16h15L18 12.5V9a6 6 0 0 0-6-6zM9.8 18a2.2 2.2 0 0 0 4.4 0z"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
};

function pnRoute() {
  const [key, sub] = location.hash.replace('#', '').split('/');
  return { key: key || 'home', sub: sub || '' };
}

// Which tab of the bottom bar the screen belongs to
function pnTabOf({ key, sub }) {
  if (key === 'home' || (key === 'plan' && sub === 'dashboard')) return 'home';
  if (key === 'book' || (key === 'plan' && ['flights', 'destinations', 'layover', 'meet'].includes(sub))) return 'book';
  if (key === 'plan' && sub === 'ai-planner') return 'ai';
  if (key === 'explore' || (key === 'plan' && ['visa', 'plan-my-trip'].includes(sub))) return 'explore';
  if (key === 'review' || key === 'itinerary' || key === 'join' || (key === 'plan' && sub === 'tracker')) return 'review';
  return '';
}

/* ---------- the trips coming up, the to-do list and the trackers (used by Home and by the notifications) ---------- */

function pnDaysTo(date) {
  const now = typeof today === 'function' ? today() : new Date();
  return Math.round((date.getTime() - now.getTime()) / 86400000);
}

function pnTripName(item) {
  const names = item.trip.stops.map((s) => s.name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
}

function pnUpcoming() {
  if (typeof allTrips !== 'function') return [];
  if (typeof seedExamples === 'function') seedExamples();
  return allTrips().filter((t) => t.from && t.to && pnDaysTo(t.to) >= 0);
}

function pnWhen(item) {
  const d = pnDaysTo(item.from);
  if (d <= 0) return 'Now';
  if (d === 1) return 'Tomorrow';
  if (d < 45) return `In ${d} days`;
  const months = Math.round(d / 30);
  return `In ${months} month${months === 1 ? '' : 's'}`;
}

function pnBookTrip(item) {
  if (typeof openBookFlights !== 'function') { go('plan/flights'); return; }
  openBookFlights({ travellers: item.trip.travellers || [], stops: item.trip.stops, range: item.trip.dates || null });
}

// What is left to do: flights for the trips coming up, tickets in their itineraries, dates for ideas
function pnTodos() {
  const list = [];
  const upcoming = pnUpcoming();
  upcoming.forEach((item) => {
    if (item.stage !== 'booked') {
      list.push({ key: `flights:${item.id}`, title: `Book flights to ${item.short}`, sub: `${pnTripName(item)} · ${pnWhen(item).toLowerCase()}`, action: 'Book', run: () => pnBookTrip(item), soon: pnDaysTo(item.from) });
    }
    const doc = typeof itinGet === 'function' ? itinGet(item.id) : null;
    if (!doc || !Array.isArray(doc.days) || typeof ITIN_TICKET_KINDS === 'undefined') return;
    let n = 0;
    doc.days.forEach((day, d) => (day.items || []).forEach((it) => {
      if (n >= 2 || !ITIN_TICKET_KINDS.includes(it.kind) || !it.name) return;
      n += 1;
      const town = day.stop || item.short;
      list.push({ key: `tickets:${item.id}:${it.id || it.name}`, title: `Tickets: ${it.name}`, sub: `${town} · day ${d + 1}`, link: typeof itinTicketsLink === 'function' ? itinTicketsLink(it, town) : '', run: () => go(`itinerary/${encodeURIComponent(item.id)}`), soon: pnDaysTo(item.from) + d });
    }));
  });
  if (typeof allTrips === 'function') {
    allTrips().filter((t) => !t.from && !t.sample).slice(0, 1).forEach((item) => {
      list.push({ key: `dates:${item.id}`, title: `Pick dates for ${item.short}`, sub: 'An idea with no dates yet', run: () => go('review/trips'), soon: 9999 });
    });
  }
  const done = readStore(PN_TODO_DONE, {});
  list.forEach((t) => { t.done = !!done[t.key]; });
  return list.sort((a, b) => (a.done - b.done) || (a.soon - b.soon));
}

function pnWatches() {
  return typeof trk !== 'undefined' && trk.loaded ? trk.watches : [];
}

function pnWatchRoute(w) {
  const froms = [...new Set(w.spec.passengers.map((p) => p.from))];
  return `${froms.join(' + ')} → ${w.spec.destination}`;
}

/* ---------- Home: three blocks above the dashboard's cards ---------- */

function pnSectionHead(title, linkText, href) {
  const head = el('div');
  head.className = 'pn-sec-head';
  head.appendChild(el('h3', title));
  if (linkText) {
    const link = el('a', linkText);
    link.href = href;
    link.className = 'pn-more';
    head.appendChild(link);
  }
  return head;
}

function pnTripsBlock() {
  const box = el('section');
  box.className = 'pn-block pn-trips';
  box.appendChild(pnSectionHead('Upcoming trips', 'Calendar', '#review/trips'));
  const trips = pnUpcoming().slice(0, 4);
  const row = el('div');
  row.className = 'pn-trip-row';
  if (!trips.length) {
    const empty = el('a');
    empty.className = 'pn-card pn-empty';
    empty.href = '#explore';
    empty.append(el('strong', 'No trips coming up'), el('span', 'Find one in Explore'));
    row.appendChild(empty);
  }
  trips.forEach((item) => {
    const card = el('button');
    card.type = 'button';
    card.className = `pn-card pn-trip is-${item.stage}`;
    const when = el('span', pnWhen(item));
    when.className = 'pn-when';
    const stage = el('span', item.stage === 'booked' ? 'Booked' : item.stage === 'planned' ? 'Planned' : 'Idea');
    stage.className = 'pn-stage';
    const top = el('span');
    top.className = 'pn-trip-top';
    top.append(when, stage);
    const name = el('strong', pnTripName(item));
    const dates = el('small', shortRange(item.from, item.to));
    card.append(top, name, dates);
    card.addEventListener('click', () => { if (typeof openTripDrawer === 'function') openTripDrawer(item); else go('review/trips'); });
    row.appendChild(card);
  });
  box.appendChild(row);
  return box;
}

function pnTodoBlock() {
  const box = el('section');
  box.className = 'pn-block pn-todo';
  const todos = pnTodos();
  const left = todos.filter((t) => !t.done).length;
  const head = pnSectionHead('To do');
  if (todos.length) {
    const count = el('span', left ? `${left} left` : 'All done');
    count.className = 'pn-count';
    head.appendChild(count);
  }
  box.appendChild(head);
  const card = el('div');
  card.className = 'pn-card pn-list';
  if (!todos.length) {
    card.appendChild(el('p', 'Nothing to do. Trips you save or plan add their bookings here.'));
    card.querySelector('p').className = 'pn-quiet';
  }
  todos.slice(0, 5).forEach((t) => {
    const row = el('div');
    row.className = `pn-todo-row${t.done ? ' is-done' : ''}`;
    const tick = el('button');
    tick.type = 'button';
    tick.className = 'pn-tick';
    tick.setAttribute('aria-pressed', String(t.done));
    tick.setAttribute('aria-label', t.done ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`);
    tick.innerHTML = PN_ICONS.check;
    tick.addEventListener('click', () => {
      const done = readStore(PN_TODO_DONE, {});
      if (t.done) delete done[t.key]; else done[t.key] = Date.now();
      writeStore(PN_TODO_DONE, done);
      box.replaceWith(pnTodoBlock());
      pnBadge();
    });
    const words = el('button');
    words.type = 'button';
    words.className = 'pn-todo-words';
    words.append(el('strong', t.title), el('small', t.sub));
    words.addEventListener('click', t.run);
    row.append(tick, words);
    if (t.action && !t.done) {
      const act = el('button', t.action);
      act.type = 'button';
      act.className = 'pn-act';
      act.addEventListener('click', t.run);
      row.appendChild(act);
    } else if (t.link && !t.done) {
      const act = el('a', 'Find');
      act.href = t.link;
      act.target = '_blank';
      act.rel = 'noopener';
      act.className = 'pn-act is-ghost';
      row.appendChild(act);
    }
    card.appendChild(row);
  });
  if (todos.length > 5) {
    const more = el('p', `${todos.length - 5} more in your trips`);
    more.className = 'pn-quiet';
    card.appendChild(more);
  }
  box.appendChild(card);
  return box;
}

function pnTrackBlock() {
  const box = el('section');
  box.className = 'pn-block pn-track';
  box.appendChild(pnSectionHead('Flight trackers', 'See all', '#plan/tracker'));
  const watches = pnWatches();
  const card = el('div');
  card.className = 'pn-card pn-list';
  if (typeof authUser === 'function' && !authUser()) {
    card.appendChild(el('p', 'Log in to track flight prices and get told when to book.'));
    card.firstChild.className = 'pn-quiet';
    const b = el('button', 'Log in');
    b.type = 'button';
    b.className = 'pn-act';
    b.addEventListener('click', () => { if (typeof openAccountPop === 'function') openAccountPop(); });
    card.appendChild(b);
  } else if (!watches.length) {
    const a = el('a');
    a.href = '#plan/tracker';
    a.className = 'pn-track-empty';
    a.append(el('strong', typeof trk !== 'undefined' && trk.loaded ? 'Track a flight' : 'Loading…'), el('small', 'We watch the price and say when to book'));
    card.appendChild(a);
  }
  // the ones that need a look first: book now, then the biggest drops
  const rank = (w) => (w.advice && w.advice.verdict === 'buy' ? -1e6 : 0) + (w.change_day_eur || 0);
  [...watches].sort((a, b) => rank(a) - rank(b)).slice(0, 3).forEach((w) => {
    const row = el('a');
    row.href = '#plan/tracker';
    row.className = 'pn-watch';
    const words = el('span');
    words.className = 'pn-watch-words';
    const sub = w.advice && w.advice.verdict === 'buy' ? 'Good time to buy' : typeof trkDraftDates === 'function' ? trkDraftDates(w.spec.dates) : '';
    words.append(el('strong', pnWatchRoute(w)), el('small', sub));
    const price = el('span');
    price.className = 'pn-watch-price';
    if (w.now) {
      price.appendChild(el('strong', money(w.now.total_eur)));
      const c = w.change_day_eur;
      if (c) {
        const chip = el('span', `${c < 0 ? '▼' : '▲'} ${money(Math.abs(c))}`);
        chip.className = `pn-chip ${c < 0 ? 'is-down' : 'is-up'}`;
        price.appendChild(chip);
      }
    } else {
      price.appendChild(el('small', 'No fare yet'));
    }
    row.append(words, price);
    card.appendChild(row);
  });
  box.appendChild(card);
  return box;
}

function pnDrawHome() {
  const panel = document.querySelector('[data-tool-panel="dashboard"]');
  const grid = document.getElementById('dash-grid');
  if (!panel || !grid) return;
  let top = document.getElementById('pn-home');
  if (!top) {
    // the trips, the to-do list and the trackers come first; the dashboard's own cards (with their pencil and "where you are")
    // follow as ideas
    top = el('div');
    top.id = 'pn-home';
    top.className = 'pn-home';
    const ideas = el('h3', 'Ideas for you');
    ideas.className = 'pn-ideas-title';
    panel.insertBefore(top, grid);
    panel.insertBefore(ideas, grid);
  }
  // on a laptop the Dashboard title stays on top; on a phone (no title) the trips come first, the pencil and place after
  const head = panel.querySelector(':scope > .plan-head');
  const ideasTitle = panel.querySelector(':scope > .pn-ideas-title');
  if (head && ideasTitle) {
    if (PN_PHONE.matches) { panel.insertBefore(top, panel.firstChild); panel.insertBefore(ideasTitle, head); }
    else { panel.insertBefore(head, panel.firstChild); panel.insertBefore(top, grid); panel.insertBefore(ideasTitle, grid); }
  }
  top.replaceChildren(pnTripsBlock(), pnTodoBlock(), pnTrackBlock());
}

if (typeof renderDashboard === 'function') {
  const pnBaseRender = renderDashboard;
  // eslint-disable-next-line no-global-assign
  renderDashboard = function renderDashboardWithPlans(...args) {
    const out = pnBaseRender.apply(this, args);
    pnDrawHome();
    if (typeof trk !== 'undefined' && !trk.loaded && typeof authUser === 'function' && authUser() && typeof trkLoad === 'function') {
      trkLoad().then(() => { pnDrawHome(); pnBadge(); });
    }
    return out;
  };
}
if (typeof trkDrawBoard === 'function') {
  const pnBaseBoard = trkDrawBoard;
  // eslint-disable-next-line no-global-assign
  trkDrawBoard = function trkDrawBoardAndHome(...args) {
    const out = pnBaseBoard.apply(this, args);
    const dash = document.querySelector('[data-tool-panel="dashboard"]');
    if (dash && !dash.hidden) pnDrawHome();
    pnBadge();
    return out;
  };
}

/* ---------- notifications (the bell) ---------- */

function pnNotes() {
  const notes = [];
  pnWatches().forEach((w) => {
    if (w.advice && w.advice.verdict === 'buy') {
      notes.push({ key: `buy:${w.id}:${w.notified_at || w.advice.at || ''}`, kind: 'good', icon: '✓', title: `Book now: ${w.spec.destination}`, text: w.advice.headline || pnWatchRoute(w), meta: 'Flight tracker', href: '#plan/tracker' });
    } else if (w.change_day_eur && w.change_day_eur < 0 && w.now) {
      notes.push({ key: `drop:${w.id}:${w.checked_at || ''}`, kind: 'good', icon: '▼', title: `${w.spec.destination} dropped ${money(Math.abs(w.change_day_eur))}`, text: `${pnWatchRoute(w)} is now ${money(w.now.total_eur)}.`, meta: 'Flight tracker', href: '#plan/tracker' });
    }
  });
  pnUpcoming().forEach((item) => {
    const d = pnDaysTo(item.from);
    if (item.stage !== 'booked' && d >= 0 && d <= 45 && !item.sample) {
      notes.push({ key: `soon:${item.id}`, kind: 'warn', icon: '!', title: `${pnTripName(item)} is ${d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`}`, text: 'No flights booked yet.', meta: 'To do', run: () => pnBookTrip(item) });
    }
  });
  return notes;
}

function pnBadge() {
  const badge = document.querySelector('.pn-badge');
  if (!badge) return;
  const seen = readStore(PN_NOTES_SEEN, {});
  const fresh = pnNotes().filter((n) => !seen[n.key]).length;
  badge.textContent = fresh > 9 ? '9+' : String(fresh);
  badge.hidden = !fresh;
}

let pnNotesBox = null;
function pnCloseNotes() {
  if (!pnNotesBox) return;
  pnNotesBox.remove();
  pnNotesBox = null;
  document.querySelector('.pn-bell')?.setAttribute('aria-expanded', 'false');
}

function pnOpenNotes() {
  pnCloseNotes();
  const notes = pnNotes();
  const seen = readStore(PN_NOTES_SEEN, {});
  const box = el('div');
  box.className = 'pn-notes';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Notifications');
  const sheet = el('div');
  sheet.className = 'pn-notes-sheet';
  const head = el('div');
  head.className = 'pn-notes-head';
  head.appendChild(el('h2', 'Notifications'));
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'pn-notes-x';
  close.setAttribute('aria-label', 'Close notifications');
  close.addEventListener('click', pnCloseNotes);
  head.appendChild(close);
  sheet.appendChild(head);
  if (!notes.length) {
    const p = el('p', 'Nothing new. Price drops on the flights you track and reminders for your trips show here.');
    p.className = 'pn-quiet';
    sheet.appendChild(p);
  }
  notes.forEach((n) => {
    const row = el('button');
    row.type = 'button';
    row.className = `pn-note is-${n.kind}${seen[n.key] ? '' : ' is-new'}`;
    const icon = el('span', n.icon);
    icon.className = 'pn-note-icon';
    const words = el('span');
    words.className = 'pn-note-words';
    words.append(el('strong', n.title), el('span', n.text), el('small', n.meta));
    row.append(icon, words);
    row.addEventListener('click', () => { pnCloseNotes(); if (n.run) n.run(); else location.hash = n.href; });
    sheet.appendChild(row);
  });
  box.appendChild(sheet);
  box.addEventListener('click', (e) => { if (e.target === box) pnCloseNotes(); });
  document.body.appendChild(box);
  pnNotesBox = box;
  document.querySelector('.pn-bell')?.setAttribute('aria-expanded', 'true');
  notes.forEach((n) => { seen[n.key] = Date.now(); });
  writeStore(PN_NOTES_SEEN, seen);
  pnBadge();
}

/* ---------- the header and the bottom bar ---------- */

(function pnShell() {
  const bar = document.querySelector('.topbar');
  const account = bar && bar.querySelector('.account');
  if (!bar || !account) return;
  document.documentElement.classList.add('pn-app');

  const brand = el('a');
  brand.className = 'pn-brand';
  brand.href = '#plan/dashboard';
  brand.setAttribute('aria-label', 'Detour home');
  const mark = el('span', 'D');
  mark.className = 'pn-mark';
  brand.append(mark, el('span', 'Detour'));
  bar.insertBefore(brand, bar.firstChild);

  const bell = el('button');
  bell.type = 'button';
  bell.className = 'pn-bell';
  bell.setAttribute('aria-label', 'Notifications');
  bell.setAttribute('aria-haspopup', 'dialog');
  bell.setAttribute('aria-expanded', 'false');
  bell.innerHTML = PN_ICONS.bell;
  const badge = el('span');
  badge.className = 'pn-badge';
  badge.hidden = true;
  bell.appendChild(badge);
  bell.addEventListener('click', () => (pnNotesBox ? pnCloseNotes() : pnOpenNotes()));
  bar.insertBefore(bell, account);

  const tabs = el('nav');
  tabs.className = 'pn-tabs';
  tabs.setAttribute('aria-label', 'Main');
  const defs = [['home', 'Home', '#plan/dashboard'], ['book', 'Book', '#plan/flights'], ['ai', 'AI', null], ['explore', 'Explore', '#explore'], ['review', 'Review', '#review/trips']];
  defs.forEach(([key, label, href]) => {
    const item = el(href ? 'a' : 'button');
    if (href) item.href = href; else item.type = 'button';
    item.className = `pn-tab is-${key}`;
    item.dataset.pnTab = key;
    item.innerHTML = PN_ICONS[key];
    item.appendChild(el('span', label));
    tabs.appendChild(item);
  });
  document.body.appendChild(tabs);
  const aiTab = tabs.querySelector('[data-pn-tab="ai"]');
  aiTab.setAttribute('aria-expanded', 'false');

  /* The AI bar: hidden until AI is pressed, then it rises above the bottom bar. The AI planner's screen is a conversation, so its
     bar always shows there. */
  const root = document.documentElement;
  const visibleBar = () => [...document.querySelectorAll('.content > .helper-float:not([hidden]) textarea, [data-tool-panel]:not([hidden]) > .ai-dock textarea, [data-tool-panel]:not([hidden]) .ai-dock textarea, [data-tool-panel]:not([hidden]) .ai-dock input')]
    .find((box) => box.closest('[data-view]') ? !box.closest('[data-view]').hidden : true);
  const setAi = (open) => {
    root.classList.toggle('ai-open', open);
    aiTab.setAttribute('aria-expanded', String(open));
    mark_current();
    if (open) {
      const box = visibleBar();
      if (box) setTimeout(() => box.focus({ preventScroll: true }), 60);
    }
  };
  aiTab.addEventListener('click', () => {
    if (pnRoute().sub === 'plan-my-trip') {           // Trip Match's own box is always there: go to it
      const box = document.getElementById('plan-text');
      if (box) box.focus();
      return;
    }
    setAi(!root.classList.contains('ai-open'));
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setAi(false); pnCloseNotes(); } });
  // a tap on the page outside the bar puts it away, unless an answer is showing
  document.addEventListener('pointerdown', (e) => {
    if (!root.classList.contains('ai-open') || !PN_PHONE.matches) return;
    if (e.target.closest('.helper-float, .ai-dock, .pn-tabs, .pop, .ai-reply')) return;
    const answering = [...document.querySelectorAll('.ai-reply')].some((r) => !r.hidden && r.offsetParent);
    if (!answering) setAi(false);
  });

  let lastScreen = '#plan/dashboard';
  function mark_current() {
    const route = pnRoute();
    const here = root.classList.contains('ai-open') ? 'ai' : pnTabOf(route);
    tabs.querySelectorAll('.pn-tab').forEach((t) => {
      if (t.dataset.pnTab === here) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
    root.classList.toggle('pn-chat', route.key === 'plan' && route.sub === 'ai-planner');
  }

  function onRoute() {
    const route = pnRoute();
    // on a phone the first page is Home, the dashboard
    if (PN_PHONE.matches && (route.key === 'home' || !location.hash)) { location.replace('#plan/dashboard'); return; }
    if (!(route.key === 'plan' && route.sub === 'ai-planner')) lastScreen = location.hash || '#plan/dashboard';
    setAi(false);
    pnCloseNotes();
    mark_current();
    pnReviewTabs();
    pnBadge();
  }
  window.addEventListener('hashchange', onRoute);
  PN_PHONE.addEventListener('change', () => { onRoute(); pnDrawHome(); });
  onRoute();

  // The full conversation folds back to the screen it was opened from
  const fold = el('button');
  fold.type = 'button';
  fold.className = 'pn-fold';
  fold.setAttribute('aria-label', 'Close the conversation');
  fold.innerHTML = PN_ICONS.back;
  fold.addEventListener('click', () => { location.hash = lastScreen; });
  const planner = document.getElementById('planner-root');
  if (planner) planner.parentNode.insertBefore(fold, planner);

  /* A question about planning a trip, asked on a screen that is not the AI planner, opens the planner's full conversation with
     it. Questions about the screen (this card, these flights, this map) stay where they are. */
  const GENERAL = /\b(plan|planning|itinerary|holiday|holidays|vacation|getaway|honeymoon|backpack\w*|trip|trips|where should (i|we) go|where can (i|we) go|ideas? for)\b/i;
  const screenKeeps = (screen, text) => (screen === 'dashboard' && /\bcards?\b/i.test(text))
    || (screen === 'tracker' && /\b(track|watch|alert|price|target)\b/i.test(text))
    || (screen === 'visa' && !/\b(plan|itinerary)\b/i.test(text))
    || screen === 'itineraries' || screen === 'plan-my-trip' || screen === 'ai-planner';
  document.addEventListener('submit', (event) => {
    if (!PN_PHONE.matches) return;
    const form = event.target;
    if (!form.closest || !form.closest('.helper-float, .ai-dock')) return;
    const box = form.querySelector('textarea, input[type="text"], input:not([type])');
    const text = box ? box.value.trim() : '';
    const screen = typeof helperScreen === 'function' ? helperScreen() : '';
    if (!text || !GENERAL.test(text) || screenKeeps(screen, text)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    box.value = '';
    setAi(false);
    location.hash = '#plan/ai-planner';
    let tries = 0;
    const send = () => {
      tries += 1;
      if (typeof plannerTake === 'function' && typeof plannerState !== 'undefined' && plannerState.ui && plannerTake(text)) return;
      if (tries < 40) setTimeout(send, 60);
    };
    setTimeout(send, 60);
  }, true);

  setTimeout(pnBadge, 1500);
  window.addEventListener('focus', pnBadge);
})();

/* ---------- Review: Trips, Itineraries and Trackers as tabs at the top (the tracker lives in Plan a trip's panels) ---------- */

function pnReviewTabs() {
  const route = pnRoute();
  const places = [
    document.querySelector('[data-view="review"] .panel'),
    document.querySelector('[data-tool-panel="tracker"]'),
  ];
  places.forEach((place) => {
    if (!place) return;
    let seg = place.querySelector(':scope > .pn-seg-wrap');
    if (!seg) {
      seg = el('div');
      seg.className = 'pn-seg-wrap';
      const title = el('h2', 'Review');
      title.className = 'pn-page-title';
      const row = el('div');
      row.className = 'pn-seg';
      row.setAttribute('role', 'tablist');
      [['trips', 'Trips', '#review/trips'], ['itineraries', 'Itineraries', '#review/itineraries'], ['tracker', 'Trackers', '#plan/tracker']].forEach(([k, label, href]) => {
        const a = el('a', label);
        a.href = href;
        a.dataset.seg = k;
        a.setAttribute('role', 'tab');
        row.appendChild(a);
      });
      seg.append(title, row);
      place.insertBefore(seg, place.firstChild);
    }
    const on = route.key === 'plan' ? 'tracker' : route.sub || 'trips';
    seg.querySelectorAll('[data-seg]').forEach((a) => a.setAttribute('aria-selected', String(a.dataset.seg === on)));
  });
}
