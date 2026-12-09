/* Shared helpers and small pickers used by every tool: money and dates, popovers,
   the date calendar, place suggestions, the travellers and price controls, and full screen. */

const $ = (id) => document.getElementById(id);

function el(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function toIsoDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const TODAY_ISO = toIsoDate(new Date());

function parseIso(iso) {
  return new Date(`${iso}T00:00`);
}

function formatDate(iso) {
  if (!iso) return '';
  return parseIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function shortDate(iso) {
  return parseIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function nightsBetween(from, to) {
  if (!from || !to) return null;
  const days = Math.round((parseIso(to) - parseIso(from)) / 86400000);
  return days > 0 ? days : null;
}

function datesLabel(range) {
  if (range.from && range.to) return `${shortDate(range.from)} – ${shortDate(range.to)}`;
  if (range.from) return `From ${shortDate(range.from)}`;
  return 'Any dates';
}

/* ---------- currency ----------
   Prices are worked out in euros and shown in the chosen currency. The rates are fixed examples for now. */
const CURRENCIES = [
  { code: 'EUR', symbol: '€', name: 'Euro', rate: 1 },
  { code: 'USD', symbol: '$', name: 'US dollar', rate: 1.08 },
  { code: 'GBP', symbol: '£', name: 'Pound sterling', rate: 0.85 },
  { code: 'AED', symbol: 'AED ', name: 'UAE dirham', rate: 3.97 },
  { code: 'CNY', symbol: '¥', name: 'Chinese yuan', rate: 7.8 },
  { code: 'JPY', symbol: '¥', name: 'Japanese yen', rate: 165 },
  { code: 'INR', symbol: '₹', name: 'Indian rupee', rate: 90 },
  { code: 'CHF', symbol: 'CHF ', name: 'Swiss franc', rate: 0.95 },
];

// Small stores in this browser. A broken or full store must not stop the page.
function readStore(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch (err) {
    return fallback;
  }
}

function writeStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    // Nothing to do: the choice lasts until the page is closed
  }
  // Signed-in people have their saved things kept on the server too (auth.js)
  if (typeof syncPush === 'function') syncPush(key);
}

let currency = CURRENCIES.find((c) => c.code === readStore('detour.currency', 'EUR')) || CURRENCIES[0];

function setCurrency(code) {
  const next = CURRENCIES.find((c) => c.code === code);
  if (!next || next === currency) return;
  currency = next;
  writeStore('detour.currency', code);
  window.dispatchEvent(new Event('currencychange'));
}

/* ---------- units: temperatures in °C or °F, distances in km or miles ---------- */
let units = { temp: 'C', dist: 'km', ...(readStore('detour.units', {}) || {}) };

function setUnits(patch) {
  const next = { ...units, ...patch };
  if (next.temp === units.temp && next.dist === units.dist) return;
  units = next;
  writeStore('detour.units', units);
  window.dispatchEvent(new Event('unitschange'));
  window.dispatchEvent(new Event('currencychange'));     // the screens that redraw for a new currency redraw for new units too
}

// A temperature worked out in °C, in the chosen unit: "24°C" or "75°F"; short gives "24°"
// A month's average daily temperature, which is what Detour shows (the high and low are the warmest and coolest it usually gets)
function dayAvg(m) {
  if (!m) return null;
  return Number.isFinite(m.avg) ? m.avg : Math.round((m.high + m.low) / 2);
}

function deg(c, short = false) {
  const value = units.temp === 'F' ? Math.round((c * 9) / 5 + 32) : Math.round(c);
  return short ? `${value}°` : `${value}°${units.temp}`;
}

// A distance worked out in km, in the chosen unit: "1,764 km" or "1,096 mi"
function dist(km) {
  const value = units.dist === 'mi' ? km * 0.621371 : km;
  return `${Math.round(value).toLocaleString('en-GB')} ${units.dist === 'mi' ? 'mi' : 'km'}`;
}

// A price in euros, written in the chosen currency
function money(n) {
  return `${currency.symbol}${Math.round(n * currency.rate).toLocaleString('en-GB')}`;
}

// Kept for the code that already calls it
function euro(n) {
  return money(n);
}

function rand(min, max) {
  return Math.round(min + Math.random() * (max - min));
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

const ICON_LEFT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
const ICON_RIGHT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const UNDO_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';

// Places you can type: cities and countries, with the country a city is in.
const PLACES = CITIES.concat(ORIGIN_COUNTRIES);

/* Every airport with scheduled flights is a place too, but they live on the server (api.js searchPlaces). A place the
   person picks is remembered here, and in this browser, so the rest of the page can look it up by name like a city. */
const FOUND_KEY = 'detour.found-places';
const FOUND_LIMIT = 80;
const FOUND_PLACES = [];

// A place the server found, in the shape the page uses; null when it is not usable
function foundPlace(raw) {
  const lat = Number(raw && raw.lat);
  const lon = Number(raw && raw.lon);
  if (!raw || typeof raw.name !== 'string' || !raw.name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const airport = Array.isArray(raw.airports) && raw.airports[0] ? raw.airports[0].name : raw.airport || '';
  return {
    name: raw.name, country: typeof raw.country === 'string' ? raw.country : '', lat, lon,
    iata: typeof raw.iata === 'string' ? raw.iata : '', airport: typeof airport === 'string' ? airport : '',
    wiki: null, highlights: [], found: true,
  };
}

// Adds a found place to the page's places (once) and returns the place the page knows by that name
function rememberPlace(raw) {
  const place = foundPlace(raw);
  if (!place) return null;
  const known = PLACES.find((p) => p.name.toLowerCase() === place.name.toLowerCase());
  if (known) return known;
  PLACES.push(place);
  FOUND_PLACES.push(place);
  if (FOUND_PLACES.length > FOUND_LIMIT) {
    const dropped = FOUND_PLACES.shift();
    const at = PLACES.indexOf(dropped);
    if (at >= 0) PLACES.splice(at, 1);
  }
  writeStore(FOUND_KEY, FOUND_PLACES);
  return place;
}

const savedFound = readStore(FOUND_KEY, []);
(Array.isArray(savedFound) ? savedFound : []).slice(-FOUND_LIMIT).forEach((raw) => {
  const place = foundPlace(raw);
  if (place && !PLACES.some((p) => p.name.toLowerCase() === place.name.toLowerCase())) {
    PLACES.push(place);
    FOUND_PLACES.push(place);
  }
});

/* The airports that fly to another country, beyond the built-in cities: Find destinations and the planner rank these too
   (api.js loadPool fills the list from /api/destinations; it stays empty when the server cannot be reached). */
const POOL_EXTRA = [];
const POOL_BY_NAME = new Map();

// A city of the built-in list, a place of the destination pool, or a place found by the search, by name; null when there is none
function cityNamed(name) {
  const q = String(name || '').trim().toLowerCase();
  if (!q) return null;
  return CITIES.find((c) => c.name.toLowerCase() === q) || POOL_BY_NAME.get(q) || FOUND_PLACES.find((c) => c.name.toLowerCase() === q) || null;
}

// Every place Find destinations ranks: the built-in cities, then the airports of the pool
function destinationPool() {
  return POOL_EXTRA.length ? CITIES.concat(POOL_EXTRA) : CITIES;
}

function findPlaceIn(text, places = PLACES) {
  const q = text.trim().toLowerCase();
  return places.find((place) => place.name.toLowerCase() === q) || null;
}

// The region each city belongs to, used by Plan my trip.
const REGION_OF = {
  Dubai: 'Middle East', 'Abu Dhabi': 'Middle East', Tbilisi: 'Middle East', Yerevan: 'Middle East',
  Baku: 'Middle East', Amman: 'Middle East', Cairo: 'Africa', Marrakech: 'Africa', Nairobi: 'Africa',
  Istanbul: 'Europe', Athens: 'Europe', Rome: 'Europe', Barcelona: 'Europe', Madrid: 'Europe',
  Lisbon: 'Europe', Porto: 'Europe', Paris: 'Europe', London: 'Europe', Berlin: 'Europe',
  Vienna: 'Europe', Prague: 'Europe', Budapest: 'Europe', 'Kraków': 'Europe', Tirana: 'Europe',
  Sarajevo: 'Europe', Belgrade: 'Europe', Amsterdam: 'Europe', Copenhagen: 'Europe',
  Bangkok: 'Asia', Tokyo: 'Asia', 'Kuala Lumpur': 'Asia', Almaty: 'Asia',
};

function regionOf(city) {
  return REGION_OF[city.name] || city.region || 'Other';
}

// Random fares from an origin to each city, for now. Real fares come with the flight data source.
function randomFares(origin, cities) {
  const fares = new Map();
  cities.forEach((c) => {
    if (c.name !== origin.name) fares.set(c.name, { flight: rand(140, 900), stay: rand(35, 130) });
  });
  return fares;
}

/* ---------- popovers ---------- */

// Opens and closes a popover. Clicking outside closes it; Escape closes it too.
// composedPath is read at click time, so a click that re-renders the popover
// content does not count as an outside click.
/* Pop-ups and menus float above the whole page. While one is open it is moved to the top of the page, so no bar,
   map or card can cover it, and it sits beside the field it belongs to. When it closes it goes back where it was. */
const POP_Z = '10000';
const POP_MAX_HEIGHT = '240px';
const pops = new Map(); // pop-up -> { anchor, home, next, align, placement, width, watch }

// Down the page unless there is no room below the field; then up
function chooseSide(entry, r) {
  if (entry.placement !== 'auto') return entry.placement;
  const below = window.innerHeight - r.bottom - 24;
  const above = r.top - 24;
  return below >= 240 || below >= above ? 'down' : 'up';
}

// Menus and passport pickers are kept small; calendars keep the room the page has
function popMaxHeight(node, entry, r) {
  // Calendars and the travellers list take the room they have; lists of places stay short
  const roomy = node.classList.contains('pop-cal') || node.classList.contains('multi-pop') || node.querySelector('.pass-list');
  if (!roomy) return POP_MAX_HEIGHT;
  const room = entry.side === 'up' ? r.top - 24 : window.innerHeight - r.bottom - 24;
  return `${Math.max(160, Math.min(room, 560))}px`;
}

function placePop(node, entry) {
  const r = entry.anchor.getBoundingClientRect();
  entry.side = chooseSide(entry, r);
  const w = Math.min(entry.width, window.innerWidth - 24);
  const left = entry.align === 'left' ? r.left : r.right - w;
  const style = {
    position: 'fixed',
    zIndex: POP_Z,
    width: `${w}px`,
    left: `${Math.max(12, Math.min(left, window.innerWidth - w - 12))}px`,
    right: 'auto',
    overflowY: 'auto',
  };
  if (entry.side === 'up') {
    Object.assign(style, { top: 'auto', bottom: `${window.innerHeight - r.top + 10}px`, maxHeight: popMaxHeight(node, entry, r) });
  } else {
    Object.assign(style, { top: `${r.bottom + 10}px`, bottom: 'auto', maxHeight: popMaxHeight(node, entry, r) });
  }
  Object.assign(node.style, style);
}

// options: align ('left' or 'right' of the field), placement ('up' or 'down'), width
function lift(node, anchor, options = {}) {
  let entry = pops.get(node);
  if (!entry) {
    entry = {
      home: node.parentNode,
      next: node.nextSibling,
      width: options.width || node.offsetWidth || 280,
      watch: new MutationObserver(() => {
        if (node.hidden) drop(node);
      }),
    };
    // When the pop-up's own code hides it (a click outside, a pick, Escape), it goes back where it was
    entry.watch.observe(node, { attributes: true, attributeFilter: ['hidden'] });
    pops.set(node, entry);
  }
  if (options.width) entry.width = options.width;
  entry.anchor = anchor;
  entry.align = options.align || 'right';
  entry.placement = options.placement || node.dataset.placement || 'auto';
  if (node.parentNode !== document.body) document.body.appendChild(node);
  placePop(node, entry);
}

function drop(node) {
  const entry = pops.get(node);
  if (!entry) return;
  pops.delete(node);
  entry.watch.disconnect();
  if (!entry.home || !entry.home.isConnected) {
    node.remove();
    return;
  }
  if (entry.next && entry.next.parentNode === entry.home) entry.home.insertBefore(node, entry.next);
  else entry.home.appendChild(node);
}

// Puts back every open pop-up whose field is inside root, before root is redrawn
function dropPopsWithin(root) {
  pops.forEach((entry, node) => {
    if (root.contains(entry.anchor)) drop(node);
  });
}

function placeOpenPops() {
  pops.forEach((entry, node) => {
    if (!entry.anchor.isConnected) drop(node);
    else if (!node.hidden) placePop(node, entry);
  });
}

window.addEventListener('resize', placeOpenPops);
document.addEventListener('scroll', placeOpenPops, true);

function makePopover(wrap, trigger, pop, onClose) {
  function set(open) {
    pop.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) lift(pop, wrap, { align: pop.classList.contains('align-left') ? 'left' : 'right' });
    else if (onClose) onClose();
  }

  trigger.addEventListener('click', () => set(pop.hidden));

  document.addEventListener('click', (event) => {
    const path = event.composedPath();
    // A nationality list lifted out of this pop-up still counts as inside it
    const inList = path.some((node) => node.classList && (node.classList.contains('flag-menu') || node.classList.contains('pass-from-menu')));
    if (!pop.hidden && !path.includes(wrap) && !path.includes(pop) && !inList) set(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !pop.hidden) {
      set(false);
      trigger.focus();
    }
  });

  return set;
}

/* ---------- date calendar (range picker, used in popovers and in Plan my trip) ---------- */

// Renders a month calendar into root. range is { from, to } and is changed in place.
// Days before today are disabled. onChange runs after every pick.
function makeRangeCalendar(root, range, onChange) {
  const now = new Date();
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  let month = thisMonth;

  root.classList.add('cal');
  const head = el('div');
  head.className = 'cal-head';
  const prev = el('button');
  prev.type = 'button';
  prev.className = 'cal-nav';
  prev.setAttribute('aria-label', 'Previous month');
  prev.innerHTML = ICON_LEFT;
  const next = el('button');
  next.type = 'button';
  next.className = 'cal-nav';
  next.setAttribute('aria-label', 'Next month');
  next.innerHTML = ICON_RIGHT;
  head.append(prev, next);

  // Two months side by side: this one and the next
  const months = el('div');
  months.className = 'cal-months';
  const cols = [0, 1].map(() => {
    const col = el('div');
    col.className = 'cal-col';
    const title = el('span');
    title.className = 'cal-month';
    const week = el('div');
    week.className = 'cal-week';
    ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].forEach((d) => week.appendChild(el('span', d)));
    const grid = el('div');
    grid.className = 'cal-grid';
    col.append(title, week, grid);
    months.appendChild(col);
    return { title, grid };
  });

  const hint = el('p');
  hint.className = 'cal-hint';
  // The hint (for example, '17 nights') sits in the header, between the arrows
  head.insertBefore(hint, next);
  root.replaceChildren(head, months);

  function pick(iso) {
    if (!range.from || range.to) {
      range.from = iso;
      range.to = '';
    } else if (iso < range.from) {
      range.from = iso;
    } else if (iso > range.from) {
      range.to = iso;
    }
    onChange();
    render();
  }

  function fillMonth(col, first) {
    col.title.textContent = first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    col.grid.replaceChildren();
    // Weeks start on Monday.
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    for (let i = 0; i < lead; i += 1) col.grid.appendChild(el('span'));

    for (let d = 1; d <= days; d += 1) {
      const iso = toIsoDate(new Date(first.getFullYear(), first.getMonth(), d));
      const day = el('button', String(d));
      day.type = 'button';
      day.className = 'cal-day';
      day.setAttribute('aria-label', formatDate(iso));
      day.disabled = iso < TODAY_ISO;
      if (iso === TODAY_ISO) day.classList.add('is-today');
      if (iso === range.from) day.classList.add('is-start');
      if (iso === range.to) day.classList.add('is-end');
      if (range.from && range.to && iso > range.from && iso < range.to) day.classList.add('in-range');
      day.addEventListener('click', () => pick(iso));
      col.grid.appendChild(day);
    }
  }

  function render() {
    prev.disabled = month <= thisMonth;
    cols.forEach((col, i) => fillMonth(col, new Date(month.getFullYear(), month.getMonth() + i, 1)));

    if (!range.from) {
      hint.textContent = 'Pick a start date';
    } else if (!range.to) {
      hint.textContent = 'Pick an end date, or click outside';
    } else {
      const nights = nightsBetween(range.from, range.to) || 0;
      hint.textContent = `${nights} ${nights === 1 ? 'night' : 'nights'}`;
    }
  }

  prev.addEventListener('click', () => {
    month = new Date(month.getFullYear(), month.getMonth() - 1, 1);
    render();
  });
  next.addEventListener('click', () => {
    month = new Date(month.getFullYear(), month.getMonth() + 1, 1);
    render();
  });

  render();

  return {
    render,
    show(date) {
      month = new Date(date.getFullYear(), date.getMonth(), 1);
      render();
    },
  };
}


/* ---------- place suggestions (From and To fields) ---------- */

// A typed field with a list of matching places. resolve() returns the place typed.
// With the page's full list the field also asks the server, which knows every airport; the built-in matches show first
// and the server's answer, best match first, replaces them a moment later.
const PLACE_SEARCH_DELAY_MS = 180;
const PLACE_ROWS = 8;

// The grey line under a place: its country, and for an airport the airport's name
// Under a place in a list: its country, and how many airports a city has when it has more than one (a city covers all of them,
// so an airport is never named: "Beijing · China · 2 airports")
function placeNote(place) {
  if (place.kind === 'country' || (!place.country && !place.airport)) return place.country || 'Country';
  const count = Array.isArray(place.airports) ? place.airports.length : 0;
  return [place.country, count > 1 ? `${count} airports` : ''].filter(Boolean).join(' · ');
}

function setupPlaceCombo(wrap, input, menu, places = PLACES, onPick = null) {
  const remote = places === PLACES;
  let timer = null;
  let token = 0;

  function close() {
    token += 1;
    clearTimeout(timer);
    menu.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  }

  function draw(rows) {
    menu.replaceChildren();
    if (!rows.length) {
      const none = el('p', 'No match. Try a city, an airport or a country.');
      none.className = 'menu-empty';
      menu.appendChild(none);
    } else {
      const list = el('div');
      list.className = 'menu-list';
      rows.forEach((place) => {
        const option = el('button');
        option.type = 'button';
        option.className = 'menu-option';
        option.append(el('span', place.name), el('small', placeNote(place)));
        option.addEventListener('click', () => {
          const picked = rememberPlace(place) || place;
          input.value = picked.name;
          close();
          if (onPick) onPick(picked);
        });
        list.appendChild(option);
      });
      menu.appendChild(list);
    }
    menu.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    lift(menu, wrap, { align: 'left', placement: menu.dataset.placement || 'down' });
  }

  function localRows(query) {
    const q = query.trim().toLowerCase();
    return places.filter((place) => !q || place.name.toLowerCase().includes(q));
  }

  function open(query) {
    draw(localRows(query).slice(0, PLACE_ROWS));
    clearTimeout(timer);
    token += 1;
    const mine = token;
    if (!remote || query.trim().length < 2) return;
    timer = setTimeout(async () => {
      const found = await searchPlaces(query);
      if (mine !== token || menu.hidden || !found.length) return;
      const names = new Set(found.map((r) => r.name.toLowerCase()));
      const extra = localRows(query).filter((p) => !names.has(p.name.toLowerCase()));
      draw(found.concat(extra).slice(0, PLACE_ROWS));
    }, PLACE_SEARCH_DELAY_MS);
  }

  input.addEventListener('focus', () => open(input.value));
  input.addEventListener('input', () => open(input.value));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close();
  });
  wrap.addEventListener('click', (event) => {
    if (event.target !== input && !menu.contains(event.target)) input.focus();
  });
  document.addEventListener('click', (event) => {
    if (!wrap.contains(event.target) && !menu.contains(event.target)) close();
  });

  return { close, resolve: () => findPlaceIn(input.value, places) };
}

