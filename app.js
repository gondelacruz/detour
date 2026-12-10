/* Detour: page and tool routing, Book flights, Find destinations, Find me a layover,
   the booking page and Review my plans. The URL keeps the page and the tool,
   for example #plan/destinations, so a reload stays where you were. */

const VIEWS = {
  home: 'Home',
  plan: 'Plan a trip',
  review: 'Review my plans',
  book: 'Book your trip',
  privacy: 'Privacy',
  account: 'Account',
  itinerary: 'Itinerary',
  join: 'Join a trip',
  explore: 'Explore',
};

const PLAN_TOOLS = ['dashboard', 'plan-my-trip', 'flights', 'destinations', 'layover', 'meet', 'visa', 'ai-planner', 'tracker'];
const REVIEW_ITEMS = ['trips', 'itineraries'];
const lastTool = { plan: 'plan-my-trip', review: 'trips' };
const MAPS = [];   // every map on the page, so each can be resized when its page shows

// Phones get their own layout (the side menu becomes a drawer, forms sit on top); 760px matches styles.css.
function isPhone() {
  return window.matchMedia('(max-width: 760px)').matches;
}

function go(path) {
  window.location.hash = path;
}

function showView() {
  const [key, sub] = window.location.hash.replace('#', '').split('/');
  if (key === 'review' && sub === 'tracker') { window.location.replace('#plan/tracker'); return; }   // the tracker moved to Plan a trip
  const view = Object.prototype.hasOwnProperty.call(VIEWS, key) ? key : 'home';

  document.querySelectorAll('[data-view]').forEach((section) => {
    section.hidden = section.dataset.view !== view;
  });

  if (view === 'plan') {
    lastTool.plan = PLAN_TOOLS.includes(sub) ? sub : 'plan-my-trip';
    showTool(lastTool.plan);
  }

  if (view === 'review') {
    lastTool.review = REVIEW_ITEMS.includes(sub) ? sub : 'trips';
    showReview(lastTool.review);
  }

  if (view !== 'itinerary' && typeof ipLeave === 'function') ipLeave();    // stop looking places up for a map nobody sees
  if (view === 'itinerary') showItinerary(sub);
  if (view === 'join') showJoin(sub);
  if (view === 'book') renderBook();
  if (view === 'account') showAccount(sub);

  // The tabs open the place you were last in.
  const tab = view === 'book' ? 'plan' : view === 'itinerary' || view === 'join' ? 'review' : view;
  document.querySelectorAll('[data-tab]').forEach((link) => {
    if (link.dataset.tab === tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  // The Plan a trip tab always opens the dashboard
  document.querySelector('[data-tab="plan"]').href = '#plan/dashboard';
  document.querySelector('[data-tab="review"]').href = `#review/${lastTool.review}`;

  document.body.dataset.screen = view;
  document.title = view === 'home' ? 'Detour' : `Detour · ${VIEWS[view]}`;
  if (view === 'plan' || view === 'book') MAPS.forEach((m) => m.invalidate());
  window.scrollTo({ top: 0 });
}

window.addEventListener('hashchange', showView);

function showTool(name) {
  document.querySelectorAll('[data-tool-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.toolPanel !== name;
  });
  document.querySelectorAll('[data-tool]').forEach((button) => {
    const also = (button.dataset.also || '').split(' ');
    if (button.dataset.tool === name || also.includes(name)) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });

  if (name === 'destinations') ensureDestMap();
  if (name === 'layover') ensureLayMap();
  if (name === 'meet') ensureMeetMap();
  if (name === 'visa') ensureVisaMap();
  if (typeof mvRefreshMaps === 'function') mvRefreshMaps();
  if (name === 'ai-planner') showPlanner();
  if (name === 'dashboard') renderDashboard();
  if (name === 'tracker' && typeof renderTrackerTool === 'function') renderTrackerTool();

  // The menu tucks away once a tool is chosen; only the dashboard keeps it open.
  const layout = document.querySelector('[data-view="plan"] .layout');
  if (layout) {
    // On a phone the menu is a drawer, so it starts shut on every page.
    const compact = name !== 'dashboard' || isPhone();
    layout.classList.toggle('is-collapsed', compact);
    const toggle = layout.querySelector('.sidebar-toggle');
    const label = compact ? 'Show menu' : 'Hide menu';
    toggle.setAttribute('aria-expanded', String(!compact));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  }
}

function showReview(name) {
  document.querySelectorAll('[data-review-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.reviewPanel !== name;
  });
  document.querySelectorAll('[data-review]').forEach((button) => {
    if (button.dataset.review === name) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });
  if (typeof renderReview === 'function') renderReview(name);
}

document.querySelectorAll('[data-tool]').forEach((button) => {
  button.addEventListener('click', () => go(`plan/${button.dataset.tool}`));
});

document.querySelectorAll('[data-review]').forEach((button) => {
  button.addEventListener('click', () => go(`review/${button.dataset.review}`));
});

/* ---------- shared bits for the tools ---------- */

function showNote(node, text) {
  node.textContent = text;
  node.hidden = false;
  node.dataset.kind = '';
}

// A row in a trip summary: a stop with an undo icon, or the start (no undo).
function stopRow(label, index, onUndo) {
  const row = el('li');
  const name = el('span', index === null ? `Start from ${label}` : `${index + 1}. ${label}`);
  if (index === null) name.className = 'is-start';
  row.appendChild(name);

  if (index !== null) {
    const undo = el('button');
    undo.type = 'button';
    undo.className = 'undo';
    undo.title = `Undo ${label}`;
    undo.setAttribute('aria-label', `Undo stop ${index + 1}: ${label}`);
    undo.innerHTML = UNDO_ICON;
    undo.addEventListener('click', () => onUndo(index));
    row.appendChild(undo);
  }
  return row;
}

// A small list card in the corner of a map: title, rows and buttons.
function summaryCard(node, children) {
  node.replaceChildren(...children);
  node.hidden = false;
}

function nearbyCities(city, n, pool) {
  return pool
    .filter((other) => other !== city)
    .map((other) => ({ other, d: (other.lat - city.lat) ** 2 + (other.lon - city.lon) ** 2 }))
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map((row) => row.other);
}

/* ---------- book flights ---------- */

const flightForm = $('flight-form');
const flightTravellers = setupTravellers(flightForm.querySelector('[data-picker="travellers"]'), {
  // The first passenger's origin is where the flight starts
  onChange: () => {
    const input = document.getElementById('from-input');
    let first = null;
    try { first = flightTravellers.origins().find(Boolean); } catch (e) { return; }   // the picker is still being built
    if (input) input.value = first ? first.name : '';
    if (first) markFlightMissing(flightForm.querySelector('[data-picker="travellers"]'), false);
  },
});
const tripSelect = $('trip-select');
const departInput = $('depart-input');
const returnInput = $('return-input');
const resultBox = $('flight-result');
const flightArt = $('flight-art');

// The From and To fields suggest cities, airports and countries, as the destinations search does.
setupPlaceCombo($('from-wrap'), $('from-input'), $('from-list'));
setupPlaceCombo($('to-wrap'), $('to-input'), $('to-list'));

const FLIGHT = { range: { from: '', to: '' } };

const flightPrice = setupPrice({
  wrap: $('flight-price-wrap'),
  trigger: $('flight-price-btn'),
  summary: $('flight-price-summary'),
  pop: $('flight-price-pop'),
  range: $('flight-max'),
  out: $('flight-max-out'),
  onChange: () => {},
});

const flightDatesBtn = $('flight-dates-btn');
const flightDatesPop = $('flight-dates-pop');
const flightDatesSummary = $('flight-dates-summary');
const setFlightDatesOpen = makePopover($('flight-dates-wrap'), flightDatesBtn, flightDatesPop, () => updateFlightDates());

function isOneWay() {
  return tripSelect.value === 'oneway';
}

// One range drives both fields. A one-way trip only uses the start date.
function updateFlightDates() {
  // one day is a one-way flight, two days are a return
  tripSelect.value = FLIGHT.range.from && !FLIGHT.range.to ? 'oneway' : 'return';
  departInput.value = FLIGHT.range.from;
  returnInput.value = FLIGHT.range.to;
  if (!FLIGHT.range.from) flightDatesSummary.textContent = 'Pick dates';
  else if (!FLIGHT.range.to) flightDatesSummary.textContent = `${formatDate(FLIGHT.range.from)} · one way`;
  else flightDatesSummary.textContent = datesLabel(FLIGHT.range);
}

const flightCal = makeRangeCalendar($('flight-cal'), FLIGHT.range, () => {
  updateFlightDates();
  // two days close the calendar; one day is a one-way flight, closed by clicking away or searching
  if (FLIGHT.range.from && FLIGHT.range.to && !(typeof BOOK_DYN !== 'undefined' && BOOK_DYN.on)) setFlightDatesOpen(false);
});

flightDatesBtn.addEventListener('click', () => {
  if (!flightDatesPop.hidden) flightCal.show(FLIGHT.range.from ? parseIso(FLIGHT.range.from) : new Date());
});



tripSelect.addEventListener('change', updateFlightDates);
updateFlightDates();

/* ---------- the flight list ---------- */

const FLIGHT_CARRIERS = ['Iberia', 'Air France', 'KLM', 'Lufthansa', 'Turkish Airlines', 'Emirates', 'Qatar Airways', 'Ryanair'];

// Numbers that repeat for the same text, so a route keeps the same sample fares each time it is searched.
function seededRandom(text) {
  let state = 0;
  for (const ch of text) state = (Math.imul(state, 31) + ch.codePointAt(0)) | 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return (state >>> 0) / 4294967296;
  };
}

