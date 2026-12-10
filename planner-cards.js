/* The AI planner's richer cards (loaded after planner.js):
   - an itinerary, day by day, in the design of the Explore itinerary pop-up (a line of days with a dot for each), each place with a small
     picture; pointing at a place opens a pop-up with its pictures, pressing it keeps the pop-up open;
   - a comparison of two to four places with everything a trip costs, side by side, like Plan my trip's compare screen;
   - pictures of places, sized to how many there are.
   Pictures come from Wikipedia (pictures.js); nothing here invents a price. */

/* ---------- the pop-up with pictures of a place ---------- */

const PL_PEEK_KINDS = ['sight', 'museum', 'walk', 'view', 'market', 'trip', 'food'];
const plPeek = { box: null, row: null, pinned: false, timer: 0, run: 0, images: [], at: 0 };

function plPeekBox() {
  if (plPeek.box && plPeek.box.isConnected) return plPeek.box;
  const box = plNode('aside', 'pl-peek');
  box.hidden = true;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Pictures of this place');
  const shot = plNode('div', 'pl-peek-shot');
  const prev = plNode('button', 'pl-peek-step is-prev', '‹');
  prev.type = 'button';
  prev.setAttribute('aria-label', 'Previous picture');
  const next = plNode('button', 'pl-peek-step is-next', '›');
  next.type = 'button';
  next.setAttribute('aria-label', 'Next picture');
  const count = plNode('span', 'pl-peek-count');
  const close = plNode('button', 'pl-peek-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close the pictures');
  shot.append(prev, next, count, close);
  const info = plNode('div', 'pl-peek-info');
  info.append(plNode('span', 'pl-peek-when'), plNode('strong', 'pl-peek-name'), plNode('p', 'pl-peek-note'), plNode('small', 'pl-peek-source'));
  box.append(shot, info);
  prev.addEventListener('click', () => plPeekStep(-1));
  next.addEventListener('click', () => plPeekStep(1));
  close.addEventListener('click', () => plPeekHide(true));
  box.addEventListener('mouseenter', () => clearTimeout(plPeek.timer));
  box.addEventListener('mouseleave', () => { if (!plPeek.pinned) plPeekLater(); });
  document.body.appendChild(box);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !plPeek.box.hidden) plPeekHide(true); });
  document.addEventListener('click', (event) => {
    if (!plPeek.pinned || plPeek.box.hidden) return;
    if (plPeek.box.contains(event.target) || (plPeek.row && plPeek.row.contains(event.target))) return;
    plPeekHide(true);
  });
  window.addEventListener('scroll', () => plPeekPlace(), true);
  window.addEventListener('resize', () => plPeekPlace());
  plPeek.box = box;
  return box;
}

function plPeekDraw() {
  const box = plPeek.box;
  const shot = box.querySelector('.pl-peek-shot');
  const many = plPeek.images.length > 1;
  shot.style.backgroundImage = plPeek.images.length ? `url("${plPeek.images[plPeek.at]}")` : '';
  box.querySelector('.pl-peek-count').textContent = many ? `${plPeek.at + 1}/${plPeek.images.length}` : '';
  box.querySelectorAll('.pl-peek-step').forEach((b) => { b.hidden = !many; });
}

function plPeekStep(step) {
  if (plPeek.images.length < 2) return;
  plPeek.at = (plPeek.at + step + plPeek.images.length) % plPeek.images.length;
  plPeekDraw();
}

// Next to the place: to the right of its card when there is room, else under the place (above it near the bottom of the window)
function plPeekPlace() {
  const box = plPeek.box;
  if (!box || box.hidden || !plPeek.row || !plPeek.row.isConnected) return;
  const row = plPeek.row.getBoundingClientRect();
  const card = (plPeek.row.closest('.pl-card') || plPeek.row).getBoundingClientRect();
  const w = box.offsetWidth || 300;
  const h = box.offsetHeight || 280;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left;
  let top;
  if (card.right + 14 + w <= vw - 8) {
    left = card.right + 14;
    top = Math.min(Math.max(8, row.top + row.height / 2 - h / 2), vh - h - 8);
  } else {
    left = Math.min(Math.max(8, row.left + 24), vw - w - 8);
    top = row.bottom + 8 + h <= vh - 8 ? row.bottom + 8 : Math.max(8, row.top - h - 8);
  }
  box.style.left = `${Math.round(left)}px`;
  box.style.top = `${Math.round(top)}px`;
}

function plPeekShow(row, place, pin) {
  const box = plPeekBox();
  clearTimeout(plPeek.timer);
  if (plPeek.pinned && !pin && plPeek.row !== row) return;          // a pressed place stays until another is pressed or it is closed
  if (plPeek.row && plPeek.row !== row) plPeek.row.classList.remove('is-peeked');
  plPeek.row = row;
  plPeek.pinned = pin || (plPeek.pinned && plPeek.row === row);
  row.classList.toggle('is-peeked', plPeek.pinned);
  box.classList.toggle('is-pinned', plPeek.pinned);
  if (box.dataset.key === place.key && !box.hidden) {
    plPeekPlace();
    return;
  }
  box.dataset.key = place.key;
  box.querySelector('.pl-peek-when').textContent = [place.when, place.area].filter(Boolean).join(' · ');
  box.querySelector('.pl-peek-name').textContent = place.name;
  box.querySelector('.pl-peek-note').textContent = place.note || '';
  box.querySelector('.pl-peek-source').textContent = 'Looking for pictures…';
  plPeek.images = [];
  plPeek.at = 0;
  box.classList.add('is-loading');
  plPeekDraw();
  box.hidden = false;
  plPeekPlace();
  const run = ++plPeek.run;
  const given = Array.isArray(place.images) && place.images.length;
  const look = given ? Promise.resolve({ images: place.images, exact: true, given: true })
    : typeof loadPlacePictures === 'function' ? loadPlacePictures(place.name, place.town).then((f) => (place.kind === 'food' && f && !f.exact ? { images: [] } : f)) : Promise.resolve(null);
  look.then((found) => {
    if (run !== plPeek.run) return;
    box.classList.remove('is-loading');
    plPeek.images = (found && found.images) || [];
    plPeekDraw();
    box.querySelector('.pl-peek-source').textContent = !plPeek.images.length ? 'No picture of this place yet.'
      : found.given ? (place.source || 'Pictures from Google')
      : found.exact ? `Pictures from Wikipedia: ${found.title}` : `No page about this place, so these are pictures of ${place.town}. From Wikipedia.`;
    plPeekPlace();
  }).catch(() => {
    if (run !== plPeek.run) return;
    box.classList.remove('is-loading');
    box.querySelector('.pl-peek-source').textContent = 'No pictures could be loaded just now.';
  });
}

function plPeekHide(force) {
  clearTimeout(plPeek.timer);
  if (!plPeek.box || (plPeek.pinned && !force)) return;
  plPeek.box.hidden = true;
  plPeek.box.dataset.key = '';
  plPeek.pinned = false;
  plPeek.run += 1;
  if (plPeek.row) plPeek.row.classList.remove('is-peeked');
  plPeek.row = null;
}

function plPeekLater() {
  clearTimeout(plPeek.timer);
  plPeek.timer = setTimeout(() => plPeekHide(false), 180);
}

// Pointing at a place shows its pictures after a short pause; pressing it keeps them
function plPeekWire(row, place) {
  let wait = 0;
  row.classList.add('has-peek');
  row.tabIndex = 0;
  row.addEventListener('mouseenter', () => { clearTimeout(wait); wait = setTimeout(() => plPeekShow(row, place, false), 120); });
  row.addEventListener('mouseleave', () => { clearTimeout(wait); if (!plPeek.pinned) plPeekLater(); });
  row.addEventListener('focus', () => plPeekShow(row, place, false));
  row.addEventListener('blur', () => { if (!plPeek.pinned) plPeekLater(); });
  row.addEventListener('click', (event) => {
    if (event.target.closest('button, a')) return;
    if (plPeek.pinned && plPeek.row === row) { plPeekHide(true); return; }
    plPeekShow(row, place, true);
  });
  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); plPeekShow(row, place, true); }
  });
}

// A small picture of a place (the first Wikipedia picture), or an icon for food and rest
const PL_KIND_ICON = {
  food: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16 3c-2 1.5-3 4-3 7h3v11"/></svg>',
  relax: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5M4 19c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5M9 11V6a2 2 0 0 1 4 0"/></svg>',
  travel: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 16l20-6-9 11-2-6z"/></svg>',
};