/* ---------- travellers picker (used by every search bar) ---------- */

function setupTravellers(wrap, opts = {}) {
  const MAX = 9;
  // With data-origins, every traveller also has the place they fly from (Book flights)
  const withOrigin = wrap.dataset.origins === 'true';
  const changed = () => { if (opts.onChange) opts.onChange(); };
  const trigger = wrap.querySelector('[data-role="trigger"]');
  const summary = wrap.querySelector('[data-role="summary"]');
  const pop = wrap.querySelector('[data-role="pop"]');
  const count = wrap.querySelector('[data-role="count"]');
  const list = wrap.querySelector('[data-role="list"]');
  const add = wrap.querySelector('[data-role="add"]');
  const done = wrap.querySelector('[data-role="done"]');

  // Each traveller is a country object from COUNTRIES, or null when no nationality is given.
  let travellers = [null];
  // The name of each traveller, when one is given or a saved traveller is picked
  let names = [''];
  // The place each traveller flies from, when the picker asks for it
  let origins = [null];
  // The last traveller was taken off on purpose (allowEmpty): the bar stays empty and "you" is not put back
  let cleared = false;

  // The nationality lists are pop-ups of their own; they are tracked here because they leave the traveller list
  const flagMenus = new Set();

  function closeFlagMenus() {
    flagMenus.forEach((menu) => {
      menu.hidden = true;
    });
    flagMenus.clear();
    list.querySelectorAll('.flag-menu').forEach((menu) => {
      menu.hidden = true;
    });
    list.querySelectorAll('.pass-flag').forEach((button) => {
      button.setAttribute('aria-expanded', 'false');
    });
  }

  const setOpen = makePopover(wrap, trigger, pop, closeFlagMenus);

  function buildFlagMenu(menu, index, flagButton) {
    menu.replaceChildren();

    const search = el('input');
    search.type = 'search';
    search.className = 'flag-search';
    search.placeholder = 'Search country';
    search.setAttribute('aria-label', 'Search countries');

    const options = el('ul');
    options.className = 'flag-options';

    function choose(country) {
      travellers[index] = country;
      render(index);
    }

    function renderOptions(query) {
      const q = query.trim().toLowerCase();
      const current = travellers[index];
      const rows = [{ name: 'No nationality given', country: null }]
        .concat(COUNTRIES.map((c) => ({ name: c.name, country: c })))
        .filter((row) => !q || row.name.toLowerCase().includes(q));

      options.replaceChildren();
      rows.forEach((row) => {
        const item = el('li');
        const option = el('button');
        option.type = 'button';
        option.className = 'flag-option';
        option.appendChild(row.country ? flagImage(row.country.code) : emptyFlag('–'));
        option.appendChild(el('span', row.name));

        const selected = row.country
          ? current !== null && current.code === row.country.code
          : current === null;
        if (selected) option.classList.add('is-current');

        option.addEventListener('click', () => choose(row.country));
        item.appendChild(option);
        options.appendChild(item);
      });
    }

    search.addEventListener('input', () => renderOptions(search.value));
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') event.preventDefault();
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeFlagMenus();
        flagButton.focus();
      }
    });

    menu.append(search, options);
    renderOptions('');
  }

  // The line on the bar: with origins, who flies and from where
  function summarise() {
    const n = travellers.length;
    count.textContent = String(n);
    if (n === 0) {
      summary.textContent = 'Add passengers';
    } else if (withOrigin && n === 1) {
      // the name when there is one, otherwise the city they fly from
      summary.textContent = names[0] || (origins[0] && origins[0].name) || 'Where from?';
    } else if (withOrigin) {
      summary.textContent = `${n} passengers`;
    } else {
      summary.textContent = `${n} ${n === 1 ? 'traveller' : 'travellers'}`;
    }
  }

  function render(focusIndex) {
    closeFlagMenus();
    list.replaceChildren();

    travellers.forEach((country, index) => {
      const row = el('li');
      row.className = 'pass';

      const name = el('input');
      name.className = 'pass-name pass-name-input';
      name.value = names[index] || '';
      name.placeholder = `Traveller ${index + 1}`;
      name.autocomplete = 'off';
      name.setAttribute('aria-label', `Name of traveller ${index + 1}`);
      name.addEventListener('input', () => { names[index] = name.value; });
      if (typeof attachTravellerSuggest === 'function') {
        attachTravellerSuggest(name, (picked) => {
          names[index] = picked.name;
          travellers[index] = picked.nationalities[0] || null;
          if (withOrigin && picked.origin) origins[index] = picked.origin;
          render();
        }, () => names.filter((n, i) => i !== index && n));
      }

      const actions = el('div');
      actions.className = 'pass-actions';

      const remove = el('button', '×');
      remove.type = 'button';
      remove.className = 'pass-remove';
      remove.setAttribute('aria-label', `Remove traveller ${index + 1}`);
      remove.disabled = travellers.length === 1 && !opts.allowEmpty;
      remove.addEventListener('click', () => {
        travellers.splice(index, 1);
        names.splice(index, 1);
        origins.splice(index, 1);
        if (!travellers.length) cleared = true;
        render();
      });

      const flagButton = el('button');
      flagButton.type = 'button';
      flagButton.className = 'pass-flag';
      flagButton.setAttribute('aria-haspopup', 'listbox');
      flagButton.setAttribute('aria-expanded', 'false');
      flagButton.setAttribute(
        'aria-label',
        `Nationality for traveller ${index + 1}: ${country ? country.name : 'not set'}`
      );
      flagButton.appendChild(country ? flagImage(country.code) : emptyFlag());

      const menu = el('div');
      menu.className = 'flag-menu';
      menu.hidden = true;

      flagButton.addEventListener('click', () => {
        const wasOpen = !menu.hidden;
        closeFlagMenus();
        if (!wasOpen) {
          buildFlagMenu(menu, index, flagButton);
          menu.hidden = false;
          flagButton.setAttribute('aria-expanded', 'true');
          // The list opens as a pop-up of its own, beside its flag, and closes on an outside click
          flagMenus.add(menu);
          lift(menu, flagButton, { align: 'right', placement: 'auto', width: 260 });
          menu.querySelector('.flag-search').focus();
        }
      });

      actions.append(remove, flagButton);
      row.append(name, actions, menu);

      if (withOrigin) {
        row.classList.add('has-from');
        const from = el('div');
        from.className = 'pass-from';
        const label = el('span', 'Flies from');
        label.className = 'pass-from-label';
        const input = el('input');
        input.type = 'text';
        input.className = 'pass-from-input';
        input.placeholder = 'City or country';
        input.autocomplete = 'off';
        input.value = origins[index] ? origins[index].name : '';
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-label', `Traveller ${index + 1} flies from`);
        const menuBox = el('div');
        menuBox.className = 'pop pop-menu align-left pass-from-menu';
        menuBox.hidden = true;
        menuBox.setAttribute('role', 'listbox');
        from.append(label, input, menuBox);
        const combo = setupPlaceCombo(from, input, menuBox, PLACES, (picked) => {
          origins[index] = picked;
          summarise();
          changed();
        });
        input.addEventListener('change', () => {
          origins[index] = combo.resolve() || null;
          summarise();
          changed();
        });
        row.appendChild(from);
      }
      list.appendChild(row);
    });

    renderSaved();
    summarise();
    add.disabled = travellers.length >= MAX;
    changed();

    if (focusIndex !== undefined && list.children[focusIndex]) {
      list.children[focusIndex].querySelector('.pass-flag').focus();
    }
  }

  // Your saved travellers, one tap each, above the list
  const saved = el('div');
  saved.className = 'pass-saved';
  list.parentNode.insertBefore(saved, list);
  function renderSaved() {
    const people = typeof commonTravellers === 'function' ? commonTravellers().filter((t) => !names.includes(t.name)) : [];
    saved.hidden = !people.length;
    if (!people.length) return;
    const label = el('span', 'Add your travellers');
    label.className = 'pass-saved-label';
    const chips = el('div');
    chips.className = 'pass-saved-chips';
    people.forEach((t) => {
      const chip = el('button');
      chip.type = 'button';
      chip.className = 'pass-saved-chip';
      chip.append(avatarFor(t.name, t.tone, 'sm'), el('span', t.you ? 'You' : t.name));
      chip.addEventListener('click', (event) => {
        // The chip is redrawn, so the click must not reach the closes-on-outside-click listener
        event.stopPropagation();
        const country = t.nationalities[0] || null;
        // The first, still empty traveller is taken by the pick; otherwise a row is added
        cleared = false;
        const empty = names.findIndex((n, i) => !n && travellers[i] === null && !origins[i]);
        if (empty >= 0) {
          names[empty] = t.name;
          travellers[empty] = country;
          origins[empty] = t.origin || null;
        } else if (travellers.length < MAX) {
          names.push(t.name);
          travellers.push(country);
          origins.push(t.origin || null);
        }
        render();
      });
      chips.appendChild(chip);
    });
    saved.replaceChildren(label, chips);
  }

  // Signing in after the page loads: the saved travellers appear the next time the list opens
  trigger.addEventListener('click', renderSaved);

  add.addEventListener('click', () => {
    if (travellers.length >= MAX) return;
    cleared = false;
    travellers.push(null);
    names.push('');
    origins.push(null);
    render();
    // Open the new traveller's nationality list straight away.
    list.children[travellers.length - 1].querySelector('.pass-flag').click();
  });

  done.addEventListener('click', () => {
    setOpen(false);
    trigger.focus();
  });

  // The first traveller is always you, as long as nothing else was typed there
  function seedYou() {
    if (!withOrigin || typeof commonTravellers !== 'function' || cleared) return;
    if (names.some(Boolean) || travellers.some(Boolean) || origins.some(Boolean)) return;
    const you = commonTravellers().find((t) => t.you);
    if (!you) return;
    names = [you.name];
    travellers = [you.nationalities[0] || null];
    origins = [you.origin || null];
    render();
  }
  trigger.addEventListener('click', seedYou);

  render();
  seedYou();

  return {
    list: () => travellers.slice(),
    names: () => names.slice(),
    origins: () => origins.slice(),
    refresh: () => render(),
    seedYou,
    // Put a whole group in at once (a search handed over from another bar)
    set(group) {
      cleared = group.names.length === 0;
      names = group.names.slice();
      travellers = group.countries.slice();
      origins = group.origins.slice();
      render();
    },
  };
}