// Minutes from midnight as HH:MM, wrapping past midnight.
function clockText(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

// Sample flights for a search: six options with different stops and times.
// Real fares come with the flight data source.
const CARRIER_INFO = {
  Iberia: { code: 'IB', hub: 'Madrid', colour: '#c8102e', budget: false },
  'Air France': { code: 'AF', hub: 'Paris', colour: '#002157', budget: false },
  KLM: { code: 'KL', hub: 'Amsterdam', colour: '#00a1de', budget: false },
  Lufthansa: { code: 'LH', hub: 'Frankfurt', colour: '#05164d', budget: false },
  'Turkish Airlines': { code: 'TK', hub: 'Istanbul', colour: '#c70a0c', budget: false },
  Emirates: { code: 'EK', hub: 'Dubai', colour: '#b5121b', budget: false },
  'Qatar Airways': { code: 'QR', hub: 'Doha', colour: '#5c0632', budget: false },
  Ryanair: { code: 'FR', hub: 'Milan', colour: '#073590', budget: true },
};
// Any airline a live search returns: the known ones keep their colours, the rest get a code and a steady colour
const CARRIER_PALETTE = ['#1c5d99', '#7a3e9d', '#0f7b6c', '#b5453a', '#a26a00', '#3b6e22', '#6b4f2a', '#2a4d69'];
function carrierInfo(name, flightNumber) {
  if (CARRIER_INFO[name]) return CARRIER_INFO[name];
  const code = (flightNumber || '').split(' ')[0] || (name || '??').replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase();
  let hash = 0;
  for (const ch of name || '') hash = (hash * 31 + ch.codePointAt(0)) | 0;
  return { code: code.slice(0, 2) || '??', hub: '', colour: CARRIER_PALETTE[Math.abs(hash) % CARRIER_PALETTE.length], budget: false };
}
const SECOND_HUBS = ['Vienna', 'Zurich', 'Munich', 'Rome', 'Athens', 'Warsaw', 'Lisbon'];
const AIRPORT_CODES = {
  Dubai: 'DXB', 'Abu Dhabi': 'AUH', Doha: 'DOH', Istanbul: 'IST', Madrid: 'MAD', Barcelona: 'BCN', Paris: 'CDG', London: 'LHR',
  Amsterdam: 'AMS', Frankfurt: 'FRA', Munich: 'MUC', Zurich: 'ZRH', Vienna: 'VIE', Rome: 'FCO', Milan: 'MXP', Athens: 'ATH',
  Lisbon: 'LIS', Porto: 'OPO', Warsaw: 'WAW', Kraków: 'KRK', Prague: 'PRG', Budapest: 'BUD', Berlin: 'BER', Copenhagen: 'CPH',
  Tbilisi: 'TBS', Baku: 'GYD', Yerevan: 'EVN', Amman: 'AMM', Cairo: 'CAI', Marrakesh: 'RAK', Tokyo: 'HND', Seoul: 'ICN',
  Beijing: 'PEK', Shanghai: 'PVG', 'Hong Kong': 'HKG', Singapore: 'SIN', Bangkok: 'BKK', Bali: 'DPS', Delhi: 'DEL', Mumbai: 'BOM',
  'New York': 'JFK', 'Los Angeles': 'LAX', Mexico: 'MEX', 'Mexico City': 'MEX', Bogotá: 'BOG', Lima: 'LIM', 'Buenos Aires': 'EZE',
  Nairobi: 'NBO', 'Cape Town': 'CPT', Sydney: 'SYD',
};

function airportCode(city) {
  if (AIRPORT_CODES[city]) return AIRPORT_CODES[city];
  return (city || '???').normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
}

// One way of a trip: departure, length, and the stops on the way
function makeLeg(rnd, carrier, stops, km, from, to) {
  const info = CARRIER_INFO[carrier];
  // Stops are never at either end of the leg, and never twice in the same place
  const free = (place, taken) => place !== from && place !== to && !taken.includes(place);
  const hubs = [];
  if (stops >= 1) {
    const pool = SECOND_HUBS.filter((h) => free(h, hubs));
    hubs.push(free(info.hub, hubs) ? info.hub : pool[Math.floor(rnd() * pool.length)]);
  }
  if (stops >= 2) {
    const pool = SECOND_HUBS.filter((h) => free(h, hubs));
    hubs.push(pool[Math.floor(rnd() * pool.length)]);
  }
  const depart = Math.round((300 + rnd() * 960) / 5) * 5;
  const flying = Math.round((km / 800 + 0.9) * 60) + stops * 25;
  const layovers = hubs.map(() => Math.round((55 + rnd() * 150) / 5) * 5);
  const minutes = flying + layovers.reduce((x, y) => x + y, 0);

  // The flights that make up the leg; their lengths add up to the flying time exactly
  const points = [from, ...hubs, to];
  const count = points.length - 1;
  let clock = depart;
  let left = flying;
  const segments = points.slice(1).map((place, i) => {
    const length = i === count - 1 ? left : Math.round(flying / count / 5) * 5;
    left -= length;
    const segment = {
      from: points[i],
      to: place,
      depart: clock,
      arrive: clock + length,
      number: `${info.code} ${100 + Math.floor(rnd() * 880)}`,
      length,
      layover: layovers[i] || 0,
    };
    clock += length + (layovers[i] || 0);
    return segment;
  });
  return { depart, minutes, stops, hubs, segments };
}

function flightOptions(from, to, nights, serverFare = null) {
  const rnd = seededRandom(`${from}|${to}`);
  const a = cityNamed(from);
  const b = cityNamed(to);
  const km = a && b ? dashKm(a, b) : 900 + rnd() * 7000;
  // A fare found by real searches is the floor of what is shown; without one the distance formula stands in
  const base = serverFare ? serverFare.flight : 70 + km * 0.09;
  const spread = () => (serverFare ? 1 + rnd() * 0.35 : 0.85 + rnd() * 0.4);
  const guess = Math.round(35 + rnd() * 95);
  const nightly = serverFare && serverFare.stay ? Math.round(serverFare.stay) : guess;
  const rows = [];
  for (let i = 0; i < 6; i += 1) {
    const stops = i % 3;
    const carrier = FLIGHT_CARRIERS[Math.floor(rnd() * FLIGHT_CARRIERS.length)];
    const out = makeLeg(rnd, carrier, stops, km, from, to);
    const back = nights ? makeLeg(rnd, carrier, stops, km, to, from) : null;
    rows.push({
      id: `${carrier}-${i}`,
      carrier,
      stops,
      out,
      back,
      depart: out.depart,
      minutes: out.minutes + (back ? back.minutes : 0),
      ticket: Math.round((base * (nights ? 1.7 : 1) * (1 + stops * 0.04) * spread()) / 5) * 5,
      nightly,
      stay: nights ? nights * nightly : null,
      extras: extrasFor(serverFare, nights),
      co2: Math.round((km * (back ? 2 : 1) * 0.09 * (1 + stops * 0.08)) / 5) * 5,
    });
  }
  return rows;
}

// Real options from a live search, in the same shape as the sample rows so the cards can show either
function liveFlightRows(live, search, nights) {
  const fare = search.serverFare;
  const nightly = fare && fare.stay ? Math.round(fare.stay) : Math.round(35 + seededRandom(`${search.from}|${search.to}`)() * 95);
  return live.options.map((o, i) => ({
    id: `live-${i}-${String((o.segments[0] || {}).number || '').replace(/\s/g, '')}`,
    live: true,
    best: !!o.best,
    carrier: o.carrier,
    discountCarrier: (o.airlines && o.airlines[0]) || o.carrier,
    stops: o.stops,
    out: {
      depart: o.depart,
      arrive: o.arrive,
      minutes: o.minutes,
      stops: o.stops,
      hubs: o.hubs,
      segments: o.segments.map((s) => ({
        from: s.from, to: s.to, fromName: s.from_name, toName: s.to_name, depart: s.depart, arrive: s.arrive,
        number: s.number, airline: s.airline, length: s.length, layover: s.layover,
      })),
    },
    back: null,
    depart: o.depart,
    minutes: o.minutes,
    ticket: o.price,
    nightly,
    stay: nights ? nights * nightly : null,
    extras: extrasFor(fare, nights),
    co2: o.co2_kg ? o.co2_kg * (search.back ? 2 : 1) : null,
    details: o.details || [],
    googleUrl: o.google_url || null,
  }));
}

function flightPriceCell(label, figure) {
  const cell = el('div');
  cell.className = 'flight-price';
  cell.append(el('span', label), figure);
  return cell;
}

// The last search, so the list can be drawn again when the currency changes
let lastFlightSearch = null;
const flightView = { sort: 'best' };
let flightSearchToken = 0; // a newer search makes an older answer be dropped

// One sample option, with the account's discounts and miles on its ticket and its stay
function priceFlightRow(row, from, to) {
  return {
    ...row,
    ticket: priceWithSavings('airline', row.discountCarrier || row.carrier, placeCountry(from), row.ticket),
    stayPrice: row.stay === null ? null : priceWithSavings('hotel', null, placeCountry(to), row.stay),
  };
}

// What one person pays on a card for the flight, the stay, food and transport (their discounts included)
function tripEach(row) {
  return row.ticket.payable + (row.stayPrice ? row.stayPrice.payable + (row.extras || 0) : 0);
}

function hoursText(minutes) {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}

function dayMark(minutes) {
  const days = Math.floor(minutes / 1440);
  return days ? `+${days}` : '';
}

// A leg as a line: times and airports at the ends, the length and the stops between
function legLine(leg, label) {
  const line = el('div');
  line.className = 'fl-leg';
  const start = el('div');
  start.className = 'fl-end';
  start.append(el('strong', clockText(leg.depart)), el('span', airportCode(leg.segments[0].from)));
  const end = el('div');
  end.className = 'fl-end is-right';
  const arrive = leg.arrive !== undefined ? leg.arrive : leg.depart + leg.minutes; // a live leg knows its local arrival
  const time = el('strong', clockText(arrive));
  if (dayMark(arrive)) time.appendChild(el('sup', dayMark(arrive)));
  end.append(time, el('span', airportCode(leg.segments[leg.segments.length - 1].to)));
  const middle = el('div');
  middle.className = 'fl-mid';
  const track = el('div');
  track.className = 'fl-track';
  leg.hubs.forEach(() => track.appendChild(el('i')));
  const stopsText = leg.stops === 0 ? 'Direct' : `${leg.stops} ${leg.stops === 1 ? 'stop' : 'stops'} · ${leg.hubs.map(airportCode).join(', ')}`;
  const stops = el('span', stopsText);
  stops.className = leg.stops === 0 ? 'is-direct' : '';
  middle.append(el('small', `${label} · ${hoursText(leg.minutes)}`), track, stops);
  line.append(start, middle, end);
  return line;
}

function flightCard(row, search, tags) {
  const { back } = search;
  const info = carrierInfo(row.carrier, row.live ? row.out.segments[0].number : '');

  const card = el('article');
  card.className = `fl-card${row.googleUrl ? ' is-link' : ''}`;

  // A live flight opens on Google Flights, narrowed to its airline and stops. The row is not a <button>, so the bookmark inside it can be one
  const main = el('div');
  main.className = 'fl-main';
  if (row.googleUrl) {
    main.tabIndex = 0;
    main.setAttribute('role', 'link');
    main.setAttribute('aria-label', `${row.carrier}, ${money(row.ticket.payable)}: open on Google Flights`);
    main.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        main.click();
      }
    });
    main.addEventListener('click', () => window.open(row.googleUrl, '_blank', 'noopener'));
  }

  const airline = el('div');
  airline.className = 'fl-airline';
  const badge = el('span', info.code);
  badge.className = 'fl-badge';
  badge.style.background = info.colour;
  const airlineText = el('div');
  airlineText.append(el('strong', row.carrier), el('span', row.live ? row.out.segments.map((x) => x.number).filter(Boolean).join(' · ') : `Example · ${info.budget ? 'low-cost' : 'full service'}`));
  airline.append(badge, airlineText);

  const legs = el('div');
  legs.className = 'fl-legs';
  legs.appendChild(legLine(row.out, back ? 'Outbound' : 'One way'));
  if (row.back) legs.appendChild(legLine(row.back, 'Return'));

  const price = el('div');
  price.className = 'fl-price';
  if (tags.length) {
    const tagRow = el('div');
    tagRow.className = 'fl-tags';
    tags.forEach((t) => tagRow.appendChild(Object.assign(el('span', t), { className: `fl-tag is-${t.toLowerCase()}` })));
    price.appendChild(tagRow);
  }
  // Two prices, as asked: the flights alone and the whole trip (flights and the average stay)
  const priceLine = (label, amount, original) => {
    const line = el('div');
    line.className = 'fl-price-line';
    const text = el('span', label);
    text.className = 'fl-price-label';
    if (original && original !== amount) text.appendChild(el('s', money(original)));
    line.append(text, flipPrice(amount, true));
    return line;
  };
  price.appendChild(priceLine('Flights', row.ticket.payable, row.ticket.original));
  if (row.stayPrice) price.appendChild(priceLine('Trip', tripEach(row), row.ticket.original + row.stayPrice.original + (row.extras || 0)));
  price.appendChild(el('small', 'per person'));
  if (row.googleUrl) price.appendChild(Object.assign(el('small', 'Open on Google Flights ↗'), { className: 'fl-out' }));

  // A bookmark puts the flight in My trips, as an idea on its dates
  const starred = isFlightStarred(row, search);
  const star = el('button');
  star.type = 'button';
  star.className = `fl-star${starred ? ' is-on' : ''}`;
  star.title = starred ? 'Saved in My trips' : 'Save this flight in My trips';
  star.setAttribute('aria-pressed', String(starred));
  star.setAttribute('aria-label', star.title);
  star.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4.2L6 20V5a1 1 0 0 1 1-1z"/></svg>';
  star.addEventListener('click', (event) => {
    event.stopPropagation();
    openSaveSheet(star, {
      title: `${placeLabel(search.from)} → ${placeLabel(search.to)}${search.depart ? ` · ${shortDate(search.depart)}` : ''}`,
      saved: () => isFlightStarred(row, search),
      save: () => { if (!isFlightStarred(row, search)) toggleFlightStar(row, search); },
      unsave: () => { if (isFlightStarred(row, search)) toggleFlightStar(row, search); },
      watch: () => flightWatchDraft(search),
      after: () => { const on = isFlightStarred(row, search); star.classList.toggle('is-on', on); star.setAttribute('aria-pressed', String(on)); },
    });
  });
  airline.appendChild(star);

  main.append(airline, legs, price);
  card.appendChild(main);
  return card;
}

