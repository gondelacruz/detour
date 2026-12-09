/* Dashboard: four kinds of card for the trips you can make from where you are.
   Prices sit on split-flap tiles that roll on every price check, the way the favourites board did.
   Fares come from the server (api.js). Only if the server cannot be reached are placeholder fares used (randomFares in ui.js). */

// The next holiday comes from the server's table of public holidays (GET /api/holidays), for the country of the place the person is in.
// This short list is only for when the server cannot be reached.
const DASH_HOLIDAYS = [
  { name: 'UAE National Day', date: '2026-12-02' },
  { name: 'Christmas', date: '2026-12-25' },
  { name: 'New Year', date: '2027-01-01' },
  { name: 'Easter', date: '2027-03-28' },
];

// country name -> the holidays the server gave ([{ name, date, estimated }]), or null while it is being asked
const dashHolidayCache = new Map();

// Asks the server for the holidays of the place's country once; true when something new arrived
async function dashLoadHolidays(place) {
  const country = place.country || place.name;
  if (dashHolidayCache.has(country)) return false;
  dashHolidayCache.set(country, null);
  try {
    const response = await fetch(`/api/holidays?country=${encodeURIComponent(country)}&months=12&limit=6`);
    const body = response.ok ? await response.json() : { holidays: [] };
    dashHolidayCache.set(country, (body.holidays || []).map((h) => ({ name: String(h.name), date: String(h.start), estimated: !!h.estimated })));
    return true;
  } catch (error) {
    dashHolidayCache.delete(country);             // the server could not be reached: the short list is used, and it is asked again next time
    return false;
  }
}

// How often the prices are checked again while the dashboard is open
const DASH_CHECK_MS = 60000;

// fares: origin name -> (city name -> fare). live: the price tiles on screen, so a check can roll them.
const dashState = { origin: null, ready: false, fares: new Map(), live: [], timer: null, editing: false };

function dashFares(origin) {
  const fromServer = apiFareCache.get(origin.name);
  if (fromServer) return fromServer.fares;
  if (!dashState.fares.has(origin.name)) dashState.fares.set(origin.name, randomFares(origin, CITIES));
  return dashState.fares.get(origin.name);
}

// The flight price to one city; 0 when there is none
function dashFlight(origin, city) {
  const fare = dashFares(origin).get(city.name);
  return fare ? fare.flight : 0;
}