function flagImage(code) {
  const img = el('img');
  img.className = 'flag';
  img.src = `https://flagcdn.com/w80/${code}.png`;
  img.alt = '';
  img.width = 28;
  img.height = 28;
  img.loading = 'lazy';
  return img;
}

function emptyFlag(symbol = '+') {
  const span = el('span', symbol);
  span.className = 'flag-empty';
  span.setAttribute('aria-hidden', 'true');
  return span;
}

/* ---------- price filter: Flights or Trip, and a maximum per person ---------- */

// wrap holds the label with the Flights / Trip buttons; trigger, summary, pop, range and out are the field parts.
function setupPrice({ wrap, trigger, summary, pop, range, out, onChange }) {
  const state = { mode: 'flight', max: null };
  makePopover(wrap, trigger, pop, null);

  function sync() {
    wrap.querySelectorAll('[data-mode]').forEach((button) => {
      const on = button.dataset.mode === state.mode;
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-pressed', String(on));
    });
    const text = state.max === null ? 'Any price' : `Up to ${euro(state.max)}`;
    summary.textContent = text;
    out.textContent = text;
  }

  wrap.querySelectorAll('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      state.mode = button.dataset.mode;
      sync();
      onChange(state);
    });
  });

  range.addEventListener('input', () => {
    const value = Number(range.value);
    state.max = value >= Number(range.max) ? null : value;
    sync();
    onChange(state);
  });

  sync();
  return state;
}