// The flights of a Book flights search, for the flight tracker: everyone on the bar, to the place searched, on its dates
function flightWatchDraft(search) {
  if (!search || !search.to) return null;
  const names = flightTravellers.names();
  const origins = flightTravellers.origins();
  const passengers = names.map((name, i) => ({ name: name || '', from: origins[i] ? origins[i].name : search.from || '' }));
  const dates = search.depart ? { mode: 'set', depart: search.depart, return: search.back || null } : null;
  const draft = tripWatchDraft({ stops: [{ name: search.to }], nights: 4, from: null });
  return { ...draft, passengers: passengers.length ? passengers : draft.passengers, dates: dates || draft.dates };
}

// A saved flight is kept as an idea trip, so it shows on the My trips calendar
function flightTripId(row, search) {
  return `flight-${search.from}-${search.to}-${search.depart}-${search.back || 'oneway'}-${row.id}`;
}

function isFlightStarred(row, search) {
  return savedStore.list.some((t) => t.id === flightTripId(row, search));
}

function toggleFlightStar(row, search) {
  const id = flightTripId(row, search);
  const index = savedStore.list.findIndex((t) => t.id === id);
  if (index >= 0) {
    savedStore.list.splice(index, 1);
  } else {
    const city = cityNamed(search.to);
    const stop = city
      ? { name: city.name, country: city.country, wiki: city.wiki, lat: city.lat, lon: city.lon }
      : { name: search.to, country: '', wiki: search.to };
    const nights = search.back ? nightsBetween(search.depart, search.back) || 1 : 1;
    const each = tripEach(row);
    savedStore.list.unshift({
      id,
      origin: search.from,
      origins: [{ name: search.from, flights: row.ticket.payable * search.count }],
      nationalities: [],
      stops: [stop],
      nights,
      flightBasis: row.live ? 'live' : 'estimate',
      flightsAsOf: row.live && search.live ? search.live.checked_at : null,
      dates: { from: search.depart, to: search.back || search.depart },
      travellers: Array.from({ length: search.count }, (_, i) => ({ name: i ? `Traveller ${i + 1}` : 'You', origin: search.from, passports: [] })),
      people: search.count,
      flights: row.ticket.payable * search.count,
      perPerson: each,
      total: each * search.count,
      days: [{ from: 1, to: nights, city: { name: stop.name, wiki: stop.wiki, highlights: city ? city.highlights : [] } }],
      flight: { carrier: row.carrier, stops: row.stops, depart: clockText(row.out.depart), back: row.back ? clockText(row.back.depart) : null },
    });
  }
  storeSavedTrips(savedStore.list);
}

// Above the flights: the destination, the cost of the stay alone, and its itinerary idea
function flightCityCard(search, rows) {
  const { to, depart, back } = search;
  const city = cityNamed(to);
  if (!city) return null;
  const nights = back ? nightsBetween(depart, back) || 0 : 0;
  const card = el('section');
  card.className = 'fl-city';
  const photo = el('div');
  photo.className = 'fl-city-photo';
  loadPhoto(city.wiki).then((url) => {
    if (url) photo.style.backgroundImage = `url("${url}")`;
  });
  const text = el('div');
  text.className = 'fl-city-text';
  const title = el('h4', city.name);
  const where = el('p', [city.country, ...(city.highlights || []).slice(0, 2)].join(' · '));
  text.append(title, where);
  const price = el('div');
  price.className = 'fl-city-price';
  const stay = (rows || []).find((r) => r.stayPrice);
  if (stay) {
    price.append(el('span', `Trip without flights · ${nights} ${nights === 1 ? 'night' : 'nights'}`), flipPrice(stay.stayPrice.payable + (stay.extras || 0), true), el('small', 'per person'));
  } else if (!nights) {
    price.append(el('span', 'One way'), el('small', 'Add a return date to see the stay'));
  } else {
    price.append(el('span', `Trip without flights · ${nights} ${nights === 1 ? 'night' : 'nights'}`), el('small', search.loading ? 'Checking prices…' : 'No flights to price'));
  }
  const explore = itineraryButton({ stops: [city], nights: nights || 4, from: depart });
  explore.classList.add('is-solid');
  // The bookmark sits beside the city's name, as an icon
  const keep = saveButton({ stops: [city], nights: nights || 4, from: depart, travellers: flightTravellers.names().map((name, i) => ({ name, origin: flightTravellers.origins()[i] })) });
  keep.classList.add('is-icon');
  const head = el('div');
  head.className = 'fl-city-title';
  head.append(title, keep);
  text.replaceChildren(head, where);
  const buttons = el('div');
  buttons.className = 'save-row';
  buttons.append(explore);
  card.append(photo, text, price, buttons);
  // The city itself: safety, the best months and the weather month by month, as on Explore the map
  const month = depart ? Number(String(depart).slice(5, 7)) : null;
  if (typeof bfCityFacts === 'function') {
    const facts = bfCityFacts(city, month, { punch: false });
    facts.classList.add('fl-city-facts');
    card.appendChild(facts);
  } else if (typeof exploreFacts === 'function' && city.country) {
    const facts = el('div');
    facts.className = 'fl-city-facts';
    card.appendChild(facts);
    exploreFacts(city.country).then((info) => {
      const c = info && info.climate;
      if (!c || !c.best_months || !c.best_months.length) return;
      facts.append(el('h5', 'Best months'), el('p', typeof exploreMonths === 'function' ? exploreMonths(c) : c.best_months.join(', ')));
      facts.append(el('small', 'Typical weather, not a forecast'));
    }).catch(() => {});
  }
  return card;
}

// The title of a flight result: the route, the dates and who is travelling
function flightHead(search) {
  const { from, to, depart, back, count } = search;
  const oneWay = !back;
  const nights = oneWay ? 0 : nightsBetween(depart, back) || 0;
  const head = el('div');
  head.className = 'fl-head';
  const titles = el('div');
  const dates = oneWay ? `One way · ${formatDate(depart)}` : `${formatDate(depart)} – ${formatDate(back)} · ${nights} ${nights === 1 ? 'night' : 'nights'}`;
  titles.append(el('h3', `${from} → ${to}`), el('p', `${dates} · ${count} ${count === 1 ? 'traveller' : 'travellers'} · prices per person`));
  head.appendChild(titles);
  return head;
}

// While the live search runs: the title, the destination card and a loader under the search bar
function showFlightLoading(search) {
  const loading = { ...search, loading: true };
  const parts = [flightHead(loading)];
  const cityCard = flightCityCard(loading, []);
  if (cityCard) parts.push(cityCard);
  const box = el('div');
  box.className = 'fl-loading';
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  const top = el('div');
  top.className = 'fl-loading-top';
  const spinner = el('i');
  spinner.className = 'fl-spinner';
  const words = el('div');
  words.append(el('strong', 'Checking live prices'), el('span', 'Looking up real flights for your dates. This can take up to half a minute.'));
  top.append(spinner, words);
  box.appendChild(top);
  for (let i = 0; i < 3; i += 1) {
    const bar = el('div');
    bar.className = 'fl-skel';
    box.appendChild(bar);
  }
  parts.push(box);
  resultBox.replaceChildren(...parts);
  resultBox.classList.add('fl-result');
  resultBox.hidden = false;
  flightArt.hidden = true;
}

// The whole trip for one person, worked out by the server from the cheapest flight on the page
function flightCostPanel(search, rows, nights) {
  const { to, live, serverFare, back } = search;
  let flight = null;
  if (live) {
    if (!rows.length) return null;
    const cheapest = rows.reduce((a, b) => (b.ticket.original < a.ticket.original ? b : a));
    flight = { eur: cheapest.ticket.original, basis: 'live', source: 'Google Flights, the cheapest flight listed', checked_at: live.checked_at, detail: back ? 'Cheapest listed, both ways' : 'Cheapest listed, one way' };
  } else if (serverFare) {
    flight = {
      eur: serverFare.flight * (back ? 1.7 : 1), basis: serverFare.kind === 'estimate' ? 'estimate' : 'cached',
      source: 'Cheapest ticket seen in recent searches', checked_at: serverFare.snapshot_at,
      detail: `${back ? 'Both ways' : 'One way'}, not for your exact dates`,
    };
  }
  if (!flight) return null;
  const note = hasSavings() ? 'Your discounts are not applied here. Add each traveller\'s passport in Plan my trip to see visa fees.' : 'Add each traveller\'s passport in Plan my trip to see visa fees.';
  return costBreakdownSlot(() => loadTripCostOnce([{ name: to, nights }], flight), note);
}