// Kilometres between two points on the earth
function dashKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function dashIso(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The coming weekend: the next Saturday that is at least three days away, and the Sunday after it
function dashWeekend(today) {
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let days = (6 - day.getDay() + 7) % 7 || 7;
  if (days <= 2) days += 7;
  const from = new Date(day);
  from.setDate(day.getDate() + days);
  const to = new Date(from);
  to.setDate(from.getDate() + 1);
  return { from: dashIso(from), to: dashIso(to) };
}

function dashHoliday(today, place) {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const known = place ? dashHolidayCache.get(place.country || place.name) : null;
  const list = Array.isArray(known) ? known : DASH_HOLIDAYS;
  return list.find((h) => new Date(`${h.date}T00:00:00`) >= start) || null;
}

// The cheapest cities to fly to from an origin
function dashCheapest(origin, n) {
  const fares = dashFares(origin);
  const far = typeof DEST_MIN_KM === 'number' ? DEST_MIN_KM : 0;
  return CITIES.filter((c) => c.name !== origin.name && fares.has(c.name) && dashKm(origin, c) >= far)
    .map((city) => ({ city, flight: fares.get(city.name).flight }))
    .sort((a, b) => a.flight - b.flight)
    .slice(0, n);
}

/* ---------- split-flap prices ---------- */

// Each character of a price sits on its own tile. A tile flips when its character changes;
// with roll set, every tile flips, which is what a price check looks like.
function setFlaps(node, text, roll = false) {
  // Tiles show only the symbol and the digits: no thousands commas
  const chars = [...String(text).replace(/,/g, '')];
  if (node.childElementCount !== chars.length) {
    node.replaceChildren(
      ...chars.map(() => {
        const tile = el('span');
        tile.className = 'dash-tile';
        return tile;
      })
    );
  }
  [...node.children].forEach((tile, i) => {
    if (!roll && tile.textContent === chars[i]) return;
    tile.textContent = chars[i];
    tile.classList.remove('flip');
    void tile.offsetWidth;
    tile.style.animationDelay = `${i * 60}ms`;
    tile.classList.add('flip');
  });
}

// A price on split-flap tiles. read() gives the current text, so every check shows the latest fare.
function dashPrice(read, extra = '') {
  const node = el('span');
  node.className = `dash-flaps ${extra}`.trim();
  dashState.live.push({ node, read });
  setFlaps(node, read(), true);
  return node;
}

// A price on split-flap tiles, for any price in the app. small gives the smaller tiles used in lists.
function flipPrice(amount, small = false) {
  const node = el('span');
  node.className = small ? 'dash-flaps dash-small' : 'dash-flaps';
  setFlaps(node, euro(amount));
  return node;
}

/* ---------- card parts ---------- */

function dashCard(kind) {
  const card = el('article');
  card.className = `dash-card ${kind}`;
  return card;
}

function dashTag(text) {
  const tag = el('p', text);
  tag.className = 'dash-tag';
  return tag;
}

function dashSub(text) {
  const sub = el('p', text);
  sub.className = 'dash-sub';
  return sub;
}

function dashButton(label, onClick) {
  const button = el('button', label);
  button.type = 'button';
  button.className = 'pill';
  button.addEventListener('click', onClick);
  return button;
}

// The cheapest cities, each with its fare on the tiles
function dashRows(origin, picks) {
  const list = el('ol');
  list.className = 'dash-rows';
  picks.forEach(({ city }) => {
    const row = el('li');
    const name = el('div');
    name.className = 'dash-row-name';
    name.append(el('strong', city.name), el('small', city.country));
    row.append(name, dashPrice(() => euro(dashFlight(origin, city))));
    list.appendChild(row);
  });
  return list;
}

/* ---------- the four cards ---------- */

// 1. The departure board: the cheapest flights for next weekend
function dashBoardCard(origin) {
  const weekend = dashWeekend(new Date());
  const card = dashCard('dash-board');
  card.append(
    dashTag(`Next weekend · ${shortDate(weekend.from)} – ${shortDate(weekend.to)}`),
    el('h3', 'Cheapest flights'),
    dashRows(origin, dashCheapest(origin, 5)),
    dashButton('Search flights', () => {
      $('from-input').value = origin.name;
      const best = dashCheapest(origin, 1)[0];
      if (best) $('to-input').value = best.city.name;
      location.hash = '#plan/flights';
    })
  );
  return card;
}

// 2. The photo card: one cheap place a day, with its starting price in the corner
function dashExploreCard(origin) {
  const pool = dashCheapest(origin, 6);
  const pick = pool[new Date().getDate() % pool.length];
  const card = dashCard('dash-photo');
  if (!pick) {
    card.append(dashTag('Explore'), el('h3', 'Nothing cheap right now'));
    return card;
  }

  loadPhoto(pick.city.wiki).then((url) => {
    if (url) card.style.backgroundImage = `url("${url}")`;
  });

  const price = el('button');
  price.type = 'button';
  price.className = 'dash-photo-price';
  price.title = 'Find destinations';
  price.append(el('span', 'From'), dashPrice(() => euro(dashFlight(origin, pick.city)), 'dash-small'));
  price.addEventListener('click', () => {
    location.hash = '#plan/destinations';
  });

  const caption = el('div');
  caption.className = 'dash-photo-caption';
  const country = dashSub(pick.city.country);
  caption.append(dashTag(`One of the cheapest from ${origin.name}`), el('h3', pick.city.name), country);
  card.append(price, caption);
  return card;
}

// 3. The ticket: a countdown to the next holiday, with the cheapest places beneath a cut line
function dashHolidayCard(origin) {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const holiday = dashHoliday(today, origin);
  const days = holiday ? Math.round((new Date(`${holiday.date}T00:00:00`) - start) / 864e5) : null;
  const card = dashCard('dash-ticket');

  const count = el('p', days === null ? '–' : days === 0 ? 'Today' : String(days));
  count.className = 'dash-count';
  const cut = el('div');
  cut.className = 'dash-cut';

  card.append(
    dashTag(holiday ? `Next holiday · ${shortDate(holiday.date)}${holiday.estimated ? ' (may move)' : ''}` : 'Next holiday'),
    el('h3', holiday ? holiday.name : 'None listed ahead'),
    count,
    dashSub(days === null ? 'Nothing listed ahead' : days === 0 ? 'Enjoy it' : 'days to go'),
    cut,
    dashRows(origin, dashCheapest(origin, 3)),
    dashButton('Find destinations', () => {
      location.hash = '#plan/destinations';
    })
  );
  return card;
}

// 4. The route list: short trips, with each distance drawn as a bar
function dashRoutesCard(origin, maxKm = 4000) {
  const near = CITIES.filter((c) => c.name !== origin.name && dashFares(origin).has(c.name))
    .map((city) => ({ city, km: dashKm(origin, city) }))
    .filter((x) => x.km <= maxKm && x.km >= (typeof DEST_MIN_KM === 'number' ? DEST_MIN_KM : 0))
    .sort((a, b) => a.km - b.km)
    .slice(0, 6);

  const list = el('ol');
  list.className = 'dash-route-list';
  near.forEach(({ city, km }) => {
    const item = el('li');
    const head = el('div');
    head.className = 'dash-route-head';
    const name = el('div');
    name.className = 'dash-route-name';
    name.append(el('strong', city.name), el('small', city.country));
    const figs = el('div');
    figs.className = 'dash-route-figs';
    figs.append(
      el('span', dist(km)),
      dashPrice(() => euro(dashFlight(origin, city)), 'dash-small')
    );
    head.append(name, figs);
    const bar = el('div');
    bar.className = 'dash-bar';
    const fill = el('i');
    fill.style.width = `${Math.max(6, (km / maxKm) * 100)}%`;
    bar.appendChild(fill);
    item.append(head, bar);
    list.appendChild(item);
  });

  const card = dashCard('dash-routes');
  card.append(
    dashTag('Short trips'),
    el('h3', `Within ${dist(maxKm)}`),
    dashSub(`From ${origin.name}, at least ${dist(500)} away`),
    list,
    dashButton('Find destinations', () => {
      location.hash = '#plan/destinations';
    })
  );
  return card;
}

/* ---------- drawing and checking ---------- */

/* ---------- the person's cards: which, in what order, kept in this browser ----------
   Each card is { id, kind, title, params }. kind is one of the catalogue's (server/dashcards.py, GET /api/dashboard/catalogue); the four
   first cards are the ones the dashboard starts with. Cards are added by asking the AI bar, removed in edit mode (the pencil). */

const DASH_STORE = 'detour.dashCards.v1';
const DASH_DEFAULT = [
  { id: 'board', kind: 'board', title: 'Cheapest flights next weekend', params: {} },
  { id: 'photo', kind: 'photo', title: 'A cheap place a day', params: {} },
  { id: 'holiday', kind: 'holiday', title: 'Next holiday', params: {} },
  { id: 'routes', kind: 'routes', title: 'Short trips', params: {} },
];

function dashCards() {
  try {
    const kept = JSON.parse(localStorage.getItem(DASH_STORE) || 'null');
    if (Array.isArray(kept)) return kept.filter((c) => c && typeof c.kind === 'string' && DASH_KINDS[c.kind]);
  } catch (error) { /* a broken list: the default */ }
  return DASH_DEFAULT.map((c) => ({ ...c }));
}

function dashSaveCards(list) {
  try { localStorage.setItem(DASH_STORE, JSON.stringify(list)); } catch (error) { /* private mode: kept for this visit only */ }
}

// How each kind is drawn: (home, params, card) -> element
const DASH_KINDS = {
  board: (origin) => dashBoardCard(origin),
  photo: (origin) => dashExploreCard(origin),
  holiday: (origin) => dashHolidayCard(origin),
  routes: (origin, p) => dashRoutesCard(origin, Number(p.max_km) || 4000),
  cheapest_dates: (origin, p, spec) => dashDatesCard(origin, p, spec),
  holiday_daily: (origin, p, spec) => dashHolidayDailyCard(origin, p, spec),
  watch: (origin, p, spec) => dashWatchCard(origin, p, spec),
  region: (origin, p, spec) => dashRegionCard(origin, p, spec),
  best_month: (origin, p, spec) => dashBestMonthCard(origin, p, spec),
};

function dashDraw() {
  dashState.live = [];
  const specs = dashCards();
  const cards = specs.map((spec) => {
    let card;
    try {
      card = DASH_KINDS[spec.kind](dashState.origin, spec.params || {}, spec);
    } catch (error) {
      card = dashCard('dash-plain');
      card.append(dashTag(spec.title || 'Card'), dashSub('This card could not be drawn.'));
    }
    card.dataset.cardId = spec.id;
    if (dashState.editing) {
      const remove = el('button');
      remove.type = 'button';
      remove.className = 'dash-remove';
      remove.setAttribute('aria-label', `Remove ${spec.title || 'this card'}`);
      remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        dashSaveCards(dashCards().filter((c) => c.id !== spec.id));
        dashDraw();
      });
      card.appendChild(remove);
    }
    return card;
  });
  if (dashState.editing) cards.push(dashAddCard(specs));
  else if (typeof pnFixedCards === 'function') cards.unshift(...pnFixedCards());     // trips, to-do and trackers first (appnav.js)
  if (!cards.length) {
    const empty = dashCard('dash-plain dash-empty');
    empty.append(el('h3', 'No cards'), dashSub('Ask the AI bar for one, for example "add a card with the cheapest weekend in Rome".'));
    cards.push(empty);
  }
  // Two columns, each stacking its own cards: a card sits right under the one above it,
  // whatever the cards in the other column are like.
  // (one column on a narrow screen, so the cards keep their order)
  const columns = window.matchMedia('(max-width: 640px)').matches ? [el('div')] : [el('div'), el('div')];
  columns.forEach((column) => { column.className = 'dash-col'; });
  cards.forEach((card, i) => columns[i % columns.length].appendChild(card));
  const grid = $('dash-grid');
  grid.classList.toggle('is-editing', !!dashState.editing);
  grid.replaceChildren(...columns);
  if (dashState.editing) grid.querySelectorAll('[data-card-id]').forEach((card) => dashDraggable(card));
  dashNote(dashState.origin);
}

