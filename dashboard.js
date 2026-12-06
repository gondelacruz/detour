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
const dashState = { origin: null, ready: false, fares: new Map(), live: [], timer: null };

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
function dashRoutesCard(origin) {
  const near = CITIES.filter((c) => c.name !== origin.name && dashFares(origin).has(c.name))
    .map((city) => ({ city, km: dashKm(origin, city) }))
    .filter((x) => x.km <= 4000 && x.km >= (typeof DEST_MIN_KM === 'number' ? DEST_MIN_KM : 0))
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
      el('span', `${Math.round(km).toLocaleString('en-GB')} km`),
      dashPrice(() => euro(dashFlight(origin, city)), 'dash-small')
    );
    head.append(name, figs);
    const bar = el('div');
    bar.className = 'dash-bar';
    const fill = el('i');
    fill.style.width = `${Math.max(6, (km / 4000) * 100)}%`;
    bar.appendChild(fill);
    item.append(head, bar);
    list.appendChild(item);
  });

  const card = dashCard('dash-routes');
  card.append(
    dashTag('Short trips'),
    el('h3', 'Within 4,000 km'),
    dashSub(`From ${origin.name}, at least 500 km away`),
    list,
    dashButton('Find destinations', () => {
      location.hash = '#plan/destinations';
    })
  );
  return card;
}

/* ---------- drawing and checking ---------- */

function dashDraw() {
  dashState.live = [];
  const cards = [
    dashBoardCard(dashState.origin),
    dashExploreCard(dashState.origin),
    dashHolidayCard(dashState.origin),
    dashRoutesCard(dashState.origin),
  ];
  // Two columns, each stacking its own cards: a card sits right under the one above it,
  // whatever the cards in the other column are like.
  const columns = [el('div'), el('div')];
  columns.forEach((column) => { column.className = 'dash-col'; });
  cards.forEach((card, i) => columns[i % 2].appendChild(card));
  $('dash-grid').replaceChildren(...columns);
  dashNote(dashState.origin);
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