// The result of a flight search: the destination, where the prices come from, the trip cost, sort tabs, then one card per option.
function showFlightList(search) {
  const { from, to, depart, back, count } = search;
  lastFlightSearch = search;
  const oneWay = !back;
  const nights = oneWay ? 0 : nightsBetween(depart, back) || 0;
  const cap = flightPrice.max;
  const costed = (row) => (flightPrice.mode === 'flight' ? row.ticket.payable : tripEach(row));
  const sample = search.live ? [] : flightOptions(from, to, nights, search.serverFare);
  const all = (search.live ? liveFlightRows(search.live, search, nights) : sample).map((row) => priceFlightRow(row, from, to));
  const rows = all.filter((row) => cap === null || costed(row) <= cap);

  // Best balances price and time: an hour is counted as worth about 6% of the cheapest fare
  const cheapest = rows.length ? Math.min(...rows.map((r) => r.ticket.payable)) : 0;
  const fastest = rows.length ? Math.min(...rows.map((r) => r.minutes)) : 0;
  const score = (r) => r.ticket.payable + (r.minutes / 60) * cheapest * 0.06;
  const bestRow = rows.length ? rows.reduce((a, b) => (score(b) < score(a) ? b : a)) : null;
  const sorters = {
    best: (a, b) => score(a) - score(b),
    cheapest: (a, b) => a.ticket.payable - b.ticket.payable,
    fastest: (a, b) => a.minutes - b.minutes,
  };
  rows.sort(sorters[flightView.sort]);

  const head = flightHead(search);
  const parts = [head];
  // The destination card comes first and shows whatever the flights turn out to be
  const cityCard = flightCityCard(search, rows);
  if (cityCard) parts.push(cityCard);
  parts.push(fareSourcePanel(search.serverFare, oneWay, hasSavings(), search));
  const costPanel = flightCostPanel(search, rows, nights);
  if (costPanel) parts.push(costPanel);
  if (rows.length) {
    const tabs = el('div');
    tabs.className = 'fl-sort';
    const byKey = { best: bestRow, cheapest: rows.find((r) => r.ticket.payable === cheapest), fastest: rows.find((r) => r.minutes === fastest) };
    [['best', 'Best'], ['cheapest', 'Cheapest'], ['fastest', 'Fastest']].forEach(([key, label]) => {
      const tab = el('button');
      tab.type = 'button';
      tab.setAttribute('aria-pressed', String(flightView.sort === key));
      const pick = byKey[key];
      tab.append(el('span', label), el('strong', money(pick.ticket.payable)), el('small', hoursText(pick.out.minutes)));
      tab.addEventListener('click', () => {
        flightView.sort = key;
        showFlightList(lastFlightSearch);
      });
      tabs.appendChild(tab);
    });
    parts.push(tabs);

    const list = el('div');
    list.className = 'fl-list';
    rows.forEach((row) => {
      const tags = [];
      if (row === bestRow) tags.push('Best');
      if (row.ticket.payable === cheapest) tags.push('Cheapest');
      if (row.minutes === fastest) tags.push('Fastest');
      list.appendChild(flightCard(row, search, tags));
    });
    parts.push(list);
  } else {
    parts.push(el('p', search.live && !search.live.options.length ? 'Google Flights shows no flights for these dates. Try other dates.' : 'No flights fit your price. Try a higher limit.'));
  }
  const fare = search.serverFare;
    if (fare && fare.link && !search.live) {
    const live = el('p');
    live.className = 'fl-note';
    const link = el('a', 'See the real fare on Aviasales');
    link.href = fare.link;
    link.target = '_blank';
    link.rel = 'noopener';
    live.appendChild(link);
    parts.push(live);
  }
  resultBox.replaceChildren(...parts);
  resultBox.classList.add('fl-result');
  resultBox.hidden = false;
  // Once a search is shown, the picture and its question make way for the results
  flightArt.hidden = true;
}

// What the prices on the list really are: live from a search, or one cached fare with example cards around it.
function fareSourcePanel(fare, oneWay, savings, search = {}) {
  const box = el('div');
  box.className = 'fl-source';
  const live = search.live;
  const problem = search.liveProblem;
  const lines = [];
  let title = 'Where these prices come from';
  if (live) {
    title = 'Live prices';
    const at = new Date(live.checked_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    lines.push(live.options.length
      ? `Prices, airlines, times and stops are live from Google Flights, checked at ${at}${live.cached ? ' and kept for a few minutes' : ''}. ${oneWay ? 'One way.' : 'The price covers both ways; the flights listed are the outbound ones.'}`
      : 'Google Flights shows no flights for these dates.');
    const level = live.insights && live.insights.level;
    if (live.options.length && level) {
      const typical = live.insights.typical_low && live.insights.typical_high ? `, typically ${money(live.insights.typical_low)} to ${money(live.insights.typical_high)}` : '';
      lines.push(`Google rates these prices as ${level} for this trip${typical}.`);
    }
    lines.push('Click a flight to open it on Google Flights, narrowed to its airline and stops. Pick it there. Stay, food and transport are estimates.');
  } else {
    if (problem) {
      const why = {
        not_configured: 'Live prices are not switched on yet, so this is the cached fare.',
        budget: 'Live prices are paused until next month, so this is the cached fare.',
        rate: 'Too many live searches from this connection just now, so this is the cached fare.',
      }[problem.code] || 'The live search did not work just now, so this is the cached fare.';
      lines.push(why);
    }
    let fact;
    if (!fare) {
      fact = 'These are sample prices, not found by any search.';
    } else if (fare.kind === 'estimate') {
      fact = 'No real search has priced this route yet, so the price level is an estimate from the distance.';
    } else {
      const found = new Date(fare.snapshot_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      if (fare.kind === 'via_hub') {
        fact = `Built from two real one-way flights through ${fare.via}: ${money(fare.flight)} one way, found ${found}.`;
      } else {
        const day = fare.departs_on ? ` on ${shortDate(fare.departs_on)}` : '';
        const stops = fare.transfers === 0 ? ', direct' : fare.transfers > 0 ? `, ${fare.transfers} ${fare.transfers === 1 ? 'stop' : 'stops'}` : '';
        const dates = fare.on_dates ? 'It is within a few days of yours.' : 'It is not on your dates: it is the cheapest day found in the next two months.';
        fact = `The lowest real fare found is ${money(fare.flight)} one way${day}${stops}, found ${found}. ${dates}`;
      }
    }
    lines.push(
      fact,
      `The airlines, times and stops on the cards are examples, not real offers. Their prices are that fare with made-up variations${oneWay ? '' : ', and a return costs 1.7 times the one-way fare'}.`,
      'Cached prices go out of date. The live price for your dates is on Aviasales, so check there before you plan around a number.'
    );
  }
  if (savings) lines.push('Struck-through prices are before your discounts and miles.');
  box.append(el('strong', title), ...lines.map((line) => el('p', line)));
  return box;
}

// True when the account has any discount or loyalty balance that could change a price
function hasSavings() {
  const acc = currentAccount();
  return !!acc && (acc.discounts.length > 0 || acc.loyalty.length > 0);
}

function showResult(title, lines, note) {
  const list = el('ul');
  lines.forEach((line) => list.appendChild(el('li', line)));
  resultBox.replaceChildren(el('h3', title), list, ...(note ? [el('p', note)] : []));
  resultBox.hidden = false;
  // Once a search is shown, the picture and its question make way for the results
  flightArt.hidden = true;
}

// The bar checks itself: the browser's own check stopped every search without a word when the hidden From field was empty
// (which it was whenever the saved default passenger was put on the bar before this file had finished loading)
flightForm.noValidate = true;
function syncFlightFrom() {
  const first = flightTravellers.origins().find(Boolean);
  $('from-input').value = first ? first.name : '';
}
syncFlightFrom();

// What is missing for a search gets a red border, and stays red until it is changed
function markFlightMissing(seg, missing) {
  if (!seg) return;
  seg.classList.toggle('is-missing', missing);
  if (missing) seg.setAttribute('aria-invalid', 'true'); else seg.removeAttribute('aria-invalid');
}
function checkFlightBar() {
  const problems = [];
  const paxSeg = flightForm.querySelector('[data-picker="travellers"]');
  const origins = flightTravellers.origins();
  const noOrigin = !origins.some(Boolean);
  markFlightMissing(paxSeg, noOrigin);
  if (noOrigin) problems.push('where you fly from (in Passengers)');
  const toText = $('to-input').value.trim();
  const unknownTo = !!toText && !cityNamed(toText) && !findPlaceIn(toText);
  markFlightMissing($('to-wrap'), unknownTo);
  if (unknownTo) problems.push('a destination from the list');
  return problems;
}
flightForm.addEventListener('click', (event) => {
  const seg = event.target.closest('.sbar-seg.is-missing');
  if (seg && seg.matches('[data-picker="travellers"]')) markFlightMissing(seg, false);
});
$('to-input').addEventListener('input', () => markFlightMissing($('to-wrap'), false));

flightForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  flightTravellers.seedYou();
  syncFlightFrom();
  const problems = checkFlightBar();
  if (problems.length) {
    if (typeof bookToast === 'function') bookToast(`Add ${problems.join(' and ')} to search.`);
    return;
  }

  const data = new FormData(flightForm);
  const from = (data.get('from') || '').trim();
  const to = (data.get('to') || '').trim() || 'Anywhere';
  const oneWay = data.get('trip') === 'oneway';
  const depart = data.get('depart');
  const back = oneWay ? '' : data.get('return');

  // Anywhere, several origins and a layover are other tools (bookflights.js)
  if (typeof routeBookSearch === 'function' && routeBookSearch({ from, to, depart, back })) return;
  if (typeof showFlightsScreen === 'function') showFlightsScreen();

  if (!depart) {
    setFlightDatesOpen(true);
    flightDatesBtn.focus();
    return;
  }

  // The price level comes from the server when both ends are places it knows; so does the live search
  const origin = PLACES.find((p) => p.name.toLowerCase() === from.toLowerCase());
  const destination = cityNamed(to);
  const known = !!(origin && destination);
  const token = (flightSearchToken += 1);
  const searchBtn = flightForm.querySelector('.search-btn');
  const base = { from, to, depart, back, count: flightTravellers.list().length };
  if (known) {
    searchBtn.disabled = true;
    searchBtn.classList.add('is-busy');
    showFlightLoading(base);
  }
  let loaded = null;
  let liveResult = null;
  try {
    [loaded, liveResult] = await Promise.all([
      known ? loadFares(origin, 0, depart) : null,
      known ? loadLiveFlights(origin.name, destination.name, depart, back, base.count) : null,
    ]);
  } finally {
    if (token === flightSearchToken) {
      searchBtn.disabled = false;
      searchBtn.classList.remove('is-busy');
    }
  }
  if (token !== flightSearchToken) return; // a newer search is on its way
  const entry = loaded && loaded.info.source === 'api' ? loaded.fares.get(destination.name) : null;
  const serverFare = entry ? { ...entry, info: loaded.info } : null;
  showFlightList({
    ...base, serverFare,
    live: liveResult && liveResult.ok ? liveResult.data : null,
    liveProblem: liveResult && !liveResult.ok ? liveResult : null,
  });
});

const aiForm = $('ai-form');
const aiInput = $('ai-input');

// The bar asks the helper (helper.js); what is on the form goes with the question
bindHelperBar(aiForm, aiInput, 'flights', () => {
  const from = $('from-input').value.trim();
  const to = $('to-input').value.trim();
  return [from && `from ${from}`, to && `to ${to}`].filter(Boolean).join(', ');
});

/* ---------- find destinations ---------- */

const destTool = document.querySelector('[data-tool-panel="destinations"]');
const destForm = $('dest-form');
const destNote = $('dest-note');
const destSummary = $('dest-summary');
const destCount = $('dest-count');
const destFull = $('dest-full');
const destTravellers = setupTravellers(destForm.querySelector('[data-picker="travellers"]'));
const destOriginCombo = setupPlaceCombo($('dest-origin-wrap'), $('dest-origin'), $('origin-list'));

// A first stop to start from (Explore the map: Find a second destination)
let DEST_FIRST_STOP = null;

const DEST = {
  searched: false,
  origin: null,
  count: 1,
  range: { from: '', to: '' },
  nights: 5,
  dated: false,
  chosen: [],      // stops picked so far, in order
  sort: 'best',    // best | price | deals (destrank.js)
  fares: new Map(),
  fareInfo: null,   // where the fares came from: { source: 'api' | 'mock', isEstimate, snapshotAt }
  loading: false,
  price: null,     // set below by setupPrice
  map: null,
};