// In edit mode: the starting cards that were removed can come back, and a hint on asking for new ones
function dashAddCard(specs) {
  const card = dashCard('dash-plain dash-add');
  card.append(dashTag('Add a card'), el('h3', 'Ask for any card'));
  card.appendChild(dashSub('Type in the AI bar below, for example "create a card with the cheapest 3 day weekend trip to Madrid in the next 6 months" or "put a destination a day for the next holiday".'));
  const missing = DASH_DEFAULT.filter((d) => !specs.some((s) => s.kind === d.kind && (s.id === d.id || !Object.keys(s.params || {}).length)));
  if (missing.length) {
    const row = el('div');
    row.className = 'dash-add-row';
    missing.forEach((d) => row.appendChild(dashButton(`+ ${d.title}`, () => {
      dashSaveCards(dashCards().concat([{ ...d, params: {} }]));
      dashDraw();
    })));
    card.appendChild(row);
  }
  return card;
}

/* In edit mode a card is moved by pressing and dragging it: a see-through copy follows the pointer, the card it is over shows a line
   where it will go (above or below), and letting go saves the new order. Works with a mouse, a pen or a finger. */
function dashDraggable(card) {
  card.classList.add('is-draggable');
  card.addEventListener('pointerdown', (down) => {
    if (down.button !== 0 || down.target.closest('.dash-remove, button, a, input')) return;
    const id = card.dataset.cardId;
    const box = card.getBoundingClientRect();
    const dx = down.clientX - box.left;
    const dy = down.clientY - box.top;
    let ghost = null;
    let target = null;
    let after = false;
    const clear = () => document.querySelectorAll('.is-drop-before, .is-drop-after').forEach((n) => n.classList.remove('is-drop-before', 'is-drop-after'));
    const move = (event) => {
      if (!ghost) {
        if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 6) return;   // a click, not a drag yet
        ghost = card.cloneNode(true);
        ghost.classList.add('dash-ghost');
        Object.assign(ghost.style, { width: `${box.width}px`, height: `${box.height}px` });
        document.body.appendChild(ghost);
        card.classList.add('is-dragging');
      }
      ghost.style.transform = `translate(${event.clientX - dx}px, ${event.clientY - dy}px)`;
      ghost.hidden = true;
      const under = document.elementFromPoint(event.clientX, event.clientY);
      ghost.hidden = false;
      const over = under && under.closest('[data-card-id]');
      clear();
      target = over && over !== card ? over : null;
      if (target) {
        const r = target.getBoundingClientRect();
        after = event.clientY > r.top + r.height / 2;
        target.classList.add(after ? 'is-drop-after' : 'is-drop-before');
      }
      // near the top or bottom of the window, the page scrolls along
      if (event.clientY < 60) window.scrollBy(0, -12);
      else if (event.clientY > window.innerHeight - 60) window.scrollBy(0, 12);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      clear();
      card.classList.remove('is-dragging');
      if (ghost) ghost.remove();
      if (!ghost || !target) return;
      const list = dashCards();
      const moving = list.find((c) => c.id === id);
      if (!moving) return;
      const rest = list.filter((c) => c.id !== id);
      let at = rest.findIndex((c) => c.id === target.dataset.cardId);
      if (at < 0) return;
      if (after) at += 1;
      rest.splice(at, 0, moving);
      dashSaveCards(rest);
      dashDraw();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
}

function dashSetEditing(on) {
  dashState.editing = on;
  const pencil = $('dash-edit');
  if (pencil) {
    pencil.setAttribute('aria-pressed', String(on));
    pencil.title = on ? 'Done editing' : 'Edit the dashboard';
  }
  dashDraw();
}

// A place by name, for the cards that name one (a destination, or a city other than home)
function dashPlace(name) {
  if (!name) return null;
  return cityNamed(name) || PLACES.find((p) => p.name.toLowerCase() === String(name).toLowerCase()) || null;
}

// Results the cards fetched, kept for a few hours so opening the dashboard does not search again
function dashCached(key, hours, load) {
  const store = `detour.dashData.${key}`;
  try {
    const kept = JSON.parse(localStorage.getItem(store) || 'null');
    if (kept && Date.now() - kept.at < hours * 3600e3) return Promise.resolve(kept.data);
  } catch (error) { /* fetch again */ }
  return load().then((data) => {
    if (data) { try { localStorage.setItem(store, JSON.stringify({ at: Date.now(), data })); } catch (error) { /* full */ } }
    return data;
  });
}

function dashDay(iso) {
  return parseIso(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

// 5. The cheapest dates on one route over the coming months (live searches on the server when it can)
function dashDatesCard(origin, p, spec) {
  const from = p.from || origin.name;
  const card = dashCard('dash-dates');
  const list = el('ol');
  list.className = 'dash-rows';
  // live searches take a while: say what is happening, with the seconds going up, so it never looks stuck
  const waiting = el('li', 'Searching live prices for 6 dates…');
  waiting.className = 'dash-waiting';
  list.appendChild(waiting);
  const began = Date.now();
  const tick = setInterval(() => {
    if (!waiting.isConnected) { clearInterval(tick); return; }
    const secs = Math.round((Date.now() - began) / 1000);
    waiting.textContent = `Searching live prices for 6 dates… ${secs}s (this can take up to a minute)`;
  }, 1000);
  const note = dashSub('');
  card.append(
    dashTag(`From ${from} · ${p.nights || 3} nights${p.weekend ? ' over a weekend' : ''} · next ${p.months || 3} months`),
    el('h3', spec.title || `Cheapest dates to ${p.to}`),
    list,
    note,
  );
  const params = { origin: from, destination: p.to, nights: p.nights || 3, weekend: !!p.weekend, months: p.months || 3 };
  const key = `dates2|${Object.values(params).join('|')}`;
  const ask = (extra, ms) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return fetch(`/api/dashboard/cheapest-dates?${new URLSearchParams({ ...params, ...extra })}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null).finally(() => clearTimeout(timer));
  };
  // live first; if it is too slow or fails, the usual fare for the route (not kept, so the next visit tries live again)
  dashCached(key, 6, () => ask({}, 75000).then((data) => (data && data.live ? data : null)))
    .then((data) => data || ask({ live: 0 }, 15000))
    .then((data) => {
      clearInterval(tick);
      list.replaceChildren();
      if (!data || !data.items || !data.items.length) { list.appendChild(el('li', 'No prices for this route right now.')); return; }
      data.items.forEach((item) => {
        const row = el('li');
        row.className = 'dash-date-row';
        const name = el('div');
        name.className = 'dash-row-name';
        name.append(el('strong', `${dashDay(item.depart)} – ${dashDay(item.return)}`),
          el('small', item.carrier ? `${item.carrier}${item.stops === 0 ? ' · direct' : item.stops ? ` · ${item.stops} stop${item.stops > 1 ? 's' : ''}` : ''}` : (data.live ? '' : 'usual fare')));
        row.append(name, item.price ? flipPrice(item.price, true) : el('span', '–'));
        row.tabIndex = 0;
        row.title = 'Search these dates';
        const go = () => {
          if (item.google_url) { window.open(item.google_url, '_blank', 'noopener'); return; }
          $('from-input').value = data.origin;
          bookBarFill({ travellers: null, to: data.destination, range: { from: item.depart, to: item.return } });
          location.hash = '#plan/flights';
        };
        row.addEventListener('click', go);
        row.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        list.appendChild(row);
      });
      note.textContent = data.live ? 'Round trip per person, from live searches. Press a date to book.' : (data.note || '');
    });
  return card;
}

// 6. A destination a day until the next holiday: a photo, the price for the holiday's dates, and the places still to come
function dashHolidayDailyCard(origin, p) {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const holiday = dashHoliday(today, origin);
  const card = dashCard('dash-photo dash-daily');
  if (!holiday) {
    card.append(dashTag('Next holiday'), el('h3', 'None listed ahead'));
    return card;
  }
  const nights = Number(p.nights) || 3;
  const days = Math.max(0, Math.round((new Date(`${holiday.date}T00:00:00`) - start) / 864e5));
  const back = dashIso(new Date(new Date(`${holiday.date}T00:00:00`).getTime() + nights * 864e5));
  const pool = dashCheapest(origin, Math.max(4, Math.min(days || 1, 10)));
  if (!pool.length) {
    card.append(dashTag(holiday.name), el('h3', 'Nothing cheap right now'));
    return card;
  }
  const at = (days ? (pool.length - (days % pool.length)) : 0) % pool.length;     // a new place each day as the holiday comes closer
  const pick = pool[at];
  loadPhoto(pick.city.wiki).then((url) => { if (url) card.style.backgroundImage = `url("${url}")`; });
  const priceBox = el('div');
  priceBox.className = 'dash-photo-price';
  const tiles = el('span');
  tiles.className = 'dash-flaps dash-small';
  setFlaps(tiles, euro(dashFlight(origin, pick.city)));
  priceBox.append(el('span', `${shortDate(holiday.date)} – ${shortDate(back)}`), tiles);
  // the price for the holiday's dates, when the server has one
  dashCached(`holiday|${origin.name}|${holiday.date}|${nights}`, 6, () => loadFares(origin, nights, holiday.date).then((got) => (got.info.source === 'api' ? Object.fromEntries(got.fares) : null)))
    .then((fares) => { const f = fares && fares[pick.city.name]; if (f) setFlaps(tiles, euro(f.flight)); });
  const caption = el('div');
  caption.className = 'dash-photo-caption';
  caption.append(
    dashTag(days === 0 ? `${holiday.name} is today` : `${days} day${days === 1 ? '' : 's'} to ${holiday.name} · today's pick`),
    el('h3', pick.city.name),
    dashSub(pick.city.country),
  );
  const next = el('div');
  next.className = 'dash-daily-next';
  [1, 2, 3].forEach((k) => {
    const later = pool[(at + k) % pool.length];
    if (!later || later === pick) return;
    const chip = el('span', `${k === 1 ? 'Tomorrow' : `In ${k} days`}: ${later.city.name}`);
    next.appendChild(chip);
  });
  caption.appendChild(next);
  card.append(priceBox, caption);
  card.addEventListener('click', (event) => {
    if (dashState.editing || event.target.closest('.dash-remove')) return;
    $('from-input').value = origin.name;
    bookBarFill({ travellers: null, to: pick.city.name, range: { from: holiday.date, to: back } });
    location.hash = '#plan/flights';
  });
  return card;
}

// 7. The fare to one city, checked again with the others
function dashWatchCard(origin, p, spec) {
  const from = dashPlace(p.from) || origin;
  const city = dashPlace(p.to);
  const card = dashCard('dash-watch');
  card.append(dashTag(`From ${from.name}`), el('h3', spec.title || `Flights to ${p.to}`));
  if (!city) { card.appendChild(dashSub(`Detour does not know ${p.to} yet.`)); return card; }
  if (from !== origin && !apiFareCache.has(from.name)) ensureFares(from).then(() => dashDraw());
  const row = el('div');
  row.className = 'dash-watch-row';
  row.append(el('span', 'Round trip, per person'), dashPrice(() => euro(dashFlight(from, city))));
  card.append(row, dashButton('Search flights', () => {
    $('from-input').value = from.name;
    bookBarFill({ travellers: null, to: city.name, range: null });
    location.hash = '#plan/flights';
  }));
  return card;
}

// 8. The cheapest places in a region or a country
function dashRegionCard(origin, p, spec) {
  const area = String(p.area || '');
  const fares = dashFares(origin);
  const lower = area.toLowerCase();
  const picks = destinationPool()
    .filter((c) => c.name !== origin.name && fares.has(c.name) && (String(c.country).toLowerCase() === lower || regionOf(c).toLowerCase() === lower))
    .map((city) => ({ city, flight: fares.get(city.name).flight }))
    .sort((a, b) => a.flight - b.flight)
    .slice(0, 5);
  const card = dashCard('dash-board');
  card.append(dashTag(`From ${origin.name}`), el('h3', spec.title || `Cheapest in ${area}`));
  card.appendChild(picks.length ? dashRows(origin, picks) : dashSub(`No fares to ${area} from here yet.`));
  return card;
}

// 9. The countries usually at their best in a month (the same answer Explore the map gives), nearest to home first
function dashBestMonthCard(origin, p, spec) {
  const month = Number(p.month) || ((new Date().getMonth() + 1) % 12 + 1);
  const name = MONTH_NAMES_FULL[month - 1];
  const text = `best countries to visit in ${name}${p.theme ? ` for ${p.theme}` : ''}`;
  const card = dashCard('dash-best');
  const chips = el('div');
  chips.className = 'dash-chips';
  chips.appendChild(el('span', 'Thinking…'));
  card.append(dashTag(`From ${origin.name}`), el('h3', spec.title || `Best for ${name}`), chips,
    dashButton('See them on the map', () => {
      location.hash = '#plan/visa';
      setTimeout(() => { if (typeof exploreAsk === 'function') exploreAsk(text); }, 600);
    }));
  dashCached(`best|${origin.name}|${month}|${p.theme || ''}`, 24, () => fetch('/api/explore/ask', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, origins: [origin.name], month }),
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null)).then((got) => {
    chips.replaceChildren();
    const list = got && Array.isArray(got.countries) ? got.countries.slice(0, 8) : [];
    if (!list.length) { chips.appendChild(el('span', 'No answer right now.')); return; }
    list.forEach((c) => chips.appendChild(el('span', c)));
  });
  return card;
}

// The AI bar on the dashboard: a request for a card adds it. Resolves to the sentence to show, or null when the text does not ask for
// a card (the usual helper then answers).
async function dashAsk(text) {
  let got = null;
  try {
    const response = await fetch('/api/dashboard/card', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, home: dashState.origin ? dashState.origin.name : null }),
    });
    if (response.ok) got = await response.json();
  } catch (error) {
    got = null;
  }
  if (!got || !got.card) return null;
  const spec = { id: `c${Date.now().toString(36)}`, kind: got.card.kind, title: got.card.title, params: got.card.params || {} };
  if (!DASH_KINDS[spec.kind]) return null;
  dashSaveCards(dashCards().concat([spec]));
  dashDraw();
  const node = document.querySelector(`[data-card-id="${spec.id}"]`);
  if (node) {
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    node.classList.add('is-new');
    setTimeout(() => node.classList.remove('is-new'), 1600);
  }
  return got.say || `Added a card: ${spec.title}.`;
}