/* ---------- every map redraws when its box changes size (full screen, a phone's toolbars, a panel opening) ---------- */
if (typeof L !== 'undefined' && L.Map && typeof ResizeObserver === 'function') {
  L.Map.addInitHook(function watchSize() {
    const map = this;
    let frame = 0;
    const watch = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (map._container && map._container.isConnected) map.invalidateSize({ pan: false }); });
    });
    watch.observe(map.getContainer());
    map.on('unload', () => watch.disconnect());
  });
}

// A spinner with a line of text, where a card's details are still coming
function infoSpinner(text) {
  const box = el('div');
  box.className = 'info-spin';
  const spin = el('span');
  spin.className = 'fl-spinner';
  box.append(spin, el('span', text || 'Loading'));
  return box;
}

/* ---------- hover cards are for a mouse: a finger's tap also sends a hover, and on a phone the hover card would flash
   (the laptop's small card) before the real one, or even swallow the tap ---------- */
function canHover() {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches && !window.matchMedia('(max-width: 760px)').matches;
}

/* ---------- full screen for any tool with a map ---------- */

const FULLSCREEN_TOOLS = [];

function setupFullscreen(tool, button, onChange) {
  function set(on) {
    // on a phone the page under a full-screen map keeps its height, so it does not jump (nor the browser's bars, nor the tab bar)
    const holder = tool.parentElement;
    if (holder && on && !tool.classList.contains('is-fullscreen') && window.matchMedia('(max-width: 760px)').matches) holder.style.minHeight = `${holder.offsetHeight}px`;
    if (holder && !on) holder.style.minHeight = '';
    tool.classList.toggle('is-fullscreen', on);
    button.setAttribute('aria-pressed', String(on));
    const label = on ? 'Exit full screen' : 'Full screen';
    button.setAttribute('aria-label', label);
    button.title = label;
    onChange();
  }

  button.addEventListener('click', () => set(!tool.classList.contains('is-fullscreen')));
  FULLSCREEN_TOOLS.push({ tool, set });
  return set;
}