function plPlaceThumb(place) {
  const thumb = plNode('span', `pl-it-thumb is-${place.kind || 'sight'}`);
  thumb.setAttribute('aria-hidden', 'true');
  if (place.images && place.images.length) {
    thumb.style.backgroundImage = `url("${place.images[0]}")`;
    return thumb;
  }
  if (!PL_PEEK_KINDS.includes(place.kind) || place.kind === 'food') {
    thumb.innerHTML = PL_KIND_ICON[place.kind] || PL_KIND_ICON.food;
    thumb.classList.add('is-icon');
    return thumb;
  }
  thumb.classList.add('is-wait');
  if (typeof loadPlacePictures === 'function') {
    loadPlacePictures(place.name, place.town).then((found) => {
      thumb.classList.remove('is-wait');
      const first = found && found.images && found.images[0];
      if (first) thumb.style.backgroundImage = `url("${first}")`;
      else thumb.classList.add('is-none');
    }).catch(() => { thumb.classList.remove('is-wait'); thumb.classList.add('is-none'); });
  }
  return thumb;
}

/* ---------- an itinerary, day by day ---------- */

const PL_WHEN_CLASS = (when) => `is-${String(when || '').toLowerCase().replace(/[^a-z]+/g, '-')}`;

function plItinDate(depart, index) {
  if (!depart) return null;
  const d = new Date(`${depart}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() + index);
  return d;
}

// The trip saved from the card, with this itinerary written into it, and the itinerary page opened
function plannerMakeItinerary(card) {
  if (!card.trip) return;
  const trip = plannerSaveTrip(card.trip);
  if (typeof itinGet === 'function' && typeof itinPut === 'function' && !itinGet(trip.id)) {
    itinPut({ ...card.doc, id: trip.id, title: card.title, people: Math.max(1, card.trip.people || 1), rev: 0 });
  }
  go(`itinerary/${encodeURIComponent(trip.id)}`);
}

function plItinerary(card) {
  const doc = card.doc;
  const days = doc.days;
  const box = plNode('section', 'pl-card pl-itin');
  const stopOf = (name) => card.stops.find((s) => s.name === name) || card.stops[0];

  // The banner: the photo of the day's city, the title and what the plan is
  const banner = plNode('header', 'pl-itin-banner');
  const shade = plNode('div', 'pl-itin-shade');
  const kicker = plNode('span', 'pl-itin-kicker', `Itinerary · ${days.length} ${days.length === 1 ? 'day' : 'days'} · ${card.nights} ${card.nights === 1 ? 'night' : 'nights'}`);
  const title = plNode('h3', 'pl-itin-title', card.stops.map((s) => s.name).join(' → '));
  const tags = plNode('div', 'pl-itin-tags');
  if (card.focus) tags.appendChild(plNode('span', 'pl-itin-tag is-focus', card.focus));
  tags.appendChild(plNode('span', 'pl-itin-tag', card.source === 'guide' ? "From Detour's city guide" : 'Written for you by the AI'));
  shade.append(kicker, title, tags);
  banner.appendChild(shade);
  const photos = new Map();
  const bannerFor = (stop) => {
    const wiki = stopOf(stop).wiki;
    if (photos.has(wiki)) { if (photos.get(wiki)) banner.style.backgroundImage = `url("${photos.get(wiki)}")`; return; }
    if (typeof loadPhoto === 'function') loadPhoto(wiki).then((url) => { photos.set(wiki, url || ''); if (url && current >= 0 && days[current].stop === stop) banner.style.backgroundImage = `url("${url}")`; });
  };

  // The line of days, as in the Explore itinerary pop-up
  const track = plNode('div', 'itin-track pl-itin-track');
  const prev = plNode('button', 'itin-arrow');
  prev.type = 'button';
  prev.setAttribute('aria-label', 'Previous day');
  prev.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
  const next = plNode('button', 'itin-arrow');
  next.type = 'button';
  next.setAttribute('aria-label', 'Next day');
  next.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  // The days sit in a window: as many as fit are seen, and the whole row slides when the picked day would leave it
  const win = plNode('div', 'pl-itin-window');
  const line = plNode('div', 'itin-line pl-itin-line');
  const fill = plNode('i', 'itin-fill');
  line.appendChild(fill);
  win.appendChild(line);
  const dots = days.map((d, i) => {
    const dot = plNode('button', 'itin-dot');
    dot.type = 'button';
    dot.setAttribute('aria-label', `Day ${i + 1}: ${d.title}`);
    dot.appendChild(plNode('b', '', String(i + 1)));
    const when = plItinDate(card.depart, i);
    dot.appendChild(plNode('small', '', when ? when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : `Day ${i + 1}`));
    if (i === 0 || d.stop !== days[i - 1].stop) dot.classList.add('is-city');
    dot.addEventListener('click', () => show(i));
    line.appendChild(dot);
    return dot;
  });
  track.append(prev, win, next);

  const body = plNode('div', 'pl-itin-day');
  let current = -1;
  let first = 0;
  const PL_SLOT = 50;
  function slide() {
    const w = win.clientWidth;
    if (!w) return;
    const per = Math.max(1, Math.floor(w / PL_SLOT));
    const seen = Math.min(per, days.length);
    const slot = w / seen;
    if (current < first) first = current;
    if (current >= first + seen) first = current - seen + 1;
    first = Math.max(0, Math.min(days.length - seen, first));
    line.style.setProperty('--slot', `${slot}px`);
    line.style.width = `${slot * days.length}px`;
    line.style.transform = `translateX(${-first * slot}px)`;
    fill.style.width = `${current * slot}px`;
    track.classList.toggle('is-sliding', days.length > seen);
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => slide()).observe(win);
  let touchX = null;
  win.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  win.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 40) show(current + (dx < 0 ? 1 : -1));
  }, { passive: true });

  function show(i) {
    current = Math.max(0, Math.min(days.length - 1, i));
    const day = days[current];
    const town = day.stop;
    plPeekHide(true);
    dots.forEach((d, k) => { d.classList.toggle('is-on', k === current); d.classList.toggle('is-done', k < current); });
    slide();
    prev.disabled = current === 0;
    next.disabled = current === days.length - 1;
    bannerFor(town);

    const when = plItinDate(card.depart, current);
    const head = plNode('div', 'pl-itin-dayhead');
    head.append(plNode('span', 'pl-itin-daynum', `Day ${current + 1}${when ? ` · ${when.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}` : ''}${card.stops.length > 1 ? ` · ${town}` : ''}`),
      plNode('h4', '', day.title));
    const list = plNode('ol', 'pl-itin-places');
    (day.items || []).forEach((it) => {
      const place = { key: `${town}|${it.name}`, name: it.name, town, when: it.when, area: it.area, note: it.note, kind: it.kind,
        ...(it.photo ? { images: [it.photo], source: 'Picture from Google Maps' } : {}) };
      const row = plNode('li', `pl-it-place ${PL_WHEN_CLASS(it.when)}`);
      const text = plNode('div', 'pl-it-text');
      text.append(plNode('span', 'pl-it-when', it.when), plNode('strong', 'pl-it-name', it.name));
      const sub = [it.area, it.note].filter(Boolean).join(' · ');
      if (sub) text.appendChild(plNode('small', 'pl-it-sub', sub));
      row.append(plNode('i', 'pl-it-dot'), text, plPlaceThumb(place));
      if (PL_PEEK_KINDS.includes(it.kind)) plPeekWire(row, place);
      list.appendChild(row);
    });
    if (!list.childElementCount) list.appendChild(plNode('li', 'pl-it-free', 'A slow day: nothing planned yet. Ask the AI for calm ideas.'));
    const tip = (doc.tips || []).find((t) => t.stop === town);
    const parts = [head, list];
    if (tip && days.findIndex((d) => d.stop === town) === current) {
      const p = plNode('p', 'pl-itin-tip');
      p.append(plNode('b', '', 'Tip '), tip.text);
      parts.push(p);
    }
    body.replaceChildren(...parts);
  }
  prev.addEventListener('click', () => show(current - 1));
  next.addEventListener('click', () => show(current + 1));
  box.tabIndex = -1;
  box.addEventListener('keydown', (event) => {
    if (event.target.closest('input, textarea')) return;
    if (event.key === 'ArrowRight') show(current + 1);
    if (event.key === 'ArrowLeft') show(current - 1);
  });

  // What can be done with it
  const foot = plNode('footer', 'pl-itin-foot');
  const actions = plNode('div', 'pl-actions');
  if (card.trip) {
    const saved = plannerSavedTrip(card.trip);
    const mine = saved && typeof itinGet === 'function' && itinGet(saved.id);
    actions.appendChild(plAction(mine ? 'Open my itinerary' : 'Make it my itinerary', () => plannerMakeItinerary(card), 'is-primary'));
    actions.appendChild(plAction('What would it cost?', () => plannerSend(`How much would this ${card.nights}-night trip to ${card.stops.map((s) => s.name).join(' and ')} cost?`)));
  }
  actions.appendChild(plAction('Make it more relaxed', () => plannerSend('Make this itinerary more relaxed, with fewer things each day.')));
  foot.append(actions, plNode('p', 'pl-note', `${card.source === 'guide' ? "Places from Detour's city guide" : 'Places suggested by the AI'}; nobody has checked opening days. Point at a place to see it.`));

  box.append(banner, track, body, foot);
  show(0);
  return box;
}

/* ---------- a comparison with everything included ---------- */

const PL_COMPARE_LINES = [
  ['Flights', 'flights'],
  ['Stay', 'stay'],
  ['Food', 'food'],
  ['Local transport', 'transport'],
];

function plLine(card, key) {
  return (card.cost.lines || []).find((l) => l.key === key || String(l.label || '').toLowerCase().includes(key)) || null;
}

function plCompare(card) {
  const items = card.items || [];
  const box = plNode('section', 'pl-card pl-compare');
  box.style.setProperty('--cols', String(items.length));
  const people = card.people || 0;
  box.appendChild(plCardHead(`Comparing ${items.length} trips`, `${card.nights} nights · ${people ? `${people} ${people === 1 ? 'traveller' : 'travellers'}` : 'no flights priced'} · per person, everything included`));
  if (card.assumed) box.appendChild(plNode('p', 'pl-assumed', card.assumed));

  const grid = plNode('div', 'pl-cmp');
  const label = (text) => grid.appendChild(plNode('div', 'pl-cmp-label', text));
  const totals = items.map((c) => c.cost.total_eur);
  const best = Math.min(...totals);
  const bestAt = totals.indexOf(best);
  const tint = () => { [...grid.children].slice(-items.length).forEach((cellNode, i) => { if (i === bestAt) cellNode.classList.add('is-col-best'); }); };

  // The heads: a picture, the place, its total
  label('');
  items.forEach((c) => {
    const s = c.stops[0];
    const head = plNode('div', `pl-cmp-head${c.cost.total_eur === best ? ' is-best' : ''}`);
    const pic = plNode('div', 'pl-cmp-pic');
    if (typeof loadPhoto === 'function') loadPhoto(s.wiki).then((url) => { if (url) pic.style.backgroundImage = `url("${url}")`; });
    if (c.cost.total_eur === best) pic.appendChild(plNode('span', 'pl-cmp-badge', 'Cheapest'));
    const name = plNode('div', 'pl-cmp-name');
    name.append(plNode('strong', '', s.name), plNode('small', '', s.country));
    head.append(pic, name);
    grid.appendChild(head);
  });
  tint();

  label('Total per person');
  items.forEach((c) => {
    const cell = plNode('div', `pl-cmp-cell is-total${c.cost.total_eur === best ? ' is-best' : ''}`);
    cell.appendChild(plNode('strong', '', plEuro(c.cost.total_eur)));
    const diff = c.cost.total_eur - best;
    cell.appendChild(plNode('small', '', diff > 0 ? `+${plEuro(diff)}` : (c.cost.complete ? 'lowest' : 'so far')));
    grid.appendChild(cell);
  });
  tint();

  PL_COMPARE_LINES.forEach(([title, key]) => {
    const values = items.map((c) => { const l = plLine(c, key); return l && Number.isFinite(l.eur) ? l.eur : null; });
    const top = Math.max(1, ...values.filter((v) => v !== null));
    const low = Math.min(...values.filter((v) => v !== null));
    label(title);
    items.forEach((c, i) => {
      const l = plLine(c, key);
      const cell = plNode('div', `pl-cmp-cell${values[i] !== null && values[i] === low && values.filter((v) => v === low).length < values.length ? ' is-low' : ''}`);
      const row = plNode('div', 'pl-cmp-money');
      row.append(plNode('span', 'pl-cmp-amount', values[i] === null ? '—' : plEuro(values[i])));
      if (l && key === 'flights') row.appendChild(costChip(l.basis || 'unknown', l.source || ''));
      const bar = plNode('span', 'pl-cmp-bar');
      const fillBar = plNode('i');
      fillBar.style.width = values[i] === null ? '0' : `${Math.max(4, Math.round((values[i] / top) * 100))}%`;
      bar.appendChild(fillBar);
      cell.append(row, bar);
      if (l && l.detail && key !== 'flights') cell.appendChild(plNode('small', 'pl-cmp-detail', l.detail));
      grid.appendChild(cell);
    });
    tint();
  });

  label('Entry');
  items.forEach((c) => {
    const cell = plNode('div', 'pl-cmp-cell');
    const entries = (c.visa || []).flatMap((v) => v.items);
    if (!entries.length) cell.appendChild(plChip('Visa not checked', 'unknown'));
    const seen = new Set();
    entries.forEach((e) => {
      if (seen.has(e.label)) return;
      seen.add(e.label);
      cell.appendChild(plChip(`${e.label}${Number.isFinite(e.eur) && e.eur > 0 ? ` · ${plEuro(e.eur)}` : ''}`, e.group || 'unknown'));
    });
    grid.appendChild(cell);
  });
  tint();

  const known = items.map((c) => ((typeof cityNamed === 'function' && cityNamed(c.stops[0].name)) || {}).highlights || []);
  if (known.some((h) => h.length)) {
    label('Known for');
    known.forEach((h) => {
      const cell = plNode('div', 'pl-cmp-cell is-known');
      cell.appendChild(plNode('p', '', h.slice(0, 3).join(' · ') || '—'));
      grid.appendChild(cell);
    });
    tint();
  }

  label('');
  items.forEach((c) => {
    const cell = plNode('div', 'pl-cmp-cell is-actions');
    const s = c.stops[0];
    cell.appendChild(plAction('Plan the days', () => plannerSend(`Make me an itinerary for ${s.name}, ${card.nights} nights.`), 'is-primary'));
    const saved = plannerSavedTrip(c);
    cell.appendChild(plSaveAction(c, saved));
    grid.appendChild(cell);
  });

  const wrap = plNode('div', 'pl-cmp-wrap');
  wrap.appendChild(grid);
  box.appendChild(wrap);
  const left = (card.not_known || []).length ? ` Detour cannot price ${card.not_known.join(', ')}.` : '';
  box.appendChild(plNode('p', 'pl-note', `Flights are cached fares or estimates and stay, food and transport are typical daily costs, not live prices.${left}`));
  return box;
}

/* ---------- pictures, sized to how many there are ---------- */

function plPhotosCard(card) {
  const items = card.items.slice(0, 4);
  const box = plNode('section', `pl-card pl-photos is-${items.length}`);
  const list = plNode('ul', 'pl-figs');
  items.forEach((item) => {
    const fig = plNode('li', 'pl-fig');
    const shot = plNode('div', 'pl-fig-photo is-wait');
    const count = plNode('span', 'pl-fig-count');
    count.hidden = true;
    const caption = plNode('span', 'pl-fig-caption');
    caption.append(plNode('strong', '', item.name), plNode('small', '', item.town || ''));
    shot.append(count, caption);
    fig.appendChild(shot);
    list.appendChild(fig);
    const look = typeof loadPlacePictures === 'function' ? loadPlacePictures(item.name, item.town || '') : Promise.resolve({ images: [] });
    look.then((found) => {
      shot.classList.remove('is-wait');
      const images = (found && found.images) || [];
      if (!images.length) {
        shot.classList.add('is-empty');
        caption.appendChild(plNode('em', '', 'No picture found'));
        return;
      }
      shot.style.backgroundImage = `url("${images[0]}")`;
      count.hidden = images.length < 2;
      count.textContent = `${images.length} photos`;
      if (!found.exact) caption.appendChild(plNode('em', '', `Pictures of ${found.title || item.town || 'the town'}`));
      plPeekWire(fig, { key: `photo|${item.name}|${item.town || ''}`, name: item.name, town: item.town || '', when: item.town || '', area: '', note: '' });
    }).catch(() => { shot.classList.remove('is-wait'); shot.classList.add('is-empty'); });
  });
  box.append(list, plNode('p', 'pl-note', 'From Wikipedia · point at a picture to see it bigger, press it to keep it open'));
  return box;
}

/* ---------- one trip: a banner with the place and the total, then what makes it up ---------- */

function plTripCard(card) {
  const box = plNode('section', 'pl-card pl-trip2');
  const names = card.stops.map((s) => s.name);
  const banner = plNode('header', 'pl-itin-banner pl-trip-banner');
  const shade = plNode('div', 'pl-itin-shade');
  const left = plNode('div', 'pl-trip-what');
  const when = card.depart ? ` · ${plDay(card.depart)} to ${plDay(card.return)}` : '';
  left.append(plNode('span', 'pl-itin-kicker', `Trip · ${card.nights} ${card.nights === 1 ? 'night' : 'nights'}${when} · ${card.people ? `${card.people} ${card.people === 1 ? 'traveller' : 'travellers'}` : 'no flights priced'}`),
    plNode('h3', 'pl-itin-title', card.stops.length > 1 ? card.stops.map((st) => `${st.name} (${st.nights})`).join(' → ') : names.join(' → ')));
  const right = plNode('div', 'pl-trip-total');
  right.append(plNode('strong', '', plEuro(card.cost.total_eur)), plNode('small', '', card.cost.complete ? 'per person, all in' : 'per person, so far'));
  shade.append(left, right);
  banner.appendChild(shade);
  if (typeof loadPlacePhoto === 'function') loadPlacePhoto(card.stops[0].wiki, card.stops[0].name, card.stops[0].country).then((url) => { if (url) banner.style.backgroundImage = `url("${url}")`; });
  box.appendChild(banner);

  const inner = plNode('div', 'pl-trip-body');
  if (card.assumed) inner.appendChild(plNode('p', 'pl-assumed', card.assumed));
  const total = Math.max(1, card.cost.total_eur || 0);
  const lines = plNode('ul', 'pl-trip-lines');
  (card.cost.lines || []).forEach((raw) => {
    const line = { ...raw, key: raw.key || String(raw.label || '').toLowerCase().split(' ')[0] };
    const li = plNode('li', `pl-trip-line is-${line.key || 'other'}`);
    const what = plNode('div', 'pl-trip-line-what');
    what.append(plNode('strong', '', line.label));
    const detail = line.key === 'flights' ? (card.travellers.length > 1 ? 'Average of everyone\'s flights' : (card.travellers[0] ? `From ${card.travellers[0].origin}, return` : '')) : (line.detail || '');
    if (detail) what.appendChild(plNode('small', '', detail));
    const amount = plNode('div', 'pl-trip-line-amount');
    amount.appendChild(plNode('span', '', /visa/.test(line.key || '') && line.eur === 0 ? 'Free' : Number.isFinite(line.eur) ? plEuro(line.eur) : '—'));
    if (line.key === 'flights') amount.appendChild(costChip(line.basis || 'unknown', line.source || ''));
    else if (line.key === 'visa' && line.basis === 'free') amount.appendChild(plChip('Visa free', 'free'));
    const bar = plNode('span', 'pl-cmp-bar');
    const fillBar = plNode('i');
    fillBar.style.width = Number.isFinite(line.eur) && line.eur > 0 ? `${Math.max(3, Math.round((line.eur / total) * 100))}%` : '0';
    bar.appendChild(fillBar);
    li.append(what, amount, bar);
    lines.appendChild(li);
  });
  inner.appendChild(lines);
  if ((card.cost.unpriced || []).length) inner.appendChild(plNode('p', 'pl-warn', `Not in the total yet: ${card.cost.unpriced.join(', ')}.`));

  // Per traveller only when there is more than one, or someone needs a visa
  const entries = (card.visa || []).flatMap((v) => v.items.map((i) => ({ who: v.name, ...i })));
  const notFree = entries.filter((e) => e.group && e.group !== 'free');
  if (card.travellers.length > 1 || notFree.length) {
    const list = plNode('ul', 'pl-trip-people');
    card.travellers.forEach((t) => {
      const li = plNode('li');
      li.append(plNode('strong', '', t.name), plNode('span', '', `from ${t.origin}${Number.isFinite(t.flight_eur) ? ` · ${plEuro(t.flight_eur)} in flights` : ''}`));
      entries.filter((e) => e.who === t.name && e.group !== 'free').forEach((e) => li.appendChild(plChip(`${e.country}: ${e.label}`, e.group)));
      list.appendChild(li);
    });
    inner.appendChild(list);
  }

  const actions = plNode('div', 'pl-actions');
  const saved = plannerSavedTrip(card);
  actions.appendChild(plSaveAction(card, saved));
  actions.appendChild(plAction('Book this trip', () => plannerSend('Book this trip: find me the flights.'), 'is-primary'));
  actions.appendChild(plAction('Plan the days', () => plannerSend(`Make me a day-by-day itinerary for this trip: ${card.stops.map((s) => `${s.name}, ${s.nights} nights`).join('; ')}.`)));
  actions.appendChild(plAction('Live flight prices', () => runAction({ spec: HELPER_ACTIONS.book_flights, place: { name: card.stops[0].name } })));
  inner.append(actions, plNode('p', 'pl-note', 'Flights are cached fares or estimates; stay, food and transport are typical daily costs. The live price is one click away in Book flights.'));
  box.appendChild(inner);
  return box;
}

/* ---------- the app's real searches in the chat: hotels, restaurants, live flights, meeting half way ---------- */

const plStars = (n) => (n ? `${n}-star` : '');
const plDay = (iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', opts);
};
const plRating = (r, n) => (r ? `★ ${r}${n ? ` (${Number(n).toLocaleString('en-GB')})` : ''}` : '');
function plLink(label, href, kind = '') {
  const a = plNode('a', `pl-act ${kind}`.trim(), label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}
function plMoney(value, currency) {
  if (!Number.isFinite(value)) return '—';
  try { return value.toLocaleString('en-GB', { style: 'currency', currency: currency || 'EUR', maximumFractionDigits: 0 }); } catch (e) { return plEuro(value); }
}


/* ---------- putting a hotel or a restaurant from the chat into a saved itinerary ---------- */

// The person's saved itineraries, the ones that stop in this city first
function plSavedItineraries(city) {
  const want = String(city || '').trim().toLowerCase();
  const all = Object.values(itinAll()).filter((d) => d && Array.isArray(d.days) && d.days.length)
    .sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
  const fits = all.filter((d) => d.days.some((day) => itinTown(day.stop).toLowerCase() === want));
  return { fits, all, list: fits.length ? fits : all };
}

function plSelect(label, options, value) {
  const wrap = plNode('label', 'pl-add-field');
  wrap.appendChild(plNode('span', '', label));
  const select = plNode('select', 'pl-sel');
  options.forEach(([val, text]) => { const o = plNode('option', '', text); o.value = val; if (String(val) === String(value)) o.selected = true; select.appendChild(o); });
  wrap.appendChild(select);
  return { wrap, select };
}

/* Returns { button, panel }. `kind` is 'hotel' or 'food'; `make(doc, choice)` returns the changed itinerary, or null when it does not fit
   (the day is full, the restaurant is already there). choice: { day, stop, meal }. */
function plAddToItinerary(kind, city, make) {
  const button = plNode('button', 'pl-act is-small pl-add-btn', kind === 'hotel' ? 'Add as my hotel' : 'Add to a day');
  button.type = 'button';
  button.setAttribute('aria-expanded', 'false');
  const panel = plNode('div', 'pl-add-panel');
  panel.hidden = true;
  const draw = () => {
    panel.replaceChildren();
    const { fits, list } = plSavedItineraries(city);
    if (!list.length) {
      panel.appendChild(plNode('p', 'pl-add-note', `You have no saved itinerary yet. Ask me for an itinerary for ${city}, press Save to My trips on it, then come back here.`));
      return;
    }
    const itin = plSelect('Itinerary', list.map((d) => [d.id, d.title || 'Itinerary']), list[0].id);
    const rest = plNode('div', 'pl-add-rest');
    const result = plNode('p', 'pl-add-note');
    const paintRest = () => {
      const doc = itinGet(itin.select.value);
      rest.replaceChildren();
      if (!doc) return;
      const here = (i) => itinTown(doc.days[i].stop).toLowerCase() === String(city).toLowerCase();
      if (kind === 'hotel') {
        const stops = itinStopsOf(doc);
        const first = stops.find((g) => itinTown(g.stop).toLowerCase() === String(city).toLowerCase()) || stops[0];
        rest.appendChild(plSelect('Stay in', stops.map((g) => [g.stop, `${itinTown(g.stop)}${g.days.length ? ` · ${g.days.length} ${g.days.length === 1 ? 'day' : 'days'}` : ''}`]), first.stop).wrap);
      } else {
        const options = doc.days.map((d, i) => [i, itinDayName(doc, i)]);
        const firstDay = doc.days.findIndex((d, i) => here(i));
        rest.appendChild(plSelect('Day', options, firstDay < 0 ? 0 : firstDay).wrap);
        rest.appendChild(plSelect('Meal', [['dinner', 'Dinner'], ['lunch', 'Lunch'], ['breakfast', 'Breakfast'], ['', 'Just a place to eat']], 'dinner').wrap);
      }
      if (!fits.length) rest.appendChild(plNode('p', 'pl-add-note', `None of your saved itineraries stops in ${city}; you can still add it to one.`));
    };
    itin.select.addEventListener('change', paintRest);
    const go = plAction('Add', () => {
      const doc = itinGet(itin.select.value);
      if (!doc) return;
      const selects = [...rest.querySelectorAll('select')];
      const choice = kind === 'hotel' ? { stop: selects[0].value } : { day: Number(selects[0].value), meal: selects[1].value };
      const next = make(doc, choice);
      if (!next) { result.textContent = kind === 'hotel' ? 'That did not fit in this itinerary.' : 'That day is full, or this place is already in it. Pick another day.'; result.className = 'pl-add-note is-bad'; return; }
      const saved = itinPut(next);
      panel.replaceChildren(plNode('p', 'pl-add-note is-good', kind === 'hotel' ? `Saved as your hotel in ${itinTown(choice.stop)}, in ${saved.title || 'your itinerary'}.` : `Added to ${saved.title || 'your itinerary'}, ${itinDayName(saved, choice.day)}.`),
        plAction('Open the itinerary', () => { go(`itinerary/${encodeURIComponent(saved.id)}`); }));
      button.textContent = kind === 'hotel' ? 'Added as my hotel' : 'Added';
    }, 'is-primary');
    const cancel = plAction('Cancel', () => { panel.hidden = true; button.setAttribute('aria-expanded', 'false'); });
    const actions = plNode('div', 'pl-add-actions');
    actions.append(go, cancel);
    panel.append(itin.wrap, rest, actions, result);
    paintRest();
  };
  button.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) draw();
  });
  return { button, panel };
}

function plHotels(card) {
  const box = plNode('section', 'pl-card pl-hotels');
  box.appendChild(plCardHead(`Hotels in ${card.city}${card.near ? `, near ${card.near}` : ''}`,
    `${plDay(card.check_in)} – ${plDay(card.check_out)} · ${card.nights} ${card.nights === 1 ? 'night' : 'nights'} · one room, ${card.adults} ${card.adults === 1 ? 'adult' : 'adults'} · Google's prices`));
  const list = plNode('ul', 'pl-hotel-grid');
  card.items.forEach((h) => {
    const li = plNode('li', 'pl-hotel');
    const pic = plNode('div', 'pl-hotel-pic');
    if (h.images && h.images[0]) pic.style.backgroundImage = `url("${h.images[0]}")`;
    else pic.classList.add('is-none');
    if (h.images && h.images.length > 1) pic.appendChild(plNode('span', 'pl-fig-count', `${h.images.length} photos`));
    if (h.stars) pic.appendChild(plNode('span', 'pl-hotel-stars', plStars(h.stars)));
    const body = plNode('div', 'pl-hotel-body');
    body.appendChild(plNode('strong', 'pl-hotel-name', h.name));
    const facts = [plRating(h.rating, h.reviews), h.location_rating ? `Location ${h.location_rating}/5` : ''].filter(Boolean).join(' · ');
    if (facts) body.appendChild(plNode('small', 'pl-hotel-facts', facts));
    const near = h.nearby && h.nearby[0];
    if (near) body.appendChild(plNode('small', 'pl-hotel-near', typeof near === 'string' ? near : [near.name, near.trip].filter(Boolean).join(', ')));
    const price = plNode('div', 'pl-hotel-price');
    price.append(plNode('strong', '', h.per_night ? plMoney(h.per_night, card.currency) : 'No price'), plNode('small', '', h.per_night ? `a night${h.total ? ` · ${plMoney(h.total, card.currency)} in all` : ''}` : 'for these dates'));
    body.appendChild(price);
    const links = plNode('div', 'pl-hotel-links');
    if (h.maps_url) links.appendChild(plLink('Reviews', h.maps_url, 'is-small'));
    if (h.website) links.appendChild(plLink('Website', h.website, 'is-small'));
    const addHotel = plAddToItinerary('hotel', card.city, (doc, choice) => itinSetHotel(doc, choice.stop, itinHotelFromResult({ ...h, currency: card.currency }, { adults: card.adults, fetched_at: card.fetched_at })));
    links.appendChild(addHotel.button);
    body.appendChild(links);
    li.append(pic, body, addHotel.panel);
    if (h.images && h.images.length) plPeekWire(li, { key: `hotel|${h.name}`, name: h.name, town: card.city, when: [plStars(h.stars), plRating(h.rating, h.reviews)].filter(Boolean).join(' · '), area: '', note: near ? (typeof near === 'string' ? near : near.name || '') : '', images: h.images, source: 'Pictures from Google Hotels' });
    list.appendChild(li);
  });
  box.appendChild(list);
  const foot = plNode('div', 'pl-actions');
  if (card.google_url) foot.appendChild(plLink('All hotels on Google', card.google_url));
  box.append(foot, plNode('p', 'pl-note', `Google's prices when looked up (${plDay((card.fetched_at || '').slice(0, 10), { day: 'numeric', month: 'short' })}); check them where you book. Point at a hotel to see its pictures.`));
  return box;
}

function plRestaurants(card) {
  const box = plNode('section', 'pl-card pl-food');
  box.appendChild(plCardHead(`${card.what ? card.what.charAt(0).toUpperCase() + card.what.slice(1) : 'Places to eat'} in ${card.city}${card.near ? `, near ${card.near}` : ''}`, 'From Google Maps'));
  const list = plNode('ul', 'pl-itin-places pl-food-list');
  card.items.forEach((r) => {
    const row = plNode('li', 'pl-it-place pl-food-row');
    const text = plNode('div', 'pl-it-text');
    text.append(plNode('span', 'pl-it-when', [r.category, r.price].filter(Boolean).join(' · ')), plNode('strong', 'pl-it-name', r.name));
    const sub = [plRating(r.rating, r.reviews), r.snippet || r.address].filter(Boolean).join(' · ');
    if (sub) text.appendChild(plNode('small', 'pl-it-sub', sub));
    const thumb = plNode('span', `pl-it-thumb${r.photo ? '' : ' is-icon'}`);
    if (r.photo) thumb.style.backgroundImage = `url("${r.photo}")`;
    else thumb.innerHTML = PL_KIND_ICON.food;
    const go = r.maps_url ? plLink('Maps', r.maps_url, 'is-small') : plNode('span');
    const add = plAddToItinerary('food', card.city, (doc, choice) => {
      const fields = itinFoodFromResult(r, { fetched_at: card.fetched_at });
      if (doc.days[choice.day] && doc.days[choice.day].items.some((i) => i.name.toLowerCase() === fields.name.toLowerCase())) return null;
      return itinAddItem(doc, choice.day, { kind: 'food', ...fields, meal: choice.meal || undefined, when: choice.meal ? ITIN_MEAL_WHEN[choice.meal] : undefined, url: r.maps_url, source: 'manual' });
    });
    const side = plNode('div', 'pl-food-side');
    side.append(go, add.button);
    row.append(text, thumb, side, add.panel);
    if (r.photo) plPeekWire(row, { key: `food|${r.name}`, name: r.name, town: card.city, when: [r.category, r.price].filter(Boolean).join(' · '), area: r.address, note: r.snippet, images: [r.photo], source: 'Picture from Google Maps' });
    list.appendChild(row);
  });
  box.append(list, plNode('p', 'pl-note', 'Names, ratings and prices exactly as Google gave them. Add to a day puts one in a saved itinerary.'));
  return box;
}

const plClock = (minutes) => {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const plLength = (minutes) => `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;

function plFlights(card) {
  const box = plNode('section', 'pl-card pl-flights');
  box.appendChild(plCardHead(`${card.origin} → ${card.destination}`,
    `${plDay(card.depart)}${card['return'] ? ` – ${plDay(card['return'])} · round trip` : ' · one way'} · one adult · live from Google Flights`));
  const ins = card.insights;
  if (ins && ins.level) box.appendChild(plNode('p', `pl-assumed is-${ins.level}`, `Google says prices are ${ins.level} for these dates${ins.typical_low && ins.typical_high ? ` (usually €${ins.typical_low}–€${ins.typical_high})` : ''}.`));
  const cheapest = Math.min(...card.options.map((o) => o.price));
  const fastest = Math.min(...card.options.map((o) => o.minutes));
  const list = plNode('ul', 'pl-flight-list');
  card.options.forEach((o) => {
    const li = plNode('li', 'pl-flight');
    const times = plNode('div', 'pl-flight-times');
    const extra = Math.floor(o.arrive / 1440) - Math.floor(o.depart / 1440);
    times.append(plNode('strong', '', `${plClock(o.depart)} → ${plClock(o.arrive)}${extra > 0 ? ` +${extra}` : ''}`), plNode('small', '', o.carrier));
    const route = plNode('div', 'pl-flight-route');
    route.append(plNode('span', '', plLength(o.minutes)), plNode('small', '', o.stops ? `${o.stops} ${o.stops === 1 ? 'stop' : 'stops'}${o.hubs && o.hubs.length ? ` · ${o.hubs.join(', ')}` : ''}` : 'Direct'));
    const tags = plNode('div', 'pl-chips');
    if (o.price === cheapest) tags.appendChild(plChip('Cheapest', 'free'));
    if (o.minutes === fastest) tags.appendChild(plChip('Fastest', 'electronic'));
    const price = plNode('div', 'pl-flight-price');
    price.append(plNode('strong', '', plEuro(o.price)), o.google_url ? plLink('Book', o.google_url, 'is-small is-primary') : plNode('span'));
    li.append(times, route, tags, price);
    list.appendChild(li);
  });
  box.append(list, plNode('p', 'pl-note', 'Live prices for one adult when looked up; they change quickly. Book opens the flight on Google Flights.'));
  box.appendChild(plGoBookFlights(card));
  return box;
}

function plMeet(card) {
  const box = plNode('section', 'pl-card pl-meet');
  box.appendChild(plCardHead('Where you could meet', `${card.nights} nights · ${card.travellers.map((t) => `${t.name} from ${t.origin}`).join(', ')} · fairest first, per person, everything included`));
  if (card.assumed) box.appendChild(plNode('p', 'pl-assumed', card.assumed));
  const top = Math.max(...card.items.flatMap((i) => i.people.map((p) => p.total_eur)));
  const list = plNode('ul', 'pl-meet-list');
  card.items.forEach((item, k) => {
    const li = plNode('li', `pl-meet-place${k === 0 ? ' is-best' : ''}`);
    const head = plNode('div', 'pl-meet-head');
    const pic = plNode('div', 'pl-meet-pic');
    if (typeof loadPhoto === 'function') loadPhoto(item.wiki).then((url) => { if (url) pic.style.backgroundImage = `url("${url}")`; });
    const name = plNode('div', 'pl-cmp-name');
    name.append(plNode('strong', '', item.name), plNode('small', '', `${item.country}${k === 0 ? ' · fairest' : ''} · ${item.spread_eur ? `${plEuro(item.spread_eur)} apart` : 'same for everyone'}`));
    head.append(pic, name, plAction('Plan the days', () => plannerSend(`Make me an itinerary for ${item.name}, ${card.nights} nights.`), 'is-small'));
    const people = plNode('ul', 'pl-meet-people');
    item.people.forEach((p) => {
      const row = plNode('li');
      const bar = plNode('span', 'pl-cmp-bar');
      const fill = plNode('i');
      fill.style.width = `${Math.max(4, Math.round((p.total_eur / top) * 100))}%`;
      bar.appendChild(fill);
      row.append(plNode('span', 'pl-meet-who', `${p.name} · ${p.origin}`), bar, plNode('strong', '', plEuro(p.total_eur)));
      people.appendChild(row);
    });
    li.append(head, people);
    list.appendChild(li);
  });
  box.append(list, plNode('p', 'pl-note', 'Each person: flights from their own city plus stay, food and transport. Cached fares and estimates, not live.'));
  return box;
}

function plActionsCard(card) {
  const box = plNode('div', 'pl-card pl-app-actions');
  card.items.forEach((a) => {
    const spec = typeof HELPER_ACTIONS !== 'undefined' && Object.values(HELPER_ACTIONS).find((x) => x.hash === a.hash);
    box.appendChild(plAction(a.place && spec && spec.to ? `${spec.to} ${a.place}` : a.label, () => {
      if (spec && a.place && typeof runAction === 'function') runAction({ spec, place: { name: a.place } });
      else go(a.hash);
    }));
  });
  return box;
}

/* ---------- registering the cards ---------- */

PLANNER_CARDS.push('itinerary', 'compare', 'hotels', 'restaurants', 'flights', 'meet', 'actions', 'climate', 'climate_picks', 'itin_edit');
PLANNER_NEEDS.itinerary = (c) => c.doc && Array.isArray(c.doc.days) && c.doc.days.length > 0 && Array.isArray(c.stops) && c.stops.length > 0;
PLANNER_NEEDS.compare = (c) => Array.isArray(c.items) && c.items.length >= 2 && c.items.every((t) => t && Array.isArray(t.stops) && t.stops.length && t.cost && Array.isArray(t.cost.lines));
PLANNER_DRAW.itinerary = plItinerary;
PLANNER_DRAW.compare = plCompare;
PLANNER_DRAW.photos = plPhotosCard;
PLANNER_DRAW.trip = plTripCard;
PLANNER_NEEDS.hotels = (c) => Array.isArray(c.items) && c.items.length > 0;
PLANNER_NEEDS.restaurants = (c) => Array.isArray(c.items) && c.items.length > 0;
PLANNER_NEEDS.flights = (c) => Array.isArray(c.options) && c.options.length > 0;
PLANNER_NEEDS.meet = (c) => Array.isArray(c.items) && c.items.length > 0 && Array.isArray(c.travellers);
PLANNER_NEEDS.actions = (c) => Array.isArray(c.items) && c.items.length > 0;
PLANNER_DRAW.hotels = plHotels;
PLANNER_DRAW.restaurants = plRestaurants;
PLANNER_DRAW.flights = plFlights;
PLANNER_DRAW.meet = plMeet;
PLANNER_DRAW.actions = plActionsCard;

/* ---------- the best flights and dates over a stretch of time (the app's Dynamic dates, in the chat) ---------- */

function plFlightDates(card) {
  const box = plNode('section', 'pl-card pl-flights pl-flight-dates');
  const people = new Set(card.items.flatMap((i) => i.per_person.map((p) => p.origin))).size;
  box.appendChild(plCardHead('Best dates to fly',
    `${plDay(card.from)} – ${plDay(card.to)} · ${card.nights} ${card.nights === 1 ? 'night' : 'nights'}${card.weekend ? ' · with a weekend' : ''} · per person, round trip · live from Google Flights`));
  const list = plNode('ul', 'pl-flight-list');
  card.items.forEach((item, k) => {
    item.per_person.forEach((r, j) => {
      const li = plNode('li', 'pl-flight');
      const where = plNode('div', 'pl-flight-times');
      where.append(plNode('strong', '', j === 0 ? item.destination : ''), plNode('small', '', people > 1 ? `from ${r.origin}` : item.country));
      const when = plNode('div', 'pl-flight-route');
      when.append(plNode('span', '', `${plDay(r.depart)} – ${plDay(r['return'])}`),
        plNode('small', '', `${r.carrier} · ${r.stops ? `${r.stops} ${r.stops === 1 ? 'stop' : 'stops'}` : 'Direct'} · ${plLength(r.minutes)}`));
      const tags = plNode('div', 'pl-chips');
      if (k === 0 && j === 0) tags.appendChild(plChip('Cheapest', 'free'));
      const price = plNode('div', 'pl-flight-price');
      price.append(plNode('strong', '', plEuro(r.price)), r.google_url ? plLink('Book', r.google_url, 'is-small is-primary') : plNode('span'));
      li.append(where, when, tags, price);
      list.appendChild(li);
    });
  });
  const pairNote = card.checked_pairs === 1 ? 'The best flights for the trip\'s dates.' : `The best of ${card.checked_pairs} date pairs checked (of ${card.possible_pairs} that fit).`;
  box.append(list, plNode('p', 'pl-note', `${pairNote} Live prices change quickly; Book opens the flight on Google Flights.`));
  box.appendChild(plGoBookFlights(card));
  return box;
}

/* "Go to book flights" under the flights the AI found: Book flights opens with the same people, place and dates, and searches */
function plGoBookFlights(card) {
  const b = card.book || {};
  const first = card.items && card.items[0];
  const trip = typeof plannerLatestTrip === 'function' ? plannerLatestTrip() : null;
  const button = plAction('', () => {
    const travellers = trip && trip.travellers && trip.travellers.length
      ? trip.travellers.map((t) => ({ name: t.name, origin: t.origin }))
      : (b.origins && b.origins.length ? b.origins : [...new Set((first ? first.per_person : []).map((r) => r.origin))]).map((origin, i) => ({ name: i === 0 ? 'You' : `Traveller ${i + 1}`, origin }));
    const stops = b.places && b.places.length ? b.places : (card.destination ? [card.destination] : first ? [first.destination] : []);
    const range = b.depart ? { from: b.depart, to: b['return'] || '' } : (card.depart ? { from: card.depart, to: card['return'] || '' } : null);
    openBookFlights({ travellers, stops, range });
  }, 'is-primary pl-go-book');
  button.innerHTML = '<span>Go to book flights</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>';
  const row = plNode('div', 'pl-go-row');
  row.appendChild(button);
  return row;
}
PLANNER_CARDS.push('flight_dates');
PLANNER_NEEDS.flight_dates = (c) => Array.isArray(c.items) && c.items.length > 0 && c.items.every((i) => Array.isArray(i.per_person) && i.per_person.length);
PLANNER_DRAW.flight_dates = plFlightDates;

/* ---------- where you could go: a ranked list, a photo, the price and the way in on each row ---------- */

function plDestinations(card) {
  const box = plNode('section', 'pl-card pl-dest');
  const people = `${card.travellers} ${card.travellers === 1 ? 'traveller' : 'travellers'}`;
  box.appendChild(plCardHead('Where you could go', `${card.nights} nights · ${people} · euros per person · cached fares and estimates, not live`));
  const items = card.items || [];
  const cheapest = items.reduce((m, i) => (Number.isFinite(i.avg_pp_eur) && (m === null || i.avg_pp_eur < m) ? i.avg_pp_eur : m), null);
  const list = plNode('ol', 'pl-tiles');
  items.forEach((item, k) => {
    const row = plNode('li', 'pl-tile');
    const cover = plThumb(item.wiki);
    cover.classList.add('pl-cover');
    cover.appendChild(plNode('span', 'pl-rank', String(k + 1)));
    const body = plNode('div', 'pl-tile-body');
    const who = plNode('div', 'pl-who-row');
    const name = plNode('strong', '', item.name);
    if (cheapest !== null && item.avg_pp_eur === cheapest && items.length > 1) name.appendChild(plNode('span', 'pl-best', 'Cheapest'));
    who.append(name, plNode('small', '', item.country));
    const chips = plNode('div', 'pl-chips');
    chips.append(plChip(item.visa_label || 'No visa data', item.visa), costChip(item.basis === 'cached' ? 'cached' : 'estimate'));
    body.append(who, chips);
    const side = plNode('div', 'pl-tile-side');
    const price = plNode('div', 'pl-price');
    price.append(plNode('strong', '', plEuro(item.avg_pp_eur)), plNode('small', '', item.worst_pp_eur > item.avg_pp_eur ? `per person, up to ${plEuro(item.worst_pp_eur)}` : 'per person'));
    side.append(price, plAction('Plan this', () => plannerSend(`I like ${item.name}. Let's plan it.`), 'is-primary'));
    row.append(cover, body, side);
    list.appendChild(row);
  });
  box.appendChild(list);
  return box;
}
PLANNER_DRAW.destinations = plDestinations;