const destPriceState = setupPrice({
  wrap: $('dest-price-wrap'),
  trigger: $('dest-price-btn'),
  summary: $('dest-price-summary'),
  pop: $('dest-price-pop'),
  range: $('dest-max'),
  out: $('dest-max-out'),
  onChange: () => {
    renderDest();
    renderDestSummary();
  },
});
DEST.price = destPriceState;

function priceOf(city) {
  const fare = DEST.fares.get(city.name);
  if (!fare) return Infinity;
  return DEST.price.mode === 'flight' ? fare.flight : tripCost(city);
}

function tripCost(city) {
  const fare = DEST.fares.get(city.name);
  return fare.flight + DEST.nights * nightlyAllIn(fare);
}

// Where the trip may go: far enough from where it starts (and from the stops already chosen), and within the price limit
function candidates() {
  if (!DEST.origin) return [];
  const limit = DEST.price.max === null ? Infinity : DEST.price.max;
  return destinationPool().filter((c) => {
    if (c.name === DEST.origin.name || DEST.chosen.includes(c) || priceOf(c) > limit) return false;
    if (kmBetween(DEST.origin, c) < DEST_MIN_KM) return false;
    if (typeof visaFilterAllows === 'function' && !visaFilterAllows(c)) return false;
    return DEST.chosen.every((stop) => kmBetween(stop, c) >= DEST_STOP_KM);
  });
}

// The candidates, best first for the sort the person picked (kept until something that changes them does)
let rankedKey = '';
let rankedList = [];
function rankedCandidates() {
  const key = [DEST.origin && DEST.origin.name, DEST.sort, DEST.price.mode, DEST.price.max, DEST.nights, DEST.fares.size, DEST.chosen.map((c) => c.name).join('>'), POOL_EXTRA.length, typeof bookFilterKey === 'function' ? bookFilterKey() : ''].join('|');
  if (key !== rankedKey) {
    rankedKey = key;
    rankedList = destRank(candidates().map((city) => ({ city, price: priceOf(city) })), DEST.origin, DEST.sort);
  }
  return rankedList;
}

// The dots on the map: the best candidates for the part of the world in view
function destMapRows() {
  return destOnMap(rankedCandidates(), DEST.map ? DEST.map.view() : null, DEST.sort);
}

function ensureDestMap() {
  if (DEST.map) return true;
  if (typeof L === 'undefined') {
    showNote(destNote, 'The map did not load. Check your internet connection and refresh the page.');
    return false;
  }

  DEST.map = createTripMap($('dest-map'), $('dest-stage'));
  MAPS.push(DEST.map);

  // Centre on the user's location when the browser gives it; otherwise stay on Dubai.
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      (pos) => DEST.map.map.setView([pos.coords.latitude, pos.coords.longitude], 4),
      () => {},
      { timeout: 6000, maximumAge: 600000 }
    );
  }

  renderDest();
  // The airports of the pool join when they have arrived; what is shown is worked out again then
  loadPool().then(() => { if (DEST.searched) renderDest(); });
  // Zooming or moving brings the best places of that part of the world on the map
  let shown = '';
  DEST.map.onView(() => {
    if (!DEST.searched || DEST.chosen.length >= DEST.count) return;
    const rows = destMapRows();
    const key = rows.map((r) => r.city.name).join('|');
    if (key === shown) return;
    shown = key;
    DEST.map.setDots(destItems(rows));
  });
  return true;
}

function renderDestRoute() {
  const points = [DEST.origin].concat(DEST.chosen);
  DEST.map.setRoute(points, points.length > 2);
}

function renderDest() {
  if (!DEST.map) return;
  DEST.map.hideCard();

  if (!DEST.searched) {
    DEST.map.setRoute([], false);
    DEST.map.setDots(CITIES.map((city) => ({ city, kind: 'idle' })));
    return;
  }

  DEST.map.setDots(destItems(DEST.chosen.length < DEST.count ? destMapRows() : []));
  renderDestRoute();
}

// The dots: where the trip starts, the stops so far, and the places offered next
function destItems(rows) {
  const items = [{ city: DEST.origin, kind: 'origin' }];
  DEST.chosen.forEach((city) => items.push({ city, kind: 'stop' }));
  rows.forEach(({ city }) => {
    items.push({ city, kind: 'option', onHover: showDestCard, onOut: hideDestCard, onClick: chooseDest, fame: cityFame(city) });
  });
  return items;
}

// Hovering a dot previews the whole trip with that stop added.
function showDestCard(city) {
  const points = [DEST.origin].concat(DEST.chosen, [city]);
  DEST.map.setRoute(points, points.length > 2);
  DEST.map.showCard(city, destCard(city));
}

function hideDestCard() {
  DEST.map.hideCard();
  renderDestRoute();
}

function chooseDest(city) {
  DEST.chosen.push(city);
  renderDest();
  renderDestSummary();
}

function undoDest(index) {
  DEST.chosen = DEST.chosen.slice(0, index);
  renderDest();
  renderDestSummary();
}

function destCard(city) {
  const fare = DEST.fares.get(city.name);
  const mix = DEST.count >= 2 && DEST.chosen.length + 1 < DEST.count ? mixSection(city) : null;
  return makeCard({
    wiki: city.wiki,
    title: city.name,
    subtitle: city.country,
    stats: [
      ['Flight', euro(fare.flight)],
      ['Trip, avg per person', euro(tripCost(city))],
    ],
    note: [DEST.dated ? `${DEST.nights} nights` : `No dates set, ${DEST.nights} nights`, fareLabel(DEST.fareInfo)]
      .filter(Boolean)
      .join(' · '),
    chips: city.highlights,
    extra: mix ? [mix] : [],
  });
}

function mixSection(city) {
  const mix = el('div');
  mix.className = 'pop-mix';
  const title = el('p', 'Mix this trip with');
  title.className = 'pop-mix-title';
  mix.appendChild(title);
  nearbyCities(city, 3, candidates().filter((c) => kmBetween(c, city) >= DEST_STOP_KM)).forEach((other) => {
    const row = el('div');
    row.className = 'pop-mix-row';
    const add = el('span');
    add.className = 'pop-mix-price';
    add.append(flipPrice(tripCost(other)));
    row.append(el('span', other.name), add);
    mix.appendChild(row);
  });
  return mix;
}

// The trip so far sits in the top right of the map, just under the search bar, so nothing covers it
function placeDestSummary() {
  if (destSummary.hidden) return;
  const stage = $('dest-stage').getBoundingClientRect();
  const bar = (document.body.classList.contains('book-docked') ? $('flight-form') : $('dest-form')).getBoundingClientRect();
  destSummary.style.left = 'auto';
  // lined up with the right edge of the search bar
  destSummary.style.right = `${Math.max(16, stage.right - bar.right)}px`;
  const top = Math.max(16, bar.bottom - stage.top + 14);
  destSummary.style.top = `${top}px`;
  // It ends above the chat bar (it scrolls when it is taller than the room there)
  const dock = document.querySelector('[data-tool-panel]:not([hidden]) .ai-dock, .helper-float:not([hidden])');
  const dockTop = dock && dock.getBoundingClientRect().height ? dock.getBoundingClientRect().top : window.innerHeight - 24;
  destSummary.style.maxHeight = `${Math.max(200, dockTop - 14 - (stage.top + top))}px`;
}
window.addEventListener('resize', placeDestSummary);

// The good and the bad of adding a stop after the one before it: how far apart, how the nights split, the price, the way home
function comboNotes(prev, city) {
  const notes = [];
  const add = (good, text) => notes.push({ good, text });
  const km = kmBetween(prev, city);
  if (km < 900) add(true, `Close together: about ${dist(km)} from ${prev.name}, a short flight or a train.`);
  else if (km < 2500) add(true, `About ${dist(km)} from ${prev.name}: a short flight between them.`);
  else add(false, `Far apart: about ${dist(km)} from ${prev.name}, a long flight in the middle of the trip.`);
  if (prev.country && city.country && prev.country === city.country) add(true, `Both in ${city.country}: one entry, one currency, easy to move around.`);
  else if (city.country) add(true, `A second country: ${city.country} feels like a different trip from ${prev.country || prev.name}.`);
  const per = Math.floor(DEST.nights / DEST.chosen.length);
  if (per < 2) add(false, `Rushed: ${DEST.nights} nights split ${DEST.chosen.length} ways is about ${per} ${per === 1 ? 'night' : 'nights'} in each.`);
  else add(true, `About ${per} nights in each city with ${DEST.nights} nights.`);
  const fare = DEST.fares.get(city.name);
  const others = candidates().map(priceOf).filter(Number.isFinite).sort((a, b) => a - b);
  const middle = others.length ? others[Math.floor(others.length / 2)] : null;
  if (fare && middle !== null) {
    const price = priceOf(city);
    if (price <= middle) add(true, `Good value: adds about ${euro(price)}${DEST.price.mode === 'flight' ? ' in flights' : ''}, less than most places you could add.`);
    else add(false, `Pricey: adds about ${euro(price)}${DEST.price.mode === 'flight' ? ' in flights' : ''}, more than most places you could add.`);
  }
  if (DEST.origin) {
    const home = kmBetween(city, DEST.origin);
    const before = kmBetween(prev, DEST.origin);
    if (home < before - 300) add(true, `On the way home: ${city.name} is closer to ${DEST.origin.name}, so the flight back is shorter.`);
    else if (home > before + 1500) add(false, `Further from home: the flight back to ${DEST.origin.name} gets longer.`);
  }
  return notes;
}

// Picking the next stop: the map frames the last stop and the places nearest to it, where the next one is likely to be
function fitNextStop() {
  const last = DEST.chosen[DEST.chosen.length - 1];
  if (!last || !DEST.map) return;
  const near = candidates().sort((a, b) => kmBetween(a, last) - kmBetween(b, last)).slice(0, 12);
  DEST.map.fit(near.map((c) => [c.lat, c.lon]).concat([[last.lat, last.lon]]), { padding: [50, 50], maxZoom: 5 });
}

function comboBox(prev, city) {
  const box = el('div');
  box.className = 'sum-combo';
  box.appendChild(el('h4', `${prev.name} + ${city.name}`));
  const list = el('ul');
  comboNotes(prev, city).forEach(({ good, text }) => {
    const li = el('li', text);
    li.className = good ? 'is-good' : 'is-bad';
    list.appendChild(li);
  });
  box.appendChild(list);
  return box;
}

// On a phone the next stop is picked on a tall map: the map grows to fill the screen between the green header and the tabs
// (CSS, while the pick bar shows) and the page scrolls it into place, so the whole map is in view with the bar inside it
let destWentFull = false;   // kept for Explore, which reads it
function destAutoFull(on, entering) {
  if (!on || !entering) return;
  if (!window.matchMedia('(max-width: 760px)').matches || destTool.classList.contains('is-fullscreen') || destTool.dataset.mv === 'list') return;
  const settle = () => {
    if (!destSummary.classList.contains('is-picking') || destSummary.hidden || destTool.classList.contains('is-fullscreen')) return;
    const stage = $('dest-stage');
    const head = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pn-head')) || 92;
    // whichever of the page and the body scrolls
    const body = document.body;
    const scroller = /(auto|scroll)/.test(getComputedStyle(body).overflowY) && body.scrollHeight > body.clientHeight ? body : (document.scrollingElement || document.documentElement);
    const off = stage.getBoundingClientRect().top - head - 6;
    if (Math.abs(off) > 2) scroller.scrollTop += off;
  };
  // the search folds its form and the page settles after it: the map is put in place again once that is done
  requestAnimationFrame(settle);
  setTimeout(settle, 500);
  setTimeout(() => { settle(); if (DEST.map) { DEST.map.invalidate(); fitNextStop(); } }, 1000);
}