// Says where the prices on the board come from, and when they were found
function dashNote(origin) {
  const grid = $('dash-grid');
  let note = $('dash-source');
  if (!note) {
    note = el('p');
    note.id = 'dash-source';
    note.className = 'dash-source';
    grid.insertAdjacentElement('afterend', note);
  }
  const cached = apiFareCache.get(origin.name);
  note.textContent = cached ? `Prices: ${fareLabel(cached.info)}. One way, per person, before bag fees.` : 'Sample prices: the server could not be reached.';
}

// A price check: asks the server again, and every tile rolls only if its price really changed
async function dashCheck() {
  const origin = dashState.origin;
  const loaded = await loadFares(origin, 5);
  if (loaded.info.source !== 'api' || origin !== dashState.origin) return;
  apiFareCache.set(origin.name, loaded);
  dashState.live.forEach(({ node, read }) => setFlaps(node, read(), false));
  dashNote(origin);
}

async function dashSetOrigin(place) {
  dashState.origin = place;
  const input = $('dash-from');
  input.value = place.name;
  input.style.width = `${place.name.length + 2}ch`;
  if (!apiFareCache.has(place.name)) {
    $('dash-grid').replaceChildren(el('p', 'Loading prices...'));
    await ensureFares(place);
    if (dashState.origin !== place) return; // someone picked another place while this loaded
  }
  dashDraw();
  dashLoadHolidays(place).then((arrived) => { if (arrived && dashState.origin === place) dashDraw(); });
}