// Another screen can open a tool already in full screen (a full-screen Explore map leads to a full-screen Book flights map)
window.setToolFullscreen = (tool, on) => {
  const entry = FULLSCREEN_TOOLS.find((t) => t.tool === tool);
  if (entry && entry.tool.classList.contains('is-fullscreen') !== on) entry.set(on);
};

// A phone's toolbars change the screen's height: a full-screen map is measured again so it reaches the bottom
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', () => {
    if (FULLSCREEN_TOOLS.some(({ tool }) => tool.classList.contains('is-fullscreen')) && typeof window.mvRefreshMaps === 'function') window.mvRefreshMaps();
  });
}

// Leaving the screen (a tab in the bottom bar, a link) closes a full-screen map
window.addEventListener('hashchange', () => {
  FULLSCREEN_TOOLS.forEach(({ tool, set }) => { if (tool.classList.contains('is-fullscreen')) set(false); });
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  FULLSCREEN_TOOLS.forEach(({ tool, set }) => {
    if (tool.classList.contains('is-fullscreen')) set(false);
  });
});

/* ---------- picture album: one picture at a time, left and right to browse ---------- */

function makeAlbum(items) {
  const album = el('div');
  album.className = 'album';

  const frame = el('div');
  frame.className = 'album-frame';
  const photo = el('div');
  photo.className = 'album-photo';
  const route = el('div');
  route.className = 'album-route';
  route.hidden = true;
  let routeView = null;

  const prev = el('button');
  prev.type = 'button';
  prev.className = 'album-nav prev';
  prev.setAttribute('aria-label', 'Previous picture');
  prev.innerHTML = ICON_LEFT;
  const next = el('button');
  next.type = 'button';
  next.className = 'album-nav next';
  next.setAttribute('aria-label', 'Next picture');
  next.innerHTML = ICON_RIGHT;

  const foot = el('div');
  foot.className = 'album-foot';
  const caption = el('span');
  caption.className = 'album-caption';
  const dots = el('div');
  dots.className = 'album-dots';
  const dotEls = items.map(() => {
    const dot = el('span');
    dot.className = 'album-dot';
    dots.appendChild(dot);
    return dot;
  });

  const single = items.length < 2;
  if (single) dots.hidden = true;
  let index = 0;

  function show(i) {
    index = (i + items.length) % items.length;
    const item = items[index];
    const token = index;
    if (item.route) {
      photo.hidden = true;
      route.hidden = false;
      if (!routeView) routeView = makeRouteView(route, item.route);
      routeView.show();
    } else {
      route.hidden = true;
      photo.hidden = false;
      photo.style.backgroundImage = '';
      loadPlacePhoto(item.wiki, item.title, item.subtitle).then((url) => {
        if (url && token === index) photo.style.backgroundImage = `url("${url}")`;
      });
    }
    caption.textContent = `${items.length > 1 ? `${index + 1} of ${items.length} · ` : ''}${item.title}${item.subtitle ? ` · ${item.subtitle}` : ''}`;
    dotEls.forEach((dot, k) => dot.classList.toggle('is-on', k === index));
    // No more than six circles at a time: the window follows the picture shown
    if (dotEls.length > 6) {
      const from = Math.max(0, Math.min(dotEls.length - 6, index - 2));
      dotEls.forEach((dot, k) => { dot.hidden = k < from || k >= from + 6; });
    }
  }

  prev.addEventListener('click', () => show(index - 1));
  next.addEventListener('click', () => show(index + 1));

  // A swipe on the picture also moves to the next or previous one.
  let startX = null;
  frame.addEventListener('pointerdown', (event) => {
    startX = event.clientX;
  });
  frame.addEventListener('pointerup', (event) => {
    if (startX === null || single) return;
    const dx = event.clientX - startX;
    startX = null;
    if (Math.abs(dx) > 40) show(index + (dx < 0 ? 1 : -1));
    // On a phone a tap on a trip card's picture shows the next one (the last is the map)
    else if (Math.abs(dx) < 8 && album.classList.contains('hinge-photos') && window.matchMedia('(max-width: 760px)').matches && !event.target.closest('button, .album-route')) show(index + 1);
  });

  prev.hidden = single;
  next.hidden = single;
  frame.append(photo, route, prev, next);
  foot.append(caption, dots);
  album.append(frame, foot);
  show(0);
  return album;
}