function renderDestSummary() {
  requestAnimationFrame(placeDestSummary);
  // Nothing shows until a destination is chosen
  if (!DEST.searched || !DEST.chosen.length) {
    destSummary.hidden = true;
    destAutoFull(false);
    return;
  }

  const complete = DEST.chosen.length === DEST.count;
  // still picking a stop: a small bar over the map, so the map stays free to tap the next city
  const wasPicking = destSummary.classList.contains('is-picking') && !destSummary.hidden;
  destSummary.classList.toggle('is-picking', !complete);
  if (!complete) destAutoFull(true, !wasPicking);
  const children = [];
  const tripOptions = () => ({ stops: DEST.chosen, nights: DEST.nights, from: DEST.dated ? DEST.range.from : null });

  // The pictures, with the bookmark on the top left; the X on the card's top right clears the trip
  const media = el('div');
  media.className = 'sum-media';
  media.appendChild(makeAlbum(DEST.chosen.map((c) => ({ title: c.name, subtitle: c.country, wiki: c.wiki }))));
  const keep = saveButton(tripOptions, null);
  keep.classList.add('sum-save');
  media.appendChild(keep);
  children.push(media);
  const close = el('button');
  close.type = 'button';
  close.className = 'sum-close';
  close.setAttribute('aria-label', 'Close');
  close.title = 'Close';
  close.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  close.addEventListener('click', () => { DEST.count = 1; undoDest(0); });
  children.push(close);

  const flights = DEST.chosen.reduce((sum, c) => sum + DEST.fares.get(c.name).flight, 0);
  const stays = DEST.chosen.reduce((sum, c) => sum + nightlyAllIn(DEST.fares.get(c.name)), 0);
  const total = DEST.price.mode === 'flight' ? flights : flights + DEST.nights * stays;
  const stat = el('div');
  stat.className = 'sum-stat';
  stat.append(el('span', DEST.price.mode === 'flight' ? 'Flights so far' : 'Trip so far, avg per person'), flipPrice(total));
  children.push(stat);

  // Places close to the last stop that would make a good second (third...) stop
  const last = DEST.chosen[DEST.chosen.length - 1];
  const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
  const room = DEST.chosen.length < 5;
  // a stop just added: what is good and bad about pairing it with the one before, then whether to add another
  const combo = complete && DEST.chosen.length > 1 ? comboBox(DEST.chosen[DEST.chosen.length - 2], last) : null;
  if (combo) children.push(combo);
  const more = complete && room ? el('button', `Add a ${ORDINAL[DEST.chosen.length]} destination`) : null;
  if (more) {
    more.type = 'button';
    more.className = 'pill sum-more';
    more.addEventListener('click', () => {
      DEST.count = DEST.chosen.length + 1;
      renderDest();
      renderDestSummary();
      fitNextStop();
    });
  }
  if (complete && room) {
    const near = nearbyCities(last, 3, candidates().filter((c) => !DEST.chosen.includes(c) && kmBetween(c, last) >= DEST_STOP_KM)).map((c) => c.name);
    if (near.length) {
      const combine = el('p', `${combo ? 'Close to ' + last.name + ': ' : 'Combine this trip with '}${near.length > 1 ? `${near.slice(0, -1).join(', ')} or ${near[near.length - 1]}` : near[0]}`);
      combine.className = 'sum-combine';
      if (combo) combo.appendChild(combine);
      else children.push(combine);
    }
  }
  if (more && combo) combo.appendChild(more);

  const actions = el('div');
  actions.className = 'sum-actions sum-actions-stack';
  if (more && !combo) actions.appendChild(more);
  const book = el('button', 'Book this trip');
  book.type = 'button';
  book.className = 'pill solid';
  book.addEventListener('click', () => {
    setDestFullscreen(false);
    openBookFlights({ stops: DEST.chosen, range: DEST.dated ? DEST.range : null });
  });
  actions.appendChild(book);
  actions.appendChild(itineraryButton(tripOptions));
  children.push(actions);
  if (!complete) {
    const route = el('p', [DEST.origin.name, ...DEST.chosen.map((c) => c.name), '?'].join(' → '));
    route.className = 'sum-route';
    children.unshift(route);
    const hint = el('p', `Pick the ${ORDINAL[DEST.chosen.length]} destination on the map`);
    hint.className = 'sum-hint';
    const undo = el('button', 'Cancel');
    undo.type = 'button';
    undo.className = 'sum-undo';
    undo.addEventListener('click', () => { DEST.count = DEST.chosen.length; renderDest(); renderDestSummary(); });
    hint.appendChild(undo);
    children.push(hint);
  } else if (DEST.chosen.length > 1) {
    const undo = el('button', `Remove ${last.name}`);
    undo.type = 'button';
    undo.className = 'sum-undo';
    undo.addEventListener('click', () => { DEST.count = DEST.chosen.length - 1; undoDest(DEST.chosen.length - 1); });
    children.push(undo);
  }

  summaryCard(destSummary, children);
}

/* ---------- destinations: dates, stops, price and search ---------- */

const destDatesBtn = $('dest-dates-btn');
const destDatesPop = $('dest-dates-pop');
const destDatesSummary = $('dest-dates-summary');
const setDestDatesOpen = makePopover($('dest-dates-wrap'), destDatesBtn, destDatesPop, () => updateDestDates());

function updateDestDates() {
  const nights = nightsBetween(DEST.range.from, DEST.range.to);
  DEST.nights = nights || 5;
  DEST.dated = Boolean(nights);
  destDatesSummary.textContent = datesLabel(DEST.range);
  renderDest();
  renderDestSummary();
}

const destCal = makeRangeCalendar($('dest-cal'), DEST.range, () => {
  updateDestDates();
  if (DEST.range.from && DEST.range.to) setDestDatesOpen(false);
});

destDatesBtn.addEventListener('click', () => {
  // makePopover has just opened the popover: show the month of the chosen start.
  if (!destDatesPop.hidden) destCal.show(DEST.range.from ? parseIso(DEST.range.from) : new Date());
});



const destCountBtn = $('dest-count-btn');
const destCountSummary = $('dest-count-summary');
const destCountList = $('dest-count-list');
const setDestCountOpen = makePopover($('dest-count-wrap'), destCountBtn, $('dest-count-pop'), null);

function buildCountList() {
  destCountList.replaceChildren();
  [...destCount.options]
    .filter((option) => option.value)
    .forEach((option) => {
      const button = el('button', option.textContent);
      button.type = 'button';
      button.className = 'menu-option';
      if (option.value === destCount.value) button.classList.add('is-current');
      button.addEventListener('click', () => {
        destCount.value = option.value;
        destCount.dispatchEvent(new Event('change'));
        setDestCountOpen(false);
      });
      destCountList.appendChild(button);
    });

  destCountSummary.textContent = destCount.value
    ? destCount.options[destCount.selectedIndex].textContent
    : 'How many?';
}

destCount.addEventListener('change', () => {
  DEST.count = Number(destCount.value) || 1;
  DEST.chosen = DEST.chosen.slice(0, DEST.count);
  buildCountList();
  renderDest();
  renderDestSummary();
});

destForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  destOriginCombo.close();
  if (DEST.loading) return;

  const origin = destOriginCombo.resolve();
  if (!origin) {
    showNote(destNote, 'Pick a city or country from the list, so the map knows where to start.');
    $('dest-origin').focus();
    return;
  }

  if (!ensureDestMap()) return;

  DEST.loading = true;
  let loaded;
  try {
    [loaded] = await Promise.all([loadFares(origin, DEST.nights, DEST.dated ? DEST.range.from : null), loadPool()]);
  } finally {
    DEST.loading = false;
  }

  DEST.origin = origin;
  DEST.count = Number(destCount.value) || 1;
  DEST.chosen = [];
  DEST.searched = true;
  DEST.fares = loaded.fares;
  if (DEST_FIRST_STOP) {
    DEST.count = Math.max(DEST.count, 2);
    destCount.value = String(DEST.count);
    // the city picked on Explore is the map's own city of that name, so it is not offered again and its fare is known
    const want = DEST_FIRST_STOP;
    const same = destinationPool().find((c) => c.name.toLowerCase() === String(want.name).toLowerCase());
    DEST.chosen = [same || want];
    if (!DEST.fares.has(DEST.chosen[0].name)) DEST.fares.set(DEST.chosen[0].name, { flight: 0, stay: 0 });
    DEST_FIRST_STOP = null;
  }
  DEST.fareInfo = loaded.info;

  const shown = candidates();
  if (!shown.length) {
    showNote(destNote, 'No destinations are under this price. Raise the price filter to see more.');
  } else {
    destNote.hidden = true;
  }

  renderDest();
  renderDestSummary();
  if (DEST.chosen.length) {
    fitNextStop();
  } else {
    DEST.map.fit(shown.map((c) => [c.lat, c.lon]).concat([[origin.lat, origin.lon]]), {
      padding: [60, 60],
      maxZoom: 4,
    });
  }
});

const destAiForm = $('ai-form-dest');
const destAiInput = $('ai-input-dest');

bindHelperBar(destAiForm, destAiInput, 'destinations', () => {
  const from = $('dest-origin').value.trim();
  return from ? `from ${from}` : '';
});

const setDestFullscreen = setupFullscreen(destTool, destFull, () => {
  if (DEST.map) DEST.map.invalidate();
});

buildCountList();
updateDestDates();

/* ---------- find me a layover ---------- */

const layTool = document.querySelector('[data-tool-panel="layover"]');
const layForm = $('lay-form');
const layNote = $('lay-note');
const layTravellers = setupTravellers(layForm.querySelector('[data-picker="travellers"]'));
const layOriginCombo = setupPlaceCombo($('lay-origin-wrap'), $('lay-origin'), $('lay-origin-list'));
const layDestCombo = setupPlaceCombo($('lay-dest-wrap'), $('lay-dest'), $('lay-dest-list'));

const LAY = {
  searched: false,
  origin: null,
  dest: null,
  range: { from: '', to: '' },
  nights: 1,        // nights in the stop; 0 is a same-day change
  depart: '',       // the first flight's date, as it was when the search was made
  adults: 1,        // travellers, as they were when the search was made
  direct: 0,        // the direct flight, per person, one way
  legs: new Map(),  // city name → what the server says about a stop there: both flights, ticket type, risks, costs
  token: 0,         // a search that was started earlier never draws over a newer one
  selected: null,   // the layover the user clicked
  map: null,
};

// What the two flights through a city cost against the direct flight, per person
function layChange(city) {
  return LAY.legs.get(city.name).vs_direct_eur;
}

function changeText(value) {
  return `${value < 0 ? '−' : '+'}${euro(Math.abs(value))}`;
}

function ensureLayMap() {
  if (LAY.map) return true;
  if (typeof L === 'undefined') {
    showNote(layNote, 'The map did not load. Check your internet connection and refresh the page.');
    return false;
  }
  LAY.map = createTripMap($('lay-map'), $('lay-stage'));
  MAPS.push(LAY.map);
  renderLay();
  return true;
}