/* ---------- typical weather: twelve months at a glance, and places that fit a month ---------- */

const PL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function plClimate(card) {
  const box = plNode('section', 'pl-card pl-clim');
  box.appendChild(plCardHead(`${card.place} through the year`, `Typical weather, not a forecast · ${card.source || 'NASA climate averages'}`));
  const lows = card.months.map((m) => m.low);
  const highs = card.months.map((m) => m.high);
  const lo = Math.floor(Math.min(...lows)) - 2;
  const hi = Math.ceil(Math.max(...highs)) + 2;
  const rainMax = Math.max(1, ...card.months.map((m) => m.rain_mm));
  const pct = (t) => `${Math.round(((t - lo) / (hi - lo)) * 100)}%`;
  const detail = plNode('p', 'pl-clim-detail');
  const chart = plNode('div', 'pl-clim-chart');
  const cols = [];
  const pick = (k) => {
    const m = card.months[k];
    cols.forEach((c, i) => c.classList.toggle('is-on', i === k));
    detail.replaceChildren(plNode('strong', '', PL_MONTHS[k]), document.createTextNode(` · usually ${deg(dayAvg(m))} on an average day, about ${m.rain_mm} mm of rain`));
  };
  card.months.forEach((m, k) => {
    const col = plNode('button', 'pl-clim-col');
    col.type = 'button';
    col.setAttribute('aria-label', `${PL_MONTHS[k]}: ${dayAvg(m)} degrees on an average day, ${m.rain_mm} millimetres of rain`);
    const track = plNode('span', 'pl-clim-track');
    const range = plNode('span', 'pl-clim-range');
    range.style.bottom = pct(m.low);
    range.style.height = `${Math.max(4, ((m.high - m.low) / (hi - lo)) * 100)}%`;
    track.appendChild(range);
    const rain = plNode('span', 'pl-clim-rain');
    rain.style.height = `${Math.max(2, Math.round((m.rain_mm / rainMax) * 100))}%`;
    col.append(track, plNode('span', 'pl-clim-m', PL_MONTHS[k].slice(0, 1)), plNode('span', 'pl-clim-rainwrap'));
    col.lastChild.appendChild(rain);
    col.addEventListener('click', () => pick(k));
    col.addEventListener('mouseenter', () => pick(k));
    cols.push(col);
    chart.appendChild(col);
  });
  box.append(chart, detail, plNode('p', 'pl-note', `Orange bars run from the coolest to the warmest it usually gets; blue bars are the rain that usually falls in the month (up to ${rainMax} mm here). Press a month to read it. ${card.fetched ? `Looked up ${card.fetched}.` : ''}`));
  const now = Number.isInteger(card.month) && card.month >= 1 && card.month <= 12 ? card.month - 1 : card.months.indexOf(card.months.reduce((a, b) => (b.high > a.high ? b : a)));
  pick(now);
  return box;
}