// The location is a word with a pin. Click the word to type or pick another place;
// the small icon beside it uses the device's location.
function dashSetup() {
  dashState.ready = true;
  const pencil = $('dash-edit');
  if (pencil) pencil.addEventListener('click', () => dashSetEditing(!dashState.editing));
  const input = $('dash-from');
  const menu = $('dash-from-list');
  const combo = setupPlaceCombo($('dash-where'), input, menu, PLACES);
  const useTyped = () => {
    const place = combo.resolve();
    if (place && place !== dashState.origin) dashSetOrigin(place);
  };
  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', useTyped);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      useTyped();
    }
  });
  menu.addEventListener('click', useTyped);

  const locate = $('dash-locate');
  locate.addEventListener('click', () => {
    if (!navigator.geolocation) {
      locate.title = 'Location not available';
      return;
    }
    locate.classList.add('is-busy');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const here = { lat: position.coords.latitude, lon: position.coords.longitude };
        const nearest = PLACES.reduce((best, p) => (dashKm(here, p) < dashKm(here, best) ? p : best), PLACES[0]);
        locate.classList.remove('is-busy');
        dashSetOrigin(nearest);
      },
      () => {
        locate.classList.remove('is-busy');
        locate.title = 'Location not available';
      }
    );
  });

  // Prices are checked again while the dashboard is open, so the tiles keep moving
  dashState.timer = setInterval(() => {
    const panel = document.querySelector('[data-tool-panel="dashboard"]');
    if (panel && !panel.hidden) dashCheck();
  }, DASH_CHECK_MS);
}

function renderDashboard() {
  if (!dashState.ready) dashSetup();
  if (!dashState.origin) dashState.origin = PLACES.find((p) => p.name === 'Dubai');
  dashSetOrigin(dashState.origin);
}