function layPoints(via) {
  return via ? [LAY.origin, via, LAY.dest] : [LAY.origin, LAY.dest];
}

function renderLay() {
  if (!LAY.map) return;
  LAY.map.unpinCard();
  LAY.map.hideCard();

  if (!LAY.searched) {
    LAY.map.setRoute([], false);
    LAY.map.setDots(CITIES.map((city) => ({ city, kind: 'idle' })));
    return;
  }

  const items = [
    { city: LAY.origin, kind: 'origin' },
    { city: LAY.dest, kind: 'stop' },
  ];
  // the best-known places first: on a crowded map they keep their dot and price
  CITIES.filter((c) => c.name !== LAY.origin.name && c.name !== LAY.dest.name && LAY.legs.has(c.name))
    .sort((a, b) => cityFame(b) - cityFame(a)).forEach((city) => {
    const change = layChange(city);
    items.push({
      city,
      kind: 'option',
      label: changeText(change),
      tone: change < 0 ? 'cheaper' : 'dearer',
      onHover: showLayCard,
      onOut: hideLayCard,
      onClick: selectLay,
    });
  });
  LAY.map.setDots(items);
  LAY.map.setRoute(layPoints(LAY.selected), false);
}

const RISK_WORD = { low: 'Low risk', medium: 'Medium risk', high: 'High risk' };

function nightsText(n) {
  return n === 0 ? 'a same-day change' : `${n} night${n === 1 ? '' : 's'}`;
}

function layTicketBox(stop, city) {
  const box = el('div');
  box.className = 'lay-ticket';

  const head = el('div');
  head.className = 'lay-ticket-head';
  const level = el('span', RISK_WORD[stop.risk]);
  level.className = `lay-risk is-${stop.risk}`;
  head.append(el('strong', stop.ticket_label), level);
  box.appendChild(head);

  const basis = (leg) => (leg.kind === 'real' ? 'a real fare' : 'an estimate');
  box.appendChild(el('p', `${LAY.origin.name} to ${city.name}: ${euro(stop.inbound.flight)}, ${basis(stop.inbound)}. ` +
    `${city.name} to ${LAY.dest.name}: ${euro(stop.outbound.flight)}, ${basis(stop.outbound)}.`));

  const list = el('ul');
  list.className = 'lay-risks';
  stop.risks.forEach((risk) => {
    const item = el('li', risk.text);
    item.className = `is-${risk.level}`;
    list.appendChild(item);
  });
  box.appendChild(list);

  if (stop.nights > 0) {
    const t = stop.time_there;
    const line = el('p', `${nightsText(stop.nights)} in ${city.name}: stay ${euro(t.stay)}, food ${euro(t.food)}, ` +
      `local transport ${euro(t.transport)}. These are estimates, for one person.`);
    line.className = 'lay-small';
    box.appendChild(line);
  }
  return box;
}

function layVisaBox(stop) {
  const visa = el('div');
  visa.className = 'visa-box';
  visa.appendChild(el('strong', 'Entry'));
  if (!stop.visa) {
    visa.appendChild(el('p', 'Add your travellers’ nationalities and search again to check whether everyone can enter.'));
    return visa;
  }
  const seen = new Set();
  let anyFee = false;
  stop.visa.travellers.forEach((t) => {
    const key = `${t.name}|${t.status}`;
    if (seen.has(key)) return;
    seen.add(key);
    let fee = '';
    if (t.fee_eur > 0) { fee = ` (about ${euro(Math.round(t.fee_eur))})`; anyFee = true; }
    else if (t.fee_basis === 'unknown' && t.status) { fee = ' (fee not priced yet)'; anyFee = true; }
    visa.appendChild(el('p', `${t.name}: ${t.label.toLowerCase()}${fee}`));
  });
  if (anyFee) {
    const small = el('p', 'Fees change. Check with the embassy before you pay.');
    small.className = 'lay-small';
    visa.appendChild(small);
  }
  return visa;
}

function layCard(city) {
  const stop = LAY.legs.get(city.name);
  return makeCard({
    wiki: city.wiki,
    title: city.name,
    subtitle: city.country,
    stats: [
      ['Both flights, about', euro(stop.flights_eur)],
      ['Vs direct, about', changeText(stop.vs_direct_eur)],
      ['All in vs direct, about', changeText(stop.extra_eur)],
    ],
    note: `Direct flight about ${euro(LAY.direct)} per person, one ticket. “All in” adds ${stop.nights ? `${nightsText(stop.nights)} there` : 'nothing for a stay'} and the entry fee where it is priced. These prices are approximate, from searches other people made: the button below checks the real ones.`,
    chips: city.highlights,
    extra: [
      layTicketBox(stop, city),
      layVisaBox(stop),
      stopFlightsButton(() => ({
        origin: LAY.origin.name, stop: city.name, dest: LAY.dest.name, nights: stop.nights, depart: LAY.depart, adults: LAY.adults,
        approx: { flights: stop.flights_eur, nights: stop.nights, stay: stop.time_there.eur },
      }), city.name),
      tripButtons({ stops: [city], nights: Math.max(stop.nights, 1) }, 'Explore a stopover itinerary'),
    ],
    onClose: clearLay,
  });
}

function showLayCard(city) {
  LAY.map.setRoute(layPoints(city), false);
  LAY.map.showCard(city, layCard(city));
}

function hideLayCard() {
  LAY.map.hideCard();
  LAY.map.setRoute(layPoints(LAY.selected), false);
}

function selectLay(city) {
  LAY.selected = city;
  LAY.map.setRoute(layPoints(city), false);
  LAY.map.pinCard(city, layCard(city));
}

// The cross on the pinned card drops the layover
function clearLay() {
  LAY.selected = null;
  LAY.map.unpinCard();
  LAY.map.setRoute(layPoints(null), false);
}

const layDatesBtn = $('lay-dates-btn');
const setLayDatesOpen = makePopover($('lay-dates-wrap'), layDatesBtn, $('lay-dates-pop'), () => updateLayDates());

function updateLayDates() {
  $('lay-dates-summary').textContent = datesLabel(LAY.range);
}

// A start and an end close the calendar by themselves; one date and a click outside means no return date yet
const layCal = makeRangeCalendar($('lay-cal'), LAY.range, () => {
  updateLayDates();
  if (LAY.range.from && LAY.range.to) setLayDatesOpen(false);
});

layDatesBtn.addEventListener('click', () => {
  if (!$('lay-dates-pop').hidden) layCal.show(LAY.range.from ? parseIso(LAY.range.from) : new Date());
});

layForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  layOriginCombo.close();
  layDestCombo.close();

  const origin = layOriginCombo.resolve();
  const dest = layDestCombo.resolve();
  if (!origin || !dest) {
    showNote(layNote, 'Pick a city or country for both From and To, from the list.');
    return;
  }
  if (origin.name === dest.name) {
    showNote(layNote, 'From and To are the same place. Pick a different destination.');
    return;
  }

  if (!ensureLayMap()) return;

  const token = ++LAY.token;
  LAY.origin = origin;
  LAY.dest = dest;
  LAY.nights = Number($('lay-nights').value);
  LAY.depart = LAY.range.from;
  LAY.adults = Math.max(1, layTravellers.list().length);
  LAY.searched = true;
  LAY.selected = null;
  LAY.direct = 0;
  LAY.legs = new Map();
  LAY.source = null;
  showNote(layNote, 'Looking for stops…');
  const button = layForm.querySelector('.search-btn');
  button.classList.add('is-busy');
  button.disabled = true;
  renderLay();
  // both ends in view, clear of the search bar above and the AI bar below; once the screen has its size (it may have just opened)
  const fitEnds = () => {
    if (LAY.map.leaflet && LAY.map.leaflet.invalidateSize) LAY.map.leaflet.invalidateSize();
    LAY.map.fit([[origin.lat, origin.lon], [dest.lat, dest.lon]], { paddingTopLeft: [80, 300], paddingBottomRight: [80, 130], maxZoom: 4 });
  };
  fitEnds();
  setTimeout(fitEnds, 60);

  // Real prices from the server. Nothing is made up when it cannot be reached.
  let data = null;
  try {
    data = await apiGet('layover', layParams(origin, dest));
  } catch (error) {
    console.warn(`Detour server not used for layovers (${error.message})`);
  }
  if (token !== LAY.token) return;   // a newer search has started
  button.classList.remove('is-busy');
  button.disabled = false;
  layShow(data);
});

// What the server is asked: the route, the nights, the first flight's date and one passport per traveller
function layParams(origin, dest) {
  const params = [['origin', origin.name], ['destination', dest.name], ['nights', String(LAY.nights)]];
  if (LAY.range.from) params.push(['depart', LAY.range.from]);
  layTravellers.list().filter(Boolean).forEach((c) => params.push(['passport', c.code.toUpperCase()]));
  return params;
}

function layShow(data) {
  if (!data) {
    showNote(layNote, 'The prices could not be loaded. Check your connection and search again.');
  } else if (!data.direct) {
    showNote(layNote, `There is no fare on file for ${LAY.origin.name} to ${LAY.dest.name}, so stops cannot be compared with it.`);
  } else {
    LAY.direct = data.direct.flight;
    LAY.legs = new Map(Object.entries(data.hubs));
    LAY.source = { isEstimate: data.prices.is_estimate, snapshotAt: data.prices.snapshot_at, realFares: data.prices.real_fares || 0, viaHubFares: data.prices.via_hub_fares || 0, totalFares: data.prices.total_fares || 0, source: 'api' };
    showNote(layNote, layNoteText(data));
    layNote.dataset.kind = 'info';      // the long explanation is for laptops; phones show only the problems
  }
  renderLay();
}

function layNoteText(data) {
  const parts = [`Approximate one-way prices per person: ${fareLabel(LAY.source)}.`];
  parts.push(LAY.legs.size
    ? 'Every stop is two separate tickets (a self-transfer). Click one to see what that risks, and to check the real prices.'
    : 'No stop has prices for this trip.');
  const names = (reason) => data.skipped.filter((s) => s.reason === reason).map((s) => s.hub);
  const blocked = names('visa');
  if (blocked.length) {
    const shown = blocked.slice(0, 5).join(', ') + (blocked.length > 5 ? ` and ${blocked.length - 5} more` : '');
    parts.push(`Not shown, because someone in your group would need a visa first: ${shown}.`);
  }
  if (names('detour').length) parts.push(`${names('detour').length} more are too far out of the way.`);
  if (!data.travellers_checked) parts.push('Add passports to check whether you can enter each stop.');
  return parts.join(' ');
}

const layAiForm = $('ai-form-lay');
const layAiInput = $('ai-input-lay');

bindHelperBar(layAiForm, layAiInput, 'layover', () => {
  const from = $('lay-origin').value.trim();
  const to = $('lay-dest').value.trim();
  return [from && `from ${from}`, to && `to ${to}`].filter(Boolean).join(', ');
});

// Meet half way and the Visa map have a bar of their own too, like the other map pages
bindHelperBar($('ai-form-meet'), $('ai-input-meet'), 'meet');
bindHelperBar($('ai-form-visa'), $('ai-input-visa'), 'visa');

setupFullscreen(layTool, $('lay-full'), () => {
  if (LAY.map) LAY.map.invalidate();
});

updateLayDates();

/* ---------- book your trip ---------- */