function plClimatePicks(card) {
  const box = plNode('section', 'pl-card pl-dest pl-clim-picks');
  box.appendChild(plCardHead(`${card.month_name}${card.what ? `: ${card.what}` : ''}`, `Typical weather, not a forecast · ${card.source || 'NASA climate averages'}${card.left_out ? ` · ${card.left_out} places had no data` : ''}`));
  const list = plNode('ol', 'pl-tiles');
  (card.items || []).forEach((item, k) => {
    const row = plNode('li', 'pl-tile');
    const cover = plThumb(item.wiki);
    cover.classList.add('pl-cover');
    cover.appendChild(plNode('span', 'pl-rank', String(k + 1)));
    const body = plNode('div', 'pl-tile-body');
    const who = plNode('div', 'pl-who-row');
    who.append(plNode('strong', '', item.name), plNode('small', '', item.country));
    const chips = plNode('div', 'pl-chips');
    chips.append(plNode('span', 'pl-chip is-rain', `${item.rain_mm} mm rain`));
    body.append(who, chips);
    const side = plNode('div', 'pl-tile-side');
    const temp = plNode('div', 'pl-price');
    temp.append(plNode('strong', '', deg(dayAvg(item))), plNode('small', '', 'on an average day'));
    side.append(temp, plAction('Price it', () => plannerSend(`How much would ${item.name} cost?`), 'is-primary'));
    row.append(cover, body, side);
    list.appendChild(row);
  });
  box.appendChild(list);
  return box;
}

