/* Detour on a phone, as an app: a green header (logo, notifications, account), a floating bar at the bottom (Home, Book, AI,
   Explore, Review), and an AI bar that rises above it when AI is pressed. A question about the screen is answered on that screen;
   a question about planning a trip opens the AI planner's full conversation. The dashboard (Home) starts with the trips coming
   up, a to-do list made from them and their itineraries, and the flights being tracked; it does so on a laptop too.
   Nothing in the phone part shows above 760px (styles.css, "the phone app"). */

const PN_PHONE = window.matchMedia('(max-width: 760px)');
const PN_TODO_DONE = 'detour.todoDone';
const PN_NOTES_SEEN = 'detour.notesSeen';
const PN_PAGE_TABS = {
  review: { title: 'My trips', place: '[data-view="review"] .panel', tabs: [['trips', 'Trips'], ['itineraries', 'Itineraries']] },
  account: { title: 'Account', place: '[data-view="account"] .panel', tabs: [['profile', 'Profile'], ['travellers', 'Travellers'], ['loyalty', 'Discounts'], ['visited', 'Places']] },
};

const PN_ICONS = {
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="pn-fill" d="M4 10.5L12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9.5V7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v2.5a2.5 2.5 0 0 0 0 5V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2.5a2.5 2.5 0 0 0 0-5z"/><path d="M15 6v2M15 11v2M15 16v2"/><path d="M6.5 14.2l3.6-1.2-1.3-2.9.9-.4 2 2.5 1.7-.6"/></svg>',
  ai: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="pn-fill" d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path class="pn-fill" d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z"/></svg>',
  track: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 17.5l5-5.5 4 3.5 7.5-8.5"/><path d="M15.5 7h4.5v4.5"/></svg>',
  explore: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="3.4" ry="8"/><path d="M4 12h16"/></svg>',
  review: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle class="pn-dot" cx="8.5" cy="14.5" r="1.1"/><circle class="pn-dot" cx="12" cy="14.5" r="1.1"/><circle class="pn-dot" cx="15.5" cy="14.5" r="1.1"/></svg>',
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
  if (key === 'home' || (key === 'plan' && sub === 'dashboard')) return 'home';     // reached with the logo: no tab
  if (key === 'book' || (key === 'plan' && ['flights', 'destinations', 'layover', 'meet'].includes(sub))) return 'book';
  if (key === 'plan' && sub === 'ai-planner') return 'ai';
  if (key === 'explore' || (key === 'plan' && ['visa', 'plan-my-trip'].includes(sub))) return 'explore';
  if (key === 'plan' && sub === 'tracker') return 'track';
  if (key === 'review' || key === 'itinerary' || key === 'join') return 'review';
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

/* ---------- Home: the dashboard starts with a guide card, then the trips coming up, the to-do list and the tracked flights,
   drawn as dashboard cards (dashDraw puts pnFixedCards() before the person's own cards; they cannot be removed or moved) ---------- */

function pnRows(rows) {
  const list = el('ol');
  list.className = 'dash-rows pn-rows';
  rows.forEach((r) => list.appendChild(r));
  return list;
}

function pnRow(title, sub, right, onClick) {
  const row = el('li');
  const name = el('div');
  name.className = 'dash-row-name';
  name.append(el('strong', title), el('small', sub));
  row.appendChild(name);
  if (right) row.appendChild(right);
  if (onClick) {
    row.classList.add('is-link');
    row.addEventListener('click', (e) => { if (!e.target.closest('button, a')) onClick(); });
  }
  return row;
}

function pnGuideCard() {
  const card = dashCard('dash-plain pn-guide-card');
  // a laptop has the website, a phone the app
  const what = window.innerWidth > 760 ? 'website' : 'app';
  card.append(dashTag('New here?'), el('h3', `Learn what the ${what} can do`), dashSub('A quick look at planning, booking, the map, price tracking and itineraries.'));
  const go = dashButton('Show me', (e) => { e.stopPropagation(); pnOpenGuide(); });
  card.appendChild(go);
  // the cross takes the card away for good
  const x = el('button', '×');
  x.type = 'button';
  x.className = 'pn-guide-close';
  x.setAttribute('aria-label', 'Remove this card');
  x.addEventListener('click', (e) => { e.stopPropagation(); writeStore('detour.guideRemoved', true); pnRedrawDash(); });
  card.appendChild(x);
  card.addEventListener('click', () => pnOpenGuide());
  return card;
}

function pnTripsCard() {
  const card = dashCard('dash-plain pn-trips-card');
  const trips = pnUpcoming();
  card.appendChild(dashTag(trips.length ? `Upcoming trips · ${trips.length}` : 'Upcoming trips'));
  if (!trips.length) {
    card.append(el('h3', 'Nothing planned yet'), dashSub('Trips you save or book show here, with their dates.'), dashButton('Explore', () => go('explore')));
    return card;
  }
  const next = trips[0];
  const h = el('h3', pnTripName(next));
  card.append(h, dashSub(`${pnWhen(next)} · ${shortRange(next.from, next.to)}${next.stage === 'booked' ? ' · booked' : ''}`));
  h.classList.add('is-link');
  h.addEventListener('click', () => { if (typeof openTripDrawer === 'function') openTripDrawer(next); });
  const rest = trips.slice(1, 4).map((item) => {
    const tag = el('span', item.stage === 'booked' ? 'Booked' : item.stage === 'planned' ? 'Planned' : 'Idea');
    tag.className = `pn-stage is-${item.stage}`;
    return pnRow(pnTripName(item), `${pnWhen(item)} · ${shortRange(item.from, item.to)}`, tag, () => { if (typeof openTripDrawer === 'function') openTripDrawer(item); });
  });
  if (rest.length) card.appendChild(pnRows(rest));
  card.appendChild(dashButton('Open the calendar', () => go('review/trips')));
  return card;
}

function pnTodoCard() {
  const card = dashCard('dash-plain pn-todo-card');
  const todos = pnTodos();
  const left = todos.filter((t) => !t.done).length;
  card.appendChild(dashTag('To do'));
  if (!todos.length) {
    card.append(el('h3', 'Nothing to do'), dashSub('Flights to book and tickets from your itineraries show here.'));
    return card;
  }
  card.appendChild(el('h3', left ? `${left} thing${left === 1 ? '' : 's'} left to book` : 'All done'));
  const rows = todos.slice(0, 5).map((t) => {
    const row = el('li');
    row.className = `pn-todo-row${t.done ? ' is-done' : ''}`;
    const tick = el('button');
    tick.type = 'button';
    tick.className = 'pn-tick';
    tick.setAttribute('aria-pressed', String(t.done));
    tick.setAttribute('aria-label', t.done ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`);
    tick.innerHTML = PN_ICONS.check;
    tick.addEventListener('click', (e) => {
      e.stopPropagation();
      const done = readStore(PN_TODO_DONE, {});
      if (t.done) delete done[t.key]; else done[t.key] = Date.now();
      writeStore(PN_TODO_DONE, done);
      card.replaceWith(pnTodoCard());
      pnBadge();
    });
    const name = el('div');
    name.className = 'dash-row-name';
    name.append(el('strong', t.title), el('small', t.sub));
    name.addEventListener('click', t.run);
    row.append(tick, name);
    if (t.action && !t.done) {
      const act = el('button', t.action);
      act.type = 'button';
      act.className = 'pn-act';
      act.addEventListener('click', (e) => { e.stopPropagation(); t.run(); });
      row.appendChild(act);
    } else if (t.link && !t.done) {
      const act = el('a', 'Find');
      act.href = t.link;
      act.target = '_blank';
      act.rel = 'noopener';
      act.className = 'pn-act is-ghost';
      row.appendChild(act);
    }
    return row;
  });
  card.appendChild(pnRows(rows));
  if (todos.length > 5) card.appendChild(dashSub(`${todos.length - 5} more in your trips`));
  return card;
}

function pnTrackCard() {
  const card = dashCard('dash-plain pn-track-card');
  card.appendChild(dashTag('Flight trackers'));
  if (typeof authUser === 'function' && !authUser()) {
    card.append(el('h3', 'Watch a flight’s price'), dashSub('Log in and we check the flights you track a few times a day, and say when to book.'), dashButton('Log in', () => { if (typeof openAccountPop === 'function') openAccountPop(); }));
    return card;
  }
  const watches = pnWatches();
  if (!watches.length) {
    card.append(el('h3', typeof trk !== 'undefined' && trk.loaded ? 'Nothing tracked yet' : 'Loading…'), dashSub('Track a flight and we say when to book.'), dashButton('Track a flight', () => go('plan/tracker')));
    return card;
  }
  const rank = (w) => (w.advice && w.advice.verdict === 'buy' ? -1e6 : 0) + (w.change_day_eur || 0);
  const sorted = [...watches].sort((a, b) => rank(a) - rank(b));
  const top = sorted[0];
  card.appendChild(el('h3', top.advice && top.advice.verdict === 'buy' ? `Book now: ${top.spec.destination}` : top.spec.destination));
  const rows = sorted.slice(0, 3).map((w) => {
    const right = el('span');
    right.className = 'pn-watch-price';
    if (w.now) {
      right.appendChild(el('strong', money(w.now.total_eur)));
      const c = w.change_day_eur;
      if (c) {
        const chip = el('span', `${c < 0 ? '▼' : '▲'} ${money(Math.abs(c))}`);
        chip.className = `pn-chip ${c < 0 ? 'is-down' : 'is-up'}`;
        right.appendChild(chip);
      }
    } else right.appendChild(el('small', 'No fare yet'));
    const sub = w.advice && w.advice.verdict === 'buy' ? 'Good time to buy' : typeof trkDraftDates === 'function' ? trkDraftDates(w.spec.dates) : '';
    return pnRow(pnWatchRoute(w), sub, right, () => go('plan/tracker'));
  });
  card.appendChild(pnRows(rows));
  return card;
}

function pnFixedCards() {
  const cards = [];
  const make = (fn) => { try { cards.push(fn()); } catch (error) { /* one card failing leaves the others */ } };
  if (!readStore('detour.guideRemoved', false)) make(pnGuideCard);      // always first, until its cross removes it
  make(pnTripsCard);
  make(pnTodoCard);
  make(pnTrackCard);
  return cards;
}

function pnRedrawDash() {
  const dash = document.querySelector('[data-tool-panel="dashboard"]');
  if (dash && !dash.hidden && typeof dashDraw === 'function' && typeof dashState !== 'undefined' && dashState.origin) dashDraw();
}

if (typeof renderDashboard === 'function') {
  const pnBaseRender = renderDashboard;
  // eslint-disable-next-line no-global-assign
  renderDashboard = function renderDashboardWithPlans(...args) {
    const out = pnBaseRender.apply(this, args);
    if (typeof trk !== 'undefined' && !trk.loaded && typeof authUser === 'function' && authUser() && typeof trkLoad === 'function') {
      trkLoad().then(() => { pnRedrawDash(); pnBadge(); });
    }
    return out;
  };
}
if (typeof trkDrawBoard === 'function') {
  const pnBaseBoard = trkDrawBoard;
  // eslint-disable-next-line no-global-assign
  trkDrawBoard = function trkDrawBoardAndHome(...args) {
    const out = pnBaseBoard.apply(this, args);
    pnBadge();
    return out;
  };
}

/* On a phone the dashboard has no pencil: a long press on a card starts edit mode, and Done ends it */
(function pnLongPress() {
  const grid = document.getElementById('dash-grid');
  if (!grid) return;
  let timer = null;
  let start = null;
  grid.addEventListener('pointerdown', (e) => {
    if (!PN_PHONE.matches || (typeof dashState !== 'undefined' && dashState.editing)) return;
    const card = e.target.closest('.dash-card');
    if (!card) return;
    start = { x: e.clientX, y: e.clientY };
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (navigator.vibrate) navigator.vibrate(12);
      grid.dataset.longPressed = '1';
      if (typeof dashSetEditing === 'function') dashSetEditing(true);
    }, 550);
  });
  const cancel = () => { clearTimeout(timer); timer = null; };
  grid.addEventListener('pointermove', (e) => { if (timer && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) cancel(); });
  grid.addEventListener('pointerup', cancel);
  grid.addEventListener('pointercancel', cancel);
  grid.addEventListener('contextmenu', (e) => { if (PN_PHONE.matches) e.preventDefault(); });
  // the click that ends a long press does not open the card under the finger
  grid.addEventListener('click', (e) => { if (grid.dataset.longPressed) { delete grid.dataset.longPressed; e.stopPropagation(); e.preventDefault(); } }, true);
  const tools = document.querySelector('.plan-dashboard .dash-tools');
  if (tools) {
    const done = el('button', 'Done');
    done.type = 'button';
    done.className = 'pn-dash-done';
    done.addEventListener('click', () => { if (typeof dashSetEditing === 'function') dashSetEditing(false); });
    tools.appendChild(done);
  }
})();

/* ---------- the tour: what the app can do ----------
   The screen goes dark (see-through), one part of the app at a time is lit, and a curved arrow runs from a few words to it. */

const PN_GUIDE = [
  { sel: '.pn-tab.is-ai', title: 'Ask the AI anything', text: 'Tap AI for a quick question about the screen you are on. Tap again to hide it.' },
  { sel: '.pn-tab.is-ai', title: 'Hold AI to plan with it', text: 'Press and hold AI for the full chat: say "plan 5 days in Portugal in March" and it plans the whole trip and flights with you.' },
  { sel: '.pn-tab.is-book', title: 'Book flights together', text: 'Everyone flies from their own city. See the cheapest dates for the whole group, as a list or on a map.' },
  { sel: '.pn-tab.is-explore', title: 'Explore the world', text: 'A world map by price, visa rules or weather; Trip Match, where you swipe through trips; and Plan with AI, the full chat.' },
  { sel: '.pn-tab.is-track', title: 'Track prices', text: 'Detour checks a route a few times a day, draws its price like a stock and tells you when to book.' },
  { sel: '.pn-tab.is-review', title: 'Your trips and itineraries', text: 'Every trip in a calendar, each with a day-by-day plan, stays, transport, places to eat and tips to share.' },
  { sel: '.pn-bell', title: 'Price drops and reminders', text: 'Tracked prices that fall and things left to book show up here.' },
  { sel: '[data-tool-panel="dashboard"] .dash-card:not(.pn-guide-card) h3', title: 'Home is yours', text: 'Long-press a card to move or remove it, and ask the AI to add new ones.' },
];

// On a laptop the same tour points at the website's own parts: the AI bar, the menu on the left, the top links, the account
const PN_GUIDE_WEB = [
  { sel: '.helper-float', title: 'Ask the AI anything', text: 'Type in the bar at the bottom of any page: a quick question about what you see, or "plan 5 days in Portugal in March" and it plans the whole trip and the flights with you.' },
  { sel: '.side-item[data-tool="plan-my-trip"]', title: 'Plan my trip', text: 'A few questions about who is going, the vibe and the budget, then whole trips to choose from, side by side.' },
  { sel: '.side-item[data-tool="flights"]', title: 'Book flights together', text: 'Everyone flies from their own city. See the cheapest dates for the whole group, as a list or on a map, with layovers and a second city.' },
  { sel: '.side-item[data-tool="visa"]', title: 'Explore the world', text: 'A world map by price, visa rules or weather. Hover a country for a preview, click it for the whole card and its cities.' },
  { sel: '.side-item[data-tool="tracker"]', title: 'Track prices', text: 'Detour checks a route a few times a day, draws its price like a stock and tells you when to book.' },
  { sel: '.topbar a.tab[data-tab="review"]', title: 'Your trips and itineraries', text: 'Every trip in a calendar, each with a day-by-day plan, stays, transport, places to eat and tips to share.' },
  { sel: '.topbar .account', title: 'Your account', text: 'Log in to keep your trips, travellers and passports on all your devices.' },
  { sel: '#dash-edit', title: 'This page is yours', text: 'Edit the dashboard to move or remove cards, and ask the AI to add new ones.' },
];

// A laptop: the words in a column of their own beside what is lit (right of the menu, below the top links, above the AI bar),
// and a curved arrow from the nearest edge of the words to the nearest edge of the lit part
function pnGuideWeb(note, svg, r, pad) {
  const vh = window.innerHeight;
  const vw = window.innerWidth;
  const w = Math.min(420, vw - 48);
  Object.assign(note.style, { width: `${w}px`, right: 'auto', bottom: 'auto' });
  let side;
  if (r.right < vw * 0.35 && r.height < vh * 0.4) side = 'right';
  else if (r.top < vh * 0.4) side = 'below';
  else side = 'above';
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  if (side === 'right') { note.style.left = `${clamp(r.right + 170, 24, vw - w - 24)}px`; note.style.top = `${clamp(cy - 30, 100, vh - 300)}px`; }
  if (side === 'below') { note.style.left = `${clamp(cx - w - 120, 24, vw - w - 24)}px`; note.style.top = `${clamp(r.bottom + 140, 100, vh - 300)}px`; }
  if (side === 'above') { note.style.left = `${clamp(cx - w / 2, 24, vw - w - 24)}px`; note.style.top = `${clamp(r.top - 300, 100, vh - 300)}px`; }
  requestAnimationFrame(() => {
    const n = note.getBoundingClientRect();
    if (side === 'above' && n.bottom > r.top - 90) note.style.top = `${Math.max(90, r.top - 90 - n.height)}px`;
    const m = note.getBoundingClientRect();
    let sx; let sy; let ex; let ey;
    if (side === 'right') { sx = m.left - 10; sy = m.top + 22; ex = r.right + pad + 10; ey = cy; }
    if (side === 'below') { sx = clamp(cx, m.left + 30, m.right - 30); sy = m.top - 10; ex = cx; ey = r.bottom + pad + 10; }
    if (side === 'above') { sx = clamp(cx, m.left + 30, m.right - 30); sy = m.bottom + 10; ex = clamp(cx, r.left + 40, r.right - 40); ey = r.top - pad - 10; }
    // a gentle bend to one side of the straight line
    const dx = ex - sx;
    const dy = ey - sy;
    const len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(90, len * 0.35);
    const qx = (sx + ex) / 2 + (-dy / len) * bend;
    const qy = (sy + ey) / 2 + (dx / len) * bend;
    svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
    svg.innerHTML = `<defs><marker id="pn-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>`
      + `<path d="M${sx} ${sy} Q${qx} ${qy} ${ex} ${ey}" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="1 7" marker-end="url(#pn-head)"/>`;
  });
}

function pnOpenGuide(step = 0) {
  document.querySelectorAll('.pn-guide').forEach((n) => n.remove());
  const box = el('div');
  box.className = 'pn-guide';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', window.innerWidth > 760 ? 'What the Detour website can do' : 'What Detour can do');
  const ring = el('div');
  ring.className = 'pn-guide-ring';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'pn-guide-arrow');
  const note = el('div');
  note.className = 'pn-guide-note';
  box.append(ring, svg, note);
  const close = () => { box.remove(); window.removeEventListener('resize', redraw); };
  let at = step;
  // only the parts that are on screen (a phone's tab bar is hidden on a laptop, the website's menu on a phone)
  const shown = (sel) => { const n = document.querySelector(sel); if (!n) return false; const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const steps = (window.innerWidth > 760 ? PN_GUIDE_WEB : PN_GUIDE).filter((s) => shown(s.sel));

  function draw(i) {
    at = i;
    const s = steps[i];
    const target = document.querySelector(s.sel);
    if (target.scrollIntoView && !target.closest('.pn-tabs, .topbar')) target.scrollIntoView({ block: 'center' });
    const r = target.getBoundingClientRect();
    const pad = 6;
    Object.assign(ring.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });

    note.replaceChildren();
    const count = el('p', `${i + 1} of ${steps.length}`);
    count.className = 'pn-guide-count';
    const h = el('h2', s.title);
    const p = el('p', s.text);
    p.className = 'pn-guide-text';
    const row = el('div');
    row.className = 'pn-guide-row';
    const skip = el('button', 'Skip');
    skip.type = 'button';
    skip.className = 'pn-guide-skip';
    skip.addEventListener('click', close);
    const next = el('button', i === steps.length - 1 ? 'Got it' : 'Next');
    next.type = 'button';
    next.className = 'pill solid';
    next.addEventListener('click', () => (i === steps.length - 1 ? close() : draw(i + 1)));
    row.append(skip, next);
    note.append(count, h, p, row);

    const vh = window.innerHeight;
    const vw = window.innerWidth;
    if (vw > 760) { pnGuideWeb(note, svg, r, pad); return; }
    // the words sit in the middle of the screen, away from what they point at
    let below = r.top + r.height / 2 < vh * 0.45;
    note.style.top = below ? `${Math.min(vh - 260, r.bottom + 120)}px` : '';
    note.style.bottom = below ? '' : `${Math.max(140, vh - r.top + 110)}px`;
    requestAnimationFrame(() => {
      let n = note.getBoundingClientRect();
      // never above the header or under the tab bar: a large lit part gets the words over it instead
      const head = (document.querySelector('.topbar') || { getBoundingClientRect: () => ({ bottom: 90 }) }).getBoundingClientRect().bottom;
      if (n.top < head + 8 || n.bottom > vh - 90) {
        note.style.bottom = '';
        note.style.top = `${Math.max(head + 12, Math.min(vh - 90 - n.height, r.top < vh / 2 ? r.bottom + 60 : r.top - n.height - 60))}px`;
        n = note.getBoundingClientRect();
        below = n.top > r.top;
      }
      // a curved arrow from the edge of the words to the lit part
      const startX = Math.min(Math.max(r.left + r.width / 2 < vw / 2 ? n.left + 50 : n.right - 50, n.left + 30), n.right - 30);
      const startY = below ? n.top - 8 : n.bottom + 8;
      const endX = r.left + r.width / 2;
      const endY = below ? r.bottom + pad + 10 : r.top - pad - 10;
      const bend = (endX > startX ? -1 : 1) * Math.max(50, Math.abs(endY - startY) * 0.5);
      const cx = (startX + endX) / 2 + bend;
      const cy = (startY + endY) / 2;
      svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
      svg.innerHTML = `<defs><marker id="pn-head" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>`
        + `<path d="M${startX} ${startY} Q${cx} ${cy} ${endX} ${endY}" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="1 7" marker-end="url(#pn-head)"/>`;
    });
  }
  function redraw() { draw(at); }
  window.addEventListener('resize', redraw);
  box.addEventListener('click', (e) => { if (e.target === box) (at === steps.length - 1 ? close() : draw(at + 1)); });
  document.body.appendChild(box);
  if (steps.length) draw(Math.min(step, steps.length - 1)); else close();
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
  brand.textContent = 'DETOUR';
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
  const defs = [['book', 'Book', '#plan/flights'], ['explore', 'Explore', '#explore'], ['ai', 'AI', null], ['track', 'Track', '#plan/tracker'], ['review', 'My trips', '#review/trips']];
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
  // how far up from the bottom of the screen the AI bar reaches, so an open pop-up can end just above it
  const measureAiBar = () => {
    const box = visibleBar();
    const bar = box && (box.closest('.ai-dock, .helper-float, form') || box);
    if (!bar) return;
    const r = bar.getBoundingClientRect();
    if (r.height) root.style.setProperty('--pn-ai-bottom', `${Math.round(window.innerHeight - r.top + 8)}px`);
  };
  const setAi = (open) => {
    root.classList.toggle('ai-open', open);
    aiTab.setAttribute('aria-expanded', String(open));
    if (open) { requestAnimationFrame(measureAiBar); setTimeout(measureAiBar, 300); }
    mark_current();
    // the bar rises; the keyboard (and the tab bar going away) only comes when the bar itself is tapped
  };
  // A tap shows or hides the bar; a long press opens the full AI chat
  let holdTimer = null; let held = false;
  const stopHold = () => { clearTimeout(holdTimer); holdTimer = null; };
  aiTab.addEventListener('pointerdown', () => {
    held = false; stopHold();
    holdTimer = setTimeout(() => {
      held = true; holdTimer = null;
      if (navigator.vibrate) navigator.vibrate(12);
      setAi(false);
      location.hash = '#plan/ai-planner';
    }, 450);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => aiTab.addEventListener(t, stopHold));
  aiTab.addEventListener('contextmenu', (e) => e.preventDefault());
  aiTab.addEventListener('click', (e) => {
    if (held) { held = false; e.preventDefault(); return; }
    setAi(!root.classList.contains('ai-open'));
  });
  // Sending from a bar puts the keyboard away, so the tab bar is back
  document.addEventListener('submit', (e) => {
    if (!PN_PHONE.matches || !e.target.closest || !e.target.closest('.helper-float, .ai-dock, .plan-bar')) return;
    setTimeout(() => { const a = document.activeElement; if (a && a.blur && a.closest && a.closest('form') === e.target) a.blur(); }, 0);
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { setAi(false); pnCloseNotes(); } });
  // a tap on the page outside the bar puts it away, unless an answer is showing
  document.addEventListener('pointerdown', (e) => {
    if (!root.classList.contains('ai-open') || !PN_PHONE.matches) return;
    // (scrolling a map pop-up keeps the bar: the pop-up has made room for it)
    if (e.target.closest('.helper-float, .ai-dock, .plan-bar, .pn-tabs, .pop, .ai-reply, .float-card.is-pinned, .dest-summary, .lay-summary')) return;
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
  PN_PHONE.addEventListener('change', () => { onRoute(); pnRedrawDash(); });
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

  /* A question about planning or booking a trip, asked on a screen that is not the AI planner, gets a question back first:
     "Do you want help planning this trip?" Yes opens the planner's full conversation with it; No answers it here as usual.
     Questions about the screen (this card, these flights, this map) are answered where they are. */
  const GENERAL = /\b(plan|planning|itinerary|holiday|holidays|vacation|getaway|honeymoon|backpack\w*|trip|trips|where should (i|we) go|where can (i|we) go|ideas? for|book (me|us|a|my|our)|help me (book|plan|organi[sz]e))\b/i;
  const screenKeeps = (screen, text) => (screen === 'dashboard' && /\bcards?\b/i.test(text))
    || (screen === 'tracker' && /\b(track|watch|alert|price|target)\b/i.test(text))
    || (screen === 'visa' && !/\b(plan|itinerary)\b/i.test(text))
    || (screen === 'flights' && !/\b(plan|planning|itinerary|holiday|vacation|trip)\b/i.test(text))
    || screen === 'itineraries' || screen === 'plan-my-trip' || screen === 'ai-planner';
  const openPlanner = (text) => {
    setAi(false);
    // a question asked somewhere else starts a conversation of its own: an earlier one is kept in the history, not continued
    if (typeof plannerFresh === 'function') plannerFresh();
    location.hash = '#plan/ai-planner';
    let tries = 0;
    const send = () => {
      tries += 1;
      if (typeof plannerTake === 'function' && typeof plannerState !== 'undefined' && plannerState.ui && plannerTake(text)) return;
      if (tries < 40) setTimeout(send, 60);
    };
    setTimeout(send, 60);
  };
  let passThrough = null;      // the form allowed to ask the helper as usual (No was pressed)
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!form.closest || !form.closest('.helper-float, .ai-dock')) return;
    if (passThrough === form) { passThrough = null; return; }
    const box = form.querySelector('textarea, input[type="text"], input:not([type])');
    const text = box ? box.value.trim() : '';
    const screen = typeof helperScreen === 'function' ? helperScreen() : '';
    if (!text || !GENERAL.test(text) || screenKeeps(screen, text)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const wrap = form.parentNode;
    wrap.querySelectorAll(':scope > .pn-ask').forEach((n) => n.remove());
    wrap.querySelectorAll(':scope > .ai-reply').forEach((n) => { n.hidden = true; });
    const ask = el('div');
    ask.className = 'ai-reply pn-ask';
    ask.setAttribute('role', 'status');
    const head = el('div');
    head.className = 'ai-reply-head';
    head.innerHTML = '<svg class="ai-reply-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z"/></svg><span>AI</span>';
    const q = el('p', 'Do you want help planning this trip?');
    q.className = 'ai-reply-text';
    const acts = el('div');
    acts.className = 'ai-reply-actions';
    const yes = el('button', 'Yes, plan it with me');
    yes.type = 'button';
    yes.className = 'ai-reply-action';
    yes.addEventListener('click', () => { ask.remove(); box.value = ''; openPlanner(text); });
    const no = el('button', 'No, just answer');
    no.type = 'button';
    no.className = 'ai-reply-action is-ghost';
    no.addEventListener('click', () => {
      ask.remove();
      box.value = text;
      passThrough = form;
      if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    });
    acts.append(yes, no);
    ask.append(head, q, acts);
    wrap.insertBefore(ask, form);
    box.value = '';
  }, true);
  window.addEventListener('hashchange', () => document.querySelectorAll('.pn-ask').forEach((n) => n.remove()));

  setTimeout(pnBadge, 1500);
  window.addEventListener('focus', pnBadge);
})();

/* ---------- tabs at the top of Review (Trips, Itineraries) and Account (Profile, Travellers, Discounts, Places) on a phone,
   where the side menus are gone ---------- */


function pnReviewTabs() {
  const route = pnRoute();
  Object.entries(PN_PAGE_TABS).forEach(([view, spec]) => {
    const place = document.querySelector(spec.place);
    if (!place) return;
    let seg = place.querySelector(':scope > .pn-seg-wrap');
    if (!seg) {
      seg = el('div');
      seg.className = 'pn-seg-wrap';
      const title = el('h2', spec.title);
      title.className = 'pn-page-title';
      const row = el('div');
      row.className = 'pn-seg';
      row.setAttribute('role', 'tablist');
      spec.tabs.forEach(([k, label]) => {
        const a = el('a', label);
        a.href = `#${view}/${k}`;
        a.dataset.seg = k;
        a.setAttribute('role', 'tab');
        row.appendChild(a);
      });
      seg.append(title, row);
      place.insertBefore(seg, place.firstChild);
    }
    const on = route.key === view && route.sub ? route.sub : spec.tabs[0][0];
    seg.querySelectorAll('[data-seg]').forEach((a) => a.setAttribute('aria-selected', String(a.dataset.seg === on)));
    // a guest has no tabs to go to
    if (view === 'account') seg.querySelector('.pn-seg').hidden = typeof authUser === 'function' && !authUser();
  });
}

/* ---------- typing on a phone: the bottom bar steps aside, the AI bar sits right on the keyboard, and once the keyboard goes
   the page is back where it was (a phone scrolls the page to show the box and does not always scroll it back) ---------- */
(function pnKeyboard() {
  const root = document.documentElement;
  const typingBox = (n) => n && n.matches && n.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"]');
  let savedY = null;
  let leaveTimer = null;
  const vv = window.visualViewport;
  const keyboardHeight = () => (vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0);
  const sync = () => {
    const kb = root.classList.contains('pn-typing') ? keyboardHeight() : 0;
    root.style.setProperty('--pn-kb', `${kb}px`);
  };
  document.addEventListener('focusin', (e) => {
    if (!PN_PHONE.matches || !typingBox(e.target)) return;
    clearTimeout(leaveTimer);
    if (!root.classList.contains('pn-typing')) savedY = window.scrollY;
    root.classList.add('pn-typing');
    setTimeout(sync, 250);
  });
  document.addEventListener('focusout', (e) => {
    if (!typingBox(e.target)) return;
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      if (typingBox(document.activeElement)) return;          // moved to another box: still typing
      root.classList.remove('pn-typing');
      sync();
      if (savedY !== null && PN_PHONE.matches) window.scrollTo({ top: savedY, behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto' });
      savedY = null;
    }, 120);
  });
  if (vv) { vv.addEventListener('resize', sync); vv.addEventListener('scroll', sync); }
})();

// the dashboard may have drawn before this file loaded: draw it again with the trips, to-do and trackers
setTimeout(pnRedrawDash, 0);

/* A map in a page (Book flights results, Explore the map) is as tall as the space left between its top and the tab bar,
   so it never runs under the bar; in full screen the page's own rules size it */
// How far the page is scrolled: on phones the body is what scrolls, not the window
function pnScrolled() { return window.scrollY || document.body.scrollTop || document.documentElement.scrollTop || 0; }

(function pnFitMaps() {
  if (!PN_PHONE.matches) return;
  let queued = false;
  const fit = () => {
    queued = false;
    const tabs = document.querySelector('.pn-tabs');
    const bottom = tabs && getComputedStyle(tabs).display !== 'none' ? tabs.getBoundingClientRect().top : window.innerHeight;
    document.querySelectorAll('.tool.has-map .dest-stage').forEach((stage) => {
      const tool = stage.closest('.tool');
      const off = tool.hidden || tool.dataset.mv === 'list' || tool.dataset.mapReady === '0' || tool.classList.contains('is-fullscreen');
      let want = '';
      if (!off) {
        const top = stage.getBoundingClientRect().top + pnScrolled();
        want = `${Math.max(240, Math.round(bottom - top - 10))}px`;
      }
      stage.style.minHeight = want ? '0px' : '';
      stage.style.flex = want ? 'none' : '';
      if (stage.style.height !== want) {
        stage.style.height = want;
        if (typeof window.mvRefreshMaps === 'function') window.mvRefreshMaps();
      }
    });
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(fitAll); } };
  // Trip Match: the trip card fills the space between the title and the tab bar
  const fitAll = () => {
    fit();
    const tabs = document.querySelector('.pn-tabs');
    const bottom = tabs && getComputedStyle(tabs).display !== 'none' ? tabs.getBoundingClientRect().top : window.innerHeight;
    document.querySelectorAll('#plan-results:not([hidden]) .hinge-stack').forEach((stack) => {
      const top = stack.getBoundingClientRect().top + pnScrolled();
      const want = `${Math.max(300, Math.round(bottom - top - 18))}px`;
      stack.style.flex = 'none';
      stack.style.minHeight = '0px';
      if (stack.style.height !== want) stack.style.height = want;
    });
  };
  const results = document.getElementById('plan-results');
  if (results) new MutationObserver(queue).observe(results, { childList: true });
  new MutationObserver(queue).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-mv', 'data-map-ready', 'data-form-folded', 'hidden', 'class'] });
  window.addEventListener('resize', queue);
  window.addEventListener('hashchange', () => setTimeout(queue, 60));
  queue();
})();

// Explore the map: the calendar button shows a dot once dates are chosen
(function pnExploreDates() {
  const summary = document.getElementById('explore-dates-summary');
  const wrap = document.getElementById('explore-dates-wrap');
  if (!summary || !wrap) return;
  const sync = () => { wrap.dataset.set = /any dates/i.test(summary.textContent) ? '0' : '1'; document.getElementById('explore-dates-btn').setAttribute('aria-label', `Dates: ${summary.textContent.trim()}`); };
  new MutationObserver(sync).observe(summary, { childList: true, characterData: true, subtree: true });
  sync();
})();

/* Trip Match on a phone: no title; Start over is a redo icon at the top, and the liked trips a heart with their number */
(function pnTripMatchTop() {
  // Trip Match on a phone: one discreet back arrow at the top left, all through the view (questions, cards, liked trips)
  const panel = document.querySelector('[data-tool-panel="plan-my-trip"]');
  if (!panel) return;
  const back = el('button');
  back.type = 'button';
  back.className = 'pn-plan-icon pn-plan-back';
  back.setAttribute('aria-label', 'Back');
  back.title = 'Back';
  back.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  back.addEventListener('click', () => { if (typeof window.planBack === 'function') window.planBack(); });
  panel.appendChild(back);
})();