function renderBook() {
  if (pendingBooking) {
    renderBookTrip(pendingBooking);
    return;
  }
  const body = $('book-body');
  const lede = $('book-lede');
  body.replaceChildren();

  const ready = DEST.searched && DEST.chosen.length === DEST.count;
  const back = el('button', 'Back to destinations');
  back.type = 'button';
  back.className = 'pill';
  back.addEventListener('click', () => go('plan/destinations'));

  if (!ready) {
    lede.textContent = 'No trip is set yet. Choose your stops on Find destinations first.';
    lede.hidden = false;
    body.appendChild(back);
    return;
  }

  lede.hidden = true;

  const card = el('div');
  card.className = 'book-card';

  const route = el('div');
  route.className = 'book-section';
  route.appendChild(el('h3', 'Route'));
  const stops = el('ul');
  stops.className = 'book-stops';
  [DEST.origin].concat(DEST.chosen).forEach((c, i) => {
    const item = el('li');
    item.appendChild(el('span', i === 0 ? `Start from ${c.name}` : `${i}. ${c.name}`));
    if (i > 0) item.appendChild(el('small', c.country));
    stops.appendChild(item);
  });
  route.appendChild(stops);
  card.appendChild(route);

  const dates = el('div');
  dates.className = 'book-section';
  dates.appendChild(el('h3', 'Dates'));
  dates.appendChild(
    el(
      'p',
      DEST.dated
        ? `${formatDate(DEST.range.from)} to ${formatDate(DEST.range.to)}, ${DEST.nights} nights`
        : 'No dates set.'
    )
  );
  card.appendChild(dates);

  const travellers = destTravellers.list();
  const people = el('div');
  people.className = 'book-section';
  people.appendChild(el('h3', 'Travellers'));
  const nationalities = travellers.map((c) => (c ? c.name : 'nationality not given')).join(', ');
  people.appendChild(
    el('p', `${travellers.length} ${travellers.length === 1 ? 'traveller' : 'travellers'}. ${nationalities}`)
  );
  card.appendChild(people);

  const flights = DEST.chosen.reduce((sum, c) => sum + DEST.fares.get(c.name).flight, 0);
  const stays = DEST.chosen.reduce((sum, c) => sum + nightlyAllIn(DEST.fares.get(c.name)), 0);
  const cost = el('div');
  cost.className = 'book-section';
  cost.appendChild(el('h3', 'Estimated cost'));
  const totals = el('div');
  totals.className = 'book-totals';
  totals.append(
    statBox('Flights', euro(flights)),
    statBox('Trip, avg per person', euro(flights + DEST.nights * stays))
  );
  cost.appendChild(totals);
  card.appendChild(cost);

  body.appendChild(card);

  const confirm = el('button', 'Confirm booking');
  confirm.type = 'button';
  confirm.className = 'pill solid';

  const foot = el('div');
  foot.className = 'book-foot';
  foot.append(confirm, back);
  body.append(foot);
}

/* ---------- start ---------- */

function setMenuOpen(layout, open) {
  layout.classList.toggle('is-collapsed', !open);
  const button = layout.querySelector('.sidebar-toggle');
  if (!button) return;
  const label = open ? 'Hide menu' : 'Show menu';
  button.setAttribute('aria-expanded', String(open));
  button.setAttribute('aria-label', label);
  button.title = label;
}

document.querySelectorAll('.sidebar-toggle').forEach((button) => {
  button.addEventListener('click', () => {
    const layout = button.closest('.layout');
    setMenuOpen(layout, layout.classList.contains('is-collapsed'));
  });
});

// Phones: the side menu is a drawer on the left edge. It starts shut, closes when an item is
// picked, when the dimmed page beside it is tapped, and on Escape. The laptop keeps its fixed menu.
document.querySelectorAll('.layout > .sidebar').forEach((sidebar) => {
  const layout = sidebar.closest('.layout');
  if (isPhone()) setMenuOpen(layout, false);
  sidebar.addEventListener('click', (event) => {
    if (!isPhone()) return;
    if (event.target === sidebar || event.target.closest('.side-item')) setMenuOpen(layout, false);
  });
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !isPhone()) return;
  document.querySelectorAll('.layout:not(.is-collapsed) > .sidebar').forEach((s) => setMenuOpen(s.closest('.layout'), false));
});

window.addEventListener('hashchange', () => {
  // Leaving the destinations page closes its full screen view.
  setDestFullscreen(false);
});

// A click on the box around a picker opens it, as a click on its words does.
document.addEventListener('click', (event) => {
  const target = event.target;
  if (!target.closest) return;
  const seg = target.closest('.sbar-seg');
  if (!seg || target.closest('button, input, select, label, .pop, .pax-panel')) return;
  const trigger = seg.querySelector(':scope > .sbar-trigger');
  if (trigger) trigger.click();
});

showView();
startGlobalHelper();   // the floating bar for the screens that have none of their own (helper.js)

// A new currency redraws what is on screen. Pages that are not showing are drawn when they open.
window.addEventListener('currencychange', () => {
  const shown = (name) => {
    const panel = document.querySelector(`[data-tool-panel="${name}"]`);
    return !!panel && !panel.hidden;
  };
  if (shown('dashboard')) renderDashboard();
  if (shown('flights') && lastFlightSearch) showFlightList(lastFlightSearch);
  if (shown('destinations')) {
    renderDest();
    renderDestSummary();
  }
});

// The home page fills exactly the space under the top bar, so it needs no scrolling
function measureTopbar() {
  const bar = document.querySelector('.topbar');
  if (bar) document.documentElement.style.setProperty('--topbar-h', `${bar.offsetHeight}px`);
}
window.addEventListener('resize', measureTopbar);
measureTopbar();

/* ---------- search bars fold up after a search ----------
   Once a bar has been searched, it folds into a low, see-through strip three seconds after the pointer
   leaves it. It opens again as soon as the pointer comes back or a field gets focus. */
function foldingBar(form, { live = false } = {}) {
  // Typed places keep a word of their label when folded: From Dubai, To London
  form.querySelectorAll('.sbar-seg').forEach((seg) => {
    const label = seg.querySelector(':scope > .sbar-label');
    const input = seg.querySelector(':scope > input[type="text"]');
    if (label && input) seg.dataset.prefix = label.textContent.trim().split(/\s+/)[0];
  });

  let timer = null;
  let searched = false;
  const ownsPop = (target) => [...pops.entries()].some(([node, entry]) => form.contains(entry.anchor) && node.contains(target));
  // Typing in a field, or a pop-up of the bar being open, keeps it open
  const busy = () => (form.contains(document.activeElement) && document.activeElement.matches('input, select'))
    || [...pops.values()].some((entry) => form.contains(entry.anchor));
  /* While folded, the page's title and its list / map switch step aside too (on the tool the bar is in now: the Book
     flights bar moves between tools). They come back only when the bar is pressed, not when the pointer passes over it. */
  const toolOf = () => form.closest('.tool');
  const showHead = () => document.querySelectorAll('.tool.bar-folded').forEach((t) => t.classList.remove('bar-folded'));
  const open = () => {
    clearTimeout(timer);
    timer = null;
    form.classList.remove('is-compact');
  };
  window.addEventListener('hashchange', () => { const layout = form.closest('.layout'); if (layout) layout.style.minHeight = ''; });
  const press = () => {
    open();
    showHead();
    if (live) searched = true;
  };
  // On a phone a bar folds only after a search, the moment the person taps somewhere else (no timer)
  const phoneNow = () => window.matchMedia('(max-width: 760px)').matches;
  const filled = () => [...form.querySelectorAll('input')].some((i) => i.type !== 'hidden' && i.type !== 'checkbox' && i.value.trim());
  const foldLater = (now = false) => {
    if (!searched || timer || form.classList.contains('is-compact')) return;
    // Book flights before a search (its first screen): the bar stays open however the page is scrolled
    if (form.id === 'flight-form' && !document.body.classList.contains('book-searched')) return;
    if (phoneNow() && (!now || (live && !filled()))) return;
    timer = setTimeout(function tryFold() {
      if (busy()) {
        timer = setTimeout(tryFold, 1000);
        return;
      }
      timer = null;
      if (!form.isConnected || !form.offsetParent) return;
      // On a phone the page keeps its height as the bar folds, so it does not jump and the tab bar stays put
      const layout = phoneNow() ? form.closest('.layout') : null;
      if (layout) layout.style.minHeight = `${layout.offsetHeight}px`;
      form.classList.add('is-compact');
      const tool = toolOf();
      if (tool) tool.classList.add('bar-folded');
    }, phoneNow() ? 0 : 3000);
  };

  form.addEventListener('submit', () => {
    searched = true;
    foldLater();
  });
  form.addEventListener('focusin', (event) => { if (event.target.matches('input, select')) press(); });
  document.addEventListener('pointermove', (event) => {
    if (!form.isConnected || !form.offsetParent || event.pointerType === 'touch') return;
    if (form.contains(event.target) || ownsPop(event.target)) open();
    else foldLater();
  });
  // A press (a click, or a tap on a phone) on the bar opens it with its title; a press elsewhere lets it fold
  document.addEventListener('pointerdown', (event) => {
    if (!form.isConnected || !form.offsetParent) return;
    if (form.contains(event.target) || ownsPop(event.target)) press();
    else foldLater(true);
  }, true);
  // On a phone there is no pointer to leave the bar: scrolling the results folds it
  window.addEventListener('scroll', () => {
    if (form.isConnected && form.offsetParent && !form.contains(document.activeElement)) foldLater();
  }, { capture: true, passive: true });
  // Cards placed under the bar follow it as it folds and opens
  form.addEventListener('transitionend', () => {
    if ((form.id === 'dest-form' || form.id === 'flight-form') && typeof placeDestSummary === 'function') placeDestSummary();
  });
}

['flight-form', 'dest-form', 'lay-form'].forEach((id) => {
  const form = document.getElementById(id);
  if (form) foldingBar(form);
});
// Explore the map has no Search button: its bar folds once something has been chosen in it
if (document.getElementById('explore-bar')) foldingBar(document.getElementById('explore-bar'), { live: true });


/* ---------- Privacy: a pop-up over whatever page the person is on, with a cross in its corner ---------- */
function openPrivacy() {
  if (document.querySelector('.privacy-overlay')) return;
  const source = document.querySelector('.privacy-view');
  if (!source) return;
  const overlay = el('div');
  overlay.className = 'privacy-overlay';
  const box = el('section');
  box.className = 'privacy-pop';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Privacy');
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'itin-close privacy-close';
  close.setAttribute('aria-label', 'Close');
  const body = el('div');
  body.className = 'privacy-scroll';
  body.append(el('h2', 'Privacy'));
  Array.from(source.children).forEach((child) => { if (child.tagName !== 'H2') body.appendChild(child.cloneNode(true)); });
  box.append(close, body);
  overlay.appendChild(box);
  const shut = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (event) => { if (event.key === 'Escape') shut(); };
  close.addEventListener('click', shut);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) shut(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  close.focus();
}

document.addEventListener('click', (event) => {
  const link = event.target.closest && event.target.closest('a[href="#privacy"]');
  if (!link) return;
  event.preventDefault();
  openPrivacy();
});

// A link straight to #privacy opens the page the person was on (or the start) with the pop-up over it
if (window.location.hash === '#privacy') {
  history.replaceState(null, '', window.location.pathname + window.location.search);
  window.addEventListener('load', openPrivacy);
}