/* ---------- a change to a saved itinerary, proposed in the chat ---------- */

const plEditUndo = new Map();       // card uid -> { before, appliedRev }: kept for this visit only

// Makes the card's operations in the saved itinerary, but only if nothing changed since they were proposed. Returns true when made.
function plEditApply(card, atOnce = false) {
  const doc = itinGet(card.id);
  if (!doc) { card.status = 'gone'; return false; }
  if ((doc.rev || 0) !== card.rev) { card.status = 'stale'; return false; }
  const result = itinAiApply(doc, card.ops);
  if (result.doc === doc) { card.status = 'stale'; return false; }
  const saved = itinPut(result.doc, itinMemory.has(card.id));
  card.uid = card.uid || `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  plEditUndo.set(card.uid, { before: doc, appliedRev: saved.rev });
  card.status = atOnce ? 'applied-now' : 'applied';
  card.skipped = result.skipped;
  return true;
}

function plEditUndoNow(card) {
  const undo = card.uid && plEditUndo.get(card.uid);
  const now = itinGet(card.id);
  if (undo && now && (now.rev || 0) === undo.appliedRev) {
    itinPut({ ...undo.before, rev: now.rev }, itinMemory.has(card.id));       // the number only goes up, so nothing old looks current
    plEditUndo.delete(card.uid);
    card.status = 'undone';
  } else {
    card.status = 'stale';
  }
}

function plEdit(card) {
  const box = plNode('section', 'pl-card pl-edit');
  box.appendChild(plCardHead(card.summary || 'A change to your itinerary', `Your itinerary “${card.title}”`));
  const doc = itinGet(card.id);
  const list = plNode('ul', 'pl-edit-ops');
  card.ops.forEach((op) => {
    if (typeof ipChatOp === 'function') { list.appendChild(ipChatOp(op, doc)); return; }
    list.appendChild(plNode('li', 'pl-edit-op', `${op.op} ${op.name || (op.item && op.item.name) || ''}`));
  });
  box.appendChild(list);
  const refresh = () => { plannerKeep(); plannerRender('keep'); };
  const actions = plNode('div', 'pl-actions');
  const note = (text) => box.appendChild(plNode('p', 'pl-edit-note', text));
  const open = () => actions.appendChild(plAction('Open the itinerary', () => go(`itinerary/${encodeURIComponent(card.id)}`)));
  const status = card.status || 'pending';
  if (status === 'pending') {
    actions.append(plAction('Accept', () => { plEditApply(card); refresh(); }, 'is-primary'), plAction('Not now', () => { card.status = 'declined'; refresh(); }));
  } else if (status === 'applied' || status === 'applied-now') {
    note(`${status === 'applied-now' ? 'A small change, so I made it at once.' : 'Done.'}${card.skipped ? ` ${card.skipped === 1 ? 'One change' : `${card.skipped} changes`} no longer fit, so I left ${card.skipped === 1 ? 'it' : 'them'} out.` : ''}`);
    if (card.uid && plEditUndo.has(card.uid)) actions.appendChild(plAction('Undo', () => { plEditUndoNow(card); refresh(); }));
    open();
  } else if (status === 'declined') {
    note('Left as it was.');
  } else if (status === 'undone') {
    note('Undone: your itinerary is as it was.');
    open();
  } else if (status === 'gone') {
    note('That itinerary is no longer saved on this device.');
  } else {
    note('Your itinerary changed after I suggested this, so I did not make it. Ask me again and I will take a fresh look.');
  }
  if (actions.childNodes.length) box.appendChild(actions);
  return box;
}

PLANNER_NEEDS.climate = (c) => Array.isArray(c.months) && c.months.length === 12 && c.months.every((m) => m && Number.isFinite(m.high) && Number.isFinite(m.low) && Number.isFinite(m.rain_mm));
PLANNER_NEEDS.climate_picks = (c) => Array.isArray(c.items) && c.items.length > 0;
PLANNER_NEEDS.itin_edit = (c) => typeof c.id === 'string' && Array.isArray(c.ops) && c.ops.length > 0 && Number.isFinite(c.rev);
PLANNER_DRAW.climate = plClimate;
PLANNER_DRAW.climate_picks = plClimatePicks;
PLANNER_DRAW.itin_edit = plEdit;

/* ---------- several cities' usual weather side by side ---------- */

function plClimateCompare(card) {
  const box = plNode('section', 'pl-card pl-clim-compare');
  box.appendChild(plCardHead(`Weather in ${card.month_names.join(' and ')}`, `Typical weather, not a forecast · ${card.source || 'NASA climate averages'}`));
  const table = plNode('table', 'pl-clim-table');
  const head = plNode('tr');
  head.appendChild(plNode('th', '', ''));
  card.month_names.forEach((m) => head.appendChild(plNode('th', '', card.month_names.length > 4 ? m.slice(0, 3) : m)));
  table.appendChild(head);
  // the warmest daytime high of each month is marked
  const best = card.months.map((_, k) => Math.max(...card.items.map((i) => dayAvg(i.months[k]))));
  card.items.forEach((item) => {
    const row = plNode('tr');
    const name = plNode('th', '');
    name.append(plNode('strong', '', item.name), plNode('small', '', item.country));
    row.appendChild(name);
    item.months.forEach((m, k) => {
      const cell = plNode('td', dayAvg(m) === best[k] ? 'is-warmest' : '');
      cell.append(plNode('strong', '', deg(dayAvg(m))), plNode('small', '', `average day · ${m.rain_mm} mm`));
      row.appendChild(cell);
    });
    table.appendChild(row);
  });
  const wrap = plNode('div', 'pl-clim-scroll');
  wrap.appendChild(table);
  box.appendChild(wrap);
  return box;
}

PLANNER_CARDS.push('climate_compare');
PLANNER_NEEDS.climate_compare = (c) => Array.isArray(c.items) && c.items.length > 0 && Array.isArray(c.months) && c.items.every((i) => Array.isArray(i.months) && i.months.length === c.months.length);
PLANNER_DRAW.climate_compare = plClimateCompare;

/* "Save it" / "book it" said to the AI: done when the answer arrived (planner.js); the card is the receipt with a way back to it */
function plTripNext(card) {
  const box = plNode('section', 'pl-card pl-next');
  if (card.action === 'save') {
    box.append(plNode('p', 'pl-note', 'Saved in My trips: book it whenever you are ready.'), plAction('Open My trips', () => go('review/trips'), 'is-primary'));
  }
  return box;
}
PLANNER_CARDS.push('trip_next');
PLANNER_NEEDS.trip_next = (c) => c.action === 'save';
PLANNER_DRAW.trip_next = plTripNext;

/* ---------- research: what people usually do (from the model's web searches), and a travel day compared ---------- */

const PL_VERDICT = { 'worth it': 'free', 'only with more nights': 'electronic', skip: 'visa' };

function plSourceLink(source) {
  const a = plNode('a', 'pl-source', source.site || source.title);
  a.href = source.url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = source.title || source.url;
  return a;
}

function plResearch(card) {
  const box = plNode('section', 'pl-card pl-research');
  const from = card.basis === 'web' ? `From ${card.sources.length} ${card.sources.length === 1 ? 'page' : 'pages'}: travel guides, blogs and forums` : 'From general knowledge';
  box.appendChild(plCardHead(`What travellers do in ${card.place}`, from));
  if (card.stay) {
    const stay = plNode('div', 'pl-rs-stay');
    stay.append(plNode('small', '', 'How long people stay'), plNode('strong', '', card.stay.days));
    if (card.stay.why) stay.appendChild(plNode('p', '', card.stay.why));
    box.appendChild(stay);
  }
  if (card.route) {
    const route = plNode('div', 'pl-rs-route');
    route.appendChild(plNode('small', '', 'The classic route'));
    const line = plNode('div', 'pl-rs-line');
    card.route.split(/\s*(?:→|->|>)\s*/).filter(Boolean).forEach((stop, i) => {
      if (i) line.appendChild(plNode('span', 'pl-rs-arrow', '→'));
      line.appendChild(plNode('span', 'pl-rs-stop', stop));
    });
    route.appendChild(line);
    box.appendChild(route);
  }
  if (card.findings && card.findings.length) {
    const list = plNode('ul', 'pl-rs-findings');
    card.findings.forEach((f) => {
      const li = plNode('li');
      if (f.title) li.appendChild(plNode('strong', '', f.title));
      li.appendChild(plNode('p', '', f.text));
      if (f.source) li.appendChild(plSourceLink(f.source));
      list.appendChild(li);
    });
    box.appendChild(list);
  }
  if (card.nearby && card.nearby.length) {
    const near = plNode('div', 'pl-rs-near');
    near.appendChild(plNode('small', '', 'Close by'));
    const list = plNode('ul');
    card.nearby.forEach((n) => {
      const li = plNode('li');
      const head = plNode('div', 'pl-rs-near-head');
      head.append(plNode('strong', '', n.name), plChip(n.kind, 'electronic'));
      if (n.how) head.appendChild(plNode('span', 'pl-rs-how', n.how));
      li.appendChild(head);
      if (n.why) li.appendChild(plNode('p', '', n.why));
      list.appendChild(li);
    });
    near.appendChild(list);
    box.appendChild(near);
  }
  if (card.add_city) {
    const add = plNode('div', 'pl-rs-add');
    const head = plNode('div', 'pl-rs-near-head');
    head.append(plNode('strong', '', `Adding ${card.add_city.city}?`), plChip(card.add_city.verdict, PL_VERDICT[card.add_city.verdict] || 'electronic'));
    add.appendChild(head);
    if (card.add_city.why) add.appendChild(plNode('p', '', card.add_city.why));
    box.appendChild(add);
  }
  const linked = new Set((card.findings || []).filter((f) => f.source).map((f) => f.source.url));
  const more = (card.sources || []).filter((s) => !linked.has(s.url));
  if (more.length) {
    const foot = plNode('div', 'pl-rs-sources');
    foot.appendChild(plNode('small', '', 'Also read'));
    more.forEach((s) => foot.appendChild(plSourceLink(s)));
    box.appendChild(foot);
  }
  return box;
}

function plLegs(card) {
  const box = plNode('section', 'pl-card pl-flights pl-legs');
  box.appendChild(plCardHead(`From ${card.origin}: the best way on`, `${plDay(card.day)} · one way · one adult · live from Google Flights`));
  const list = plNode('ul', 'pl-legs-list');
  card.items.forEach((item) => {
    const li = plNode('li', `pl-leg${item.best ? ' is-best' : ''}`);
    const name = plNode('div', 'pl-leg-name');
    name.append(plNode('strong', '', `→ ${item.name}`), plNode('small', '', [item.country, item.km ? plDistance(item.km) : ''].filter(Boolean).join(' · ')));
    if (item.note) name.appendChild(plNode('span', 'pl-leg-note', item.note));
    li.appendChild(name);
    if (!item.cheapest) {
      li.appendChild(plNode('p', 'pl-leg-none', 'No flights found that day'));
      list.appendChild(li);
      return;
    }
    const facts = plNode('div', 'pl-leg-facts');
    facts.append(
      plNode('span', '', `${plLength(item.cheapest.minutes)} · ${item.cheapest.carrier}${item.cheapest.stops ? ` · ${item.cheapest.stops} ${item.cheapest.stops === 1 ? 'stop' : 'stops'}` : ' · direct'}`),
      plNode('small', '', `${item.direct ? `${item.direct} direct` : 'no direct'} of ${item.options} found${item.fastest && item.fastest.minutes < item.cheapest.minutes ? ` · fastest ${plLength(item.fastest.minutes)} for ${plEuro(item.fastest.price)}` : ''}`));
    const tags = plNode('div', 'pl-chips');
    if (item.best) tags.appendChild(plChip('Best value', 'free'));
    const price = plNode('div', 'pl-flight-price');
    price.append(plNode('strong', '', plEuro(item.cheapest.price)), item.cheapest.google_url ? plLink('Book', item.cheapest.google_url, 'is-small is-primary') : plNode('span'));
    li.append(facts, tags, price);
    list.appendChild(li);
  });
  box.append(list, plNode('p', 'pl-note', 'The cheapest flight to each place that day. A ferry or a transfer in a note is extra. Prices change quickly.'));
  return box;
}

function plDistance(km) {
  return typeof dist === 'function' ? dist(km) : `${km} km`;
}

PLANNER_CARDS.push('research', 'legs');
PLANNER_NEEDS.research = (c) => typeof c.place === 'string' && Array.isArray(c.sources);
PLANNER_NEEDS.legs = (c) => Array.isArray(c.items) && c.items.length > 0 && c.items.some((i) => i && i.cheapest);
PLANNER_DRAW.research = plResearch;
PLANNER_DRAW.legs = plLegs;
