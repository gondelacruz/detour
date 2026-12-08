/* Detour: Review my plans. My trips (a calendar of the next six months, or cards), itineraries and
   the flight tracker. Ideas are the saved trips from Plan my trip; booked trips are kept here. */

const BOOKED_KEY = 'detour.booked';
const SEEDED_KEY = 'detour.review-seeded';
const MONTHS_SHOWN = 6;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TRIP_TONES = [
  ['#3a6f8f', '#1c2630'], ['#3f7d62', '#20402f'], ['#8a6d3b', '#3e2f17'],
  ['#6b5b95', '#2e2547'], ['#b0546b', '#4a1f2b'], ['#2f7f86', '#173b3e'],
];

const tripsView = { view: 'calendar', status: 'all', month: 'any' };
let bookedTrips = readStore(BOOKED_KEY, []);

// The stages of a trip: an idea (saved), a plan confirmed, then booked. Booked trips live in their own list; the other two are in the saved list
const TRIP_STAGES = [['idea', 'Idea'], ['planned', 'Planned'], ['booked', 'Booked']];
const TRIP_STAGE_NAME = { idea: 'Idea', planned: 'Planned', booked: 'Booked' };

function tripStageOf(trip, booked) {
  return booked ? 'booked' : trip.stage === 'planned' ? 'planned' : 'idea';
}

/* ---------- dates ---------- */

function isoDay(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

function today() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function monthName(date, withYear = true) {
  return date.toLocaleDateString('en-GB', withYear ? { month: 'long', year: 'numeric' } : { month: 'long' });
}

function shortRange(from, to) {
  const sameMonth = from.getMonth() === to.getMonth() && from.getFullYear() === to.getFullYear();
  const a = from.toLocaleDateString('en-GB', sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' });
  const b = to.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${a} – ${b}`;
}

/* ---------- the trips ---------- */

function cityByName(name) {
  return CITIES.find((c) => c.name === name);
}

// A sample trip in the same shape Plan my trip saves
function sampleTrip(names, startOffset, nights, perPerson, people, booked) {
  const stops = names.map(cityByName).filter(Boolean);
  if (!stops.length) return null;
  const from = addDays(today(), startOffset);
  const per = Math.max(1, Math.round(nights / stops.length));
  let day = 1;
  const days = stops.map((c, i) => {
    const length = i === stops.length - 1 ? nights - per * (stops.length - 1) : per;
    const d = { from: day, to: day + length - 1, city: { name: c.name, wiki: c.wiki, highlights: c.highlights } };
    day += length;
    return d;
  });
  return {
    id: `sample-${names.join('-')}-${startOffset}`,
    sample: true,
    origin: 'Dubai',
    origins: [{ name: 'Dubai', flights: 0 }],
    nationalities: ['Spain'],
    stops: stops.map((c) => ({ name: c.name, country: c.country, wiki: c.wiki, lat: c.lat, lon: c.lon })),
    nights,
    dates: startOffset === null ? null : { from: isoDay(from), to: isoDay(addDays(from, nights)) },
    travellers: [
      { name: 'You', origin: 'Dubai', passports: ['Spain'] },
      { name: 'Lucía', origin: 'Madrid', passports: ['Spain'] },
      { name: 'Omar', origin: 'Abu Dhabi', passports: ['Jordan'] },
      { name: 'Mei', origin: 'Dubai', passports: ['China'] },
    ].slice(0, people),
    people,
    flights: perPerson * people * 0.6,
    perPerson,
    total: perPerson * people,
    days,
    booked,
  };
}

// The first visit fills the section with a few example trips, so the calendar has something to show
function seedExamples() {
  if (authUser() || readStore(SEEDED_KEY, false)) return;   // signed-in people start with their own trips only
  writeStore(SEEDED_KEY, true);
  if (bookedTrips.length || savedStore.list.length) return;
  const booked = [
    sampleTrip(['Tbilisi'], 25, 6, 640, 3, true),
    sampleTrip(['Lisbon', 'Porto'], 81, 7, 1180, 2, true),
    sampleTrip(['Tokyo'], 131, 10, 1950, 2, true),
  ].filter(Boolean);
  const ideas = [
    sampleTrip(['Marrakech'], 60, 4, 520, 4, false),
    sampleTrip(['Vienna', 'Budapest'], 104, 5, 760, 2, false),
    sampleTrip(['Kraków', 'Prague'], null, 6, 690, 3, false),
  ].filter(Boolean);
  bookedTrips = booked;
  writeStore(BOOKED_KEY, bookedTrips);
  savedStore.list.push(...ideas);
  storeSavedTrips(savedStore.list);
}

// Every trip, booked or an idea, in one shape for the views
function allTrips() {
  const view = (trip, booked) => {
    const from = trip.dates && trip.dates.from ? parseIso(trip.dates.from) : null;
    let to = trip.dates && trip.dates.to ? parseIso(trip.dates.to) : null;
    if (from && !to) to = addDays(from, trip.nights || 1);
    return {
      trip,
      id: trip.id,
      booked,
      stage: tripStageOf(trip, booked),
      sample: !!trip.sample,
      title: trip.stops.map((s) => s.name).join(' · '),
      short: trip.stops.length > 1 ? `${trip.stops[0].name} +${trip.stops.length - 1}` : trip.stops[0].name,
      countries: [...new Set(trip.stops.map((s) => s.country))].join(', '),
      wiki: trip.stops[0].wiki,
      from,
      to,
      nights: trip.nights,
      people: trip.people || (trip.travellers || []).length || 1,
      perPerson: trip.perPerson,
    };
  };
  const seen = new Set();
  return [...bookedTrips.map((t) => view(t, true)), ...savedStore.list.map((t) => view(t, false))]
    .filter((t) => !seen.has(t.id) && seen.add(t.id))         // a trip in both lists (booked, then saved again) shows once
    .sort((a, b) => (a.from ? a.from.getTime() : Infinity) - (b.from ? b.from.getTime() : Infinity));
}

function tripTone(item) {
  let h = 0;
  for (const ch of item.title) h = (h * 31 + ch.codePointAt(0)) | 0;
  return TRIP_TONES[Math.abs(h) % TRIP_TONES.length];
}

// A photo of the first stop, with a colour of its own while it loads (or when there is none)
function paintTrip(node, item, shade = 'rgba(20, 28, 36, .35)') {
  const [a, b] = tripTone(item);
  node.style.backgroundImage = `linear-gradient(135deg, ${a}, ${b})`;
  loadPhoto(item.wiki).then((url) => {
    if (url) node.style.backgroundImage = `linear-gradient(${shade}, ${shade}), url("${url}")`;
  });
}

function filteredTrips() {
  return allTrips().filter((t) => {
    if (tripsView.status === 'booked' && t.stage !== 'booked') return false;
    if (tripsView.status === 'planned' && t.stage !== 'planned') return false;
    if (tripsView.status === 'ideas' && t.stage !== 'idea') return false;
    if (tripsView.month === 'undated') return !t.from;
    if (tripsView.month !== 'any') {
      if (!t.from) return false;
      const [y, m] = tripsView.month.split('-').map(Number);
      const start = new Date(y, m - 1, 1);
      const end = new Date(y, m, 0);
      if (t.to < start || t.from > end) return false;
    }
    return true;
  });
}

function bookTrip(trip) {
  const index = savedStore.list.findIndex((t) => t.id === trip.id);
  if (index >= 0) {
    savedStore.list.splice(index, 1);
    storeSavedTrips(savedStore.list);
  }
  if (!bookedTrips.some((t) => t.id === trip.id)) bookedTrips.unshift({ ...trip, booked: true, stage: 'booked' });
  writeStore(BOOKED_KEY, bookedTrips);
}

/* Moves a trip to another stage (idea, planned or booked), wherever it is kept now. Booked trips are in their own list, so going back
   from booked puts the trip in the saved list again. The itinerary belongs to the trip's id and does not move. */
function setTripStage(item, stage) {
  if (!TRIP_STAGE_NAME[stage] || stage === item.stage) return;
  if (stage === 'booked') {
    bookTrip(item.trip);
    return;
  }
  if (item.booked) {
    bookedTrips = bookedTrips.filter((t) => t.id !== item.id);
    writeStore(BOOKED_KEY, bookedTrips);
    const back = { ...item.trip, stage };
    delete back.booked;
    savedStore.list.unshift(back);
  } else {
    item.trip.stage = stage;
  }
  storeSavedTrips(savedStore.list);
}

/* Removes a trip everywhere: the calendar, the cards and its itinerary (a trip and its itinerary are one thing). A copy of the same trip
   kept in the other list, or saved twice from different screens, goes too. */
function forgetTrip(item) {
  const gone = new Set([item.id, ...[...bookedTrips, ...savedStore.list].filter((t) => t.id !== item.id && sameTrip(t, item.trip)).map((t) => t.id)]);
  if (bookedTrips.some((t) => gone.has(t.id))) {
    bookedTrips = bookedTrips.filter((t) => !gone.has(t.id));
    writeStore(BOOKED_KEY, bookedTrips);
  }
  if (savedStore.list.some((t) => gone.has(t.id))) {
    const kept = savedStore.list.filter((t) => !gone.has(t.id));
    savedStore.list.splice(0, savedStore.list.length, ...kept);    // the same array: other screens hold it
    storeSavedTrips(savedStore.list);
  }
  gone.forEach((id) => { if (typeof itinRemove === 'function') itinRemove(id); });
}

/* ---------- shared parts ---------- */

function statusBadge(item) {
  const stage = item.stage || (item.booked ? 'booked' : 'idea');
  const badge = el('span', TRIP_STAGE_NAME[stage]);
  badge.className = `rvt-badge is-${stage}`;
  return badge;
}

function datesText(item) {
  return item.from ? `${shortRange(item.from, item.to)} · ${item.nights} nights` : `No dates yet · ${item.nights} nights`;
}

function reviewButton(text, kind = 'solid') {
  const b = el('button', text);
  b.type = 'button';
  b.className = `acc-btn acc-btn-${kind}`;
  return b;
}

function tripActions(item, after) {
  const row = el('div');
  row.className = 'rvt-actions';
  const view = reviewButton('View itinerary', 'outline');
  view.addEventListener('click', (e) => {
    e.stopPropagation();
    closeTripDrawer();
    go(`itinerary/${encodeURIComponent(item.id)}`);
  });
  row.appendChild(view);
  if (!item.booked) {
    const book = reviewButton('Book flights');
    book.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTripDrawer();
      pendingBooking = item.trip;
      go('book');
    });
    row.appendChild(book);
  }
  const remove = el('button');
  remove.type = 'button';
  remove.className = 'acc-icon-btn';
  remove.title = 'Remove trip';
  remove.setAttribute('aria-label', `Remove ${item.title}`);
  remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/></svg>';
  remove.addEventListener('click', (e) => {
    e.stopPropagation();
    forgetTrip(item);
    after();
  });
  row.appendChild(remove);
  return row;
}

/* ---------- a trip opened from the calendar ---------- */

let drawer = null;

function closeTripDrawer() {
  if (drawer) drawer.hidden = true;
}

function openTripDrawer(item) {
  if (!drawer) {
    drawer = el('div');
    drawer.className = 'rvt-drawer';
    drawer.hidden = true;
    document.body.appendChild(drawer);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTripDrawer(); });
    document.addEventListener('click', (e) => {
      if (!drawer.hidden && !drawer.contains(e.target) && !e.target.closest('.rvc-bar, .rvt-card, .rvc-undated button')) closeTripDrawer();
    });
  }
  const photo = el('div');
  photo.className = 'rvt-drawer-photo';
  paintTrip(photo, item, 'rgba(20, 28, 36, .15)');
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'rvt-drawer-close';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closeTripDrawer);
  photo.append(statusBadge(item), close);

  const body = el('div');
  body.className = 'rvt-drawer-body';
  const title = el('h3', item.title);
  const sub = el('p', item.countries);
  sub.className = 'rvt-drawer-sub';
  const facts = el('div');
  facts.className = 'rvt-facts';
  [
    ['When', item.from ? shortRange(item.from, item.to) : 'No dates yet'],
    ['Length', `${item.nights} nights`],
    ['Travellers', String(item.people)],
  ].forEach(([k, v]) => {
    const f = el('div');
    f.append(el('span', k), el('strong', v));
    facts.appendChild(f);
  });
  const price = el('div');
  price.className = 'rvt-drawer-price';
  price.append(el('span', 'Per person'), flipPrice(item.perPerson));
  const stops = el('ol');
  stops.className = 'rvt-drawer-stops';
  (item.trip.days || []).forEach((d) => {
    const li = el('li');
    const when = item.from
      ? (d.from === d.to ? addDays(item.from, d.from - 1) : null)
      : null;
    const range = item.from
      ? (when ? when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : shortRange(addDays(item.from, d.from - 1), addDays(item.from, d.to - 1)))
      : (d.from === d.to ? `Day ${d.from}` : `Days ${d.from}–${d.to}`);
    const what = el('div');
    what.append(el('strong', d.city.name));
    if (d.city.highlights && d.city.highlights.length) what.appendChild(el('small', d.city.highlights.slice(0, 3).join(' · ')));
    li.append(what, el('span', range));
    stops.appendChild(li);
  });
  // Who is going
  const people = el('div');
  people.className = 'rvt-people';
  people.appendChild(el('h4', 'Who is going'));
  (item.trip.travellers || []).forEach((p, i) => {
    const row = el('div');
    row.className = 'rvt-person';
    const who = el('div');
    const passports = (p.passports || []).join(', ');
    who.append(el('strong', p.name), el('span', [p.origin ? `from ${p.origin}` : '', passports].filter(Boolean).join(' · ')));
    const flags = el('span');
    flags.className = 'rvt-person-flags';
    (p.passports || []).forEach((n) => {
      const c = COUNTRIES.find((x) => x.name === n);
      if (c) flags.appendChild(flagImage(c.code));
    });
    row.append(avatarFor(p.name, i, 'sm'), who, flags);
    people.appendChild(row);
  });
  const itineraryHead = el('h4', 'Itinerary');
  itineraryHead.className = 'rvt-drawer-h';
  body.append(title, sub, facts, price, people, itineraryHead, stops, tripActions(item, () => { closeTripDrawer(); renderTrips(); }));
  drawer.replaceChildren(photo, body);
  drawer.hidden = false;
}

/* ---------- My trips: calendar ---------- */

// Several trips on the same dates: a list to open each one
function openDecidingDrawer(group) {
  openTripDrawer(group.trips[0]);
  const body = drawer.querySelector('.rvt-drawer-body');
  const photo = drawer.querySelector('.rvt-drawer-photo');
  photo.remove();
  const head = el('div');
  head.className = 'rvt-deciding-head';
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'rvt-drawer-close';
  close.addEventListener('click', closeTripDrawer);
  head.append(el('h3', 'Deciding'), el('p', `${group.trips.length} trips on ${shortRange(group.from, group.to)}`), close);
  const list = el('div');
  list.className = 'rvt-deciding-list';
  group.trips.forEach((t) => {
    const row = el('button');
    row.type = 'button';
    row.className = 'rvt-deciding-row';
    row.appendChild(tripRow(t));
    row.addEventListener('click', (e) => { e.stopPropagation(); openTripDrawer(t); });
    list.appendChild(row);
  });
  body.replaceChildren(list);
  drawer.prepend(head);
}


function tripInitials(item) {
  const names = item.trip.stops.map((s) => s.name);
  if (names.length === 1) return names[0].normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase();
  return names.map((n) => n[0].toUpperCase()).join('·');
}

// Hovering a trip shows a short summary above it
let tripTip = null;

function tripRow(t) {
  const row = el('div');
  row.className = 'rvc-tip-row';
  const thumb = el('i');
  paintTrip(thumb, t);
  const text = el('div');
  const head = el('div');
  head.className = 'rvc-tip-head';
  head.append(el('strong', t.title), statusBadge(t));
  text.append(head, el('span', datesText(t)), el('span', `${t.people} ${t.people === 1 ? 'traveller' : 'travellers'} · ${money(t.perPerson)} per person`));
  row.append(thumb, text);
  return row;
}

function showTripTip(item, anchor) {
  if (!tripTip) {
    tripTip = el('div');
    tripTip.className = 'rvc-tip';
    document.body.appendChild(tripTip);
  }
  if (item.deciding) {
    const title = el('p', `Deciding between ${item.trips.length} trips`);
    title.className = 'rvc-tip-title';
    tripTip.replaceChildren(title, ...item.trips.map(tripRow));
    tripTip.classList.add('is-list');
    placeTip(anchor);
    return;
  }
  tripTip.classList.remove('is-list');
  const thumb = el('i');
  paintTrip(thumb, item);
  const text = el('div');
  const head = el('div');
  head.className = 'rvc-tip-head';
  head.append(el('strong', item.title), statusBadge(item));
  text.append(
    head,
    el('span', datesText(item)),
    el('span', `${item.people} ${item.people === 1 ? 'traveller' : 'travellers'} · ${money(item.perPerson)} per person`)
  );
  tripTip.replaceChildren(thumb, text);
  placeTip(anchor);
}

function placeTip(anchor) {
  tripTip.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = 300;
  tripTip.style.left = `${Math.max(12, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 12))}px`;
  const h = tripTip.offsetHeight;
  tripTip.style.top = `${r.top - h - 10 > 12 ? r.top - h - 10 : r.bottom + 10}px`;
}

function hideTripTip() {
  if (tripTip) tripTip.hidden = true;
}


function monthGrid(first, trips) {
  const card = el('section');
  card.className = 'rvc-month';
  const head = el('h3', monthName(first, false));
  if (first.getMonth() === 0 || first.getTime() === new Date(today().getFullYear(), today().getMonth(), 1).getTime()) head.appendChild(el('small', ` ${first.getFullYear()}`));
  card.appendChild(head);

  const names = el('div');
  names.className = 'rvc-weekdays';
  WEEKDAYS.forEach((d) => names.appendChild(el('span', d[0])));
  card.appendChild(names);

  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  // Weeks start on Monday
  let start = addDays(first, -((first.getDay() + 6) % 7));
  const now = today();
  while (start <= last) {
    const end = addDays(start, 6);
    const week = el('div');
    week.className = 'rvc-week';

    // The trips that touch this week, each on the first lane free for its days
    const lanes = [];
    const bars = [];
    trips.forEach((t) => {
      if (!t.from || t.to < start || t.from > end) return;
      const s = t.from < start ? start : t.from;
      const e = t.to > end ? end : t.to;
      // Only the days of this month count; days of the next or last month are shown on their own month
      const ms = s < first ? first : s;
      const me = e > last ? last : e;
      if (ms > me) return;
      const c0 = (ms.getDay() + 6) % 7;
      const c1 = (me.getDay() + 6) % 7;
      let lane = lanes.findIndex((busy) => busy.every((c) => c < c0 || c > c1));
      if (lane < 0) { lanes.push([]); lane = lanes.length - 1; }
      for (let c = c0; c <= c1; c += 1) lanes[lane].push(c);
      bars.push({ t, c0, c1, lane, startsHere: t.from >= ms, endsHere: t.to <= me });
    });
    // A week with no trips stays short; one with trips grows a lane for each
    // A trip lies over its dates, so the day numbers under it are hidden; a second trip on the same days takes a row below
    week.style.gridTemplateRows = `repeat(${Math.max(1, lanes.length)}, 36px)`;

    for (let i = 0; i < 7; i += 1) {
      const day = addDays(start, i);
      const inMonth = day.getMonth() === first.getMonth();
      const cell = el('span', inMonth ? String(day.getDate()) : '');
      cell.className = `rvc-day${inMonth ? '' : ' is-out'}${isoDay(day) === isoDay(now) ? ' is-today' : ''}${day < now && inMonth ? ' is-past' : ''}${i > 4 ? ' is-weekend' : ''}`;
      cell.style.gridColumn = String(i + 1);
      week.appendChild(cell);
    }
    bars.forEach(({ t, c0, c1, lane, startsHere, endsHere }) => {
      const bar = el('button');
      bar.type = 'button';
      bar.className = `rvc-bar ${t.deciding ? 'is-deciding' : `is-${t.stage || (t.booked ? 'booked' : 'idea')}`}${startsHere ? ' starts' : ''}${endsHere ? ' ends' : ''}`;
      bar.style.gridColumn = `${c0 + 1} / ${c1 + 2}`;
      bar.style.gridRow = String(lane + 1);
      if (!t.deciding) paintTrip(bar, t, 'rgba(20, 28, 36, .45)');
      // Three days or more show the name; a short stretch (a weekend) shows the initials
      bar.appendChild(el('span', t.deciding ? (c1 - c0 >= 2 ? `Deciding · ${t.trips.length}` : t.short) : c1 - c0 >= 2 ? t.title : tripInitials(t)));
      bar.addEventListener('click', () => { hideTripTip(); if (t.deciding) openDecidingDrawer(t); else openTripDrawer(t); });
      bar.addEventListener('mouseenter', () => showTripTip(t, bar));
      bar.addEventListener('mouseleave', hideTripTip);
      week.appendChild(bar);
    });
    card.appendChild(week);
    start = addDays(start, 7);
  }
  return card;
}

// Trips whose dates overlap become one "Deciding" entry; hovering it lists them all
function groupOverlaps(trips) {
  const dated = trips.filter((t) => t.from).sort((a, b) => a.from - b.from);
  const groups = [];
  dated.forEach((t) => {
    const last = groups[groups.length - 1];
    if (last && t.from <= last.to) {
      last.trips.push(t);
      if (t.to > last.to) last.to = t.to;
    } else {
      groups.push({ trips: [t], from: t.from, to: t.to });
    }
  });
  return groups.map((g) => (g.trips.length === 1 ? g.trips[0] : {
    deciding: true,
    trips: g.trips,
    from: g.from,
    to: g.to,
    title: `Deciding · ${g.trips.length} trips`,
    short: `${g.trips.length}?`,
    booked: false,
    wiki: null,
  }));
}

function calendarView(trips) {
  const wrap = el('div');
  wrap.className = 'cal';
  const now = today();
  const grid = el('div');
  grid.className = 'rvc-grid';
  if (window.matchMedia('(max-width: 760px)').matches) {
    // Phones: one month at a time, with arrows for the others
    let offset = 0;
    const nav = el('div');
    nav.className = 'rvc-nav';
    const prev = el('button');
    prev.type = 'button';
    prev.setAttribute('aria-label', 'Previous month');
    prev.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
    const next = el('button');
    next.type = 'button';
    next.setAttribute('aria-label', 'Next month');
    next.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
    const draw = () => {
      prev.disabled = offset <= 0;
      next.disabled = offset >= MONTHS_SHOWN - 1;
      grid.replaceChildren(monthGrid(new Date(now.getFullYear(), now.getMonth() + offset, 1), groupOverlaps(trips)));
    };
    prev.addEventListener('click', () => { offset = Math.max(0, offset - 1); draw(); });
    next.addEventListener('click', () => { offset = Math.min(MONTHS_SHOWN - 1, offset + 1); draw(); });
    nav.append(prev, next);
    wrap.appendChild(nav);
    draw();
  } else {
    for (let i = 0; i < MONTHS_SHOWN; i += 1) {
      grid.appendChild(monthGrid(new Date(now.getFullYear(), now.getMonth() + i, 1), groupOverlaps(trips)));
    }
  }
  wrap.appendChild(grid);

  const undated = trips.filter((t) => !t.from);
  if (undated.length) {
    const tray = el('div');
    tray.className = 'rvc-undated';
    tray.appendChild(el('h4', 'No dates yet'));
    const row = el('div');
    undated.forEach((t) => {
      const chip = el('button');
      chip.type = 'button';
      const dot = el('i');
      paintTrip(dot, t);
      chip.append(dot, el('span', t.title), statusBadge(t));
      chip.addEventListener('click', () => openTripDrawer(t));
      row.appendChild(chip);
    });
    tray.appendChild(row);
    wrap.appendChild(tray);
  }
  return wrap;
}

/* ---------- My trips: cards ---------- */

function reviewTripCard(item) {
  const card = el('article');
  card.className = `rvt-card is-${item.stage || (item.booked ? 'booked' : 'idea')}`;
  const photo = el('div');
  photo.className = 'rvt-card-photo';
  paintTrip(photo, item, 'rgba(20, 28, 36, .1)');
  photo.appendChild(statusBadge(item));
  if (item.from) {
    const date = el('div');
    date.className = 'rvt-card-date';
    date.append(el('strong', String(item.from.getDate())), el('span', item.from.toLocaleDateString('en-GB', { month: 'short' })));
    photo.appendChild(date);
  }
  const body = el('div');
  body.className = 'rvt-card-body';
  const title = el('h3', item.title);
  const where = el('p', item.countries);
  where.className = 'rvt-card-where';
  const meta = el('p', `${datesText(item)} · ${item.people} ${item.people === 1 ? 'traveller' : 'travellers'}`);
  meta.className = 'rvt-card-meta';
  const foot = el('div');
  foot.className = 'rvt-card-foot';
  const price = el('div');
  price.className = 'rvt-card-price';
  price.append(flipPrice(item.perPerson, true), el('small', 'per person'));
  foot.append(price, tripActions(item, renderTrips));
  body.append(title, where, meta, foot);
  card.append(photo, body);
  card.addEventListener('click', () => openTripDrawer(item));
  return card;
}

function cardsView(trips) {
  const grid = el('div');
  grid.className = 'rvt-grid';
  trips.forEach((t) => grid.appendChild(reviewTripCard(t)));
  return grid;
}

/* ---------- My trips page ---------- */

function selectOfOptions(options, value, onChange) {
  const select = el('select');
  options.forEach(([v, t]) => {
    const o = el('option', t);
    o.value = v;
    if (v === value) o.selected = true;
    select.appendChild(o);
  });
  select.addEventListener('change', () => onChange(select.value));
  return select;
}

function renderTrips() {
  seedExamples();
  const root = $('review-trips');
  root.replaceChildren();
  const trips = filteredTrips();
  const all = allTrips();

  const head = el('header');
  head.className = 'rvts-head';
  const top = el('div');
  top.className = 'rvts-head-top';
  const titleBox = el('div');
  const counts = `${all.filter((t) => t.stage === 'booked').length} booked · ${all.filter((t) => t.stage === 'planned').length} planned · ${all.filter((t) => t.stage === 'idea').length} ideas`;
  titleBox.append(el('h2', 'My trips'), el('p', counts));
  const views = segmented([['calendar', 'Calendar'], ['cards', 'Cards']], tripsView.view, (v) => { tripsView.view = v; renderTrips(); });
  views.classList.add('rvts-views');
  top.append(titleBox, views);

  const filters = el('div');
  filters.className = 'rvts-filters';
  const status = segmented([['all', 'All'], ['booked', 'Booked'], ['planned', 'Planned'], ['ideas', 'Ideas']], tripsView.status, (v) => { tripsView.status = v; renderTrips(); });
  const now = today();
  const months = [['any', 'Any time']];
  for (let i = 0; i < 12; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    months.push([monthKey(d), monthName(d)]);
  }
  months.push(['undated', 'No dates yet']);
  const month = selectOfOptions(months, tripsView.month, (v) => { tripsView.month = v; renderTrips(); });
  month.className = 'rvts-month';
  month.setAttribute('aria-label', 'Filter by date');
  const legend = el('div');
  legend.className = 'rvts-legend';
  legend.innerHTML = '<span class="is-booked">Booked</span><span class="is-planned">Planned</span><span class="is-idea">Idea</span>';
  filters.append(status, month);
  if (tripsView.view === 'calendar') filters.appendChild(legend);
  head.append(top, filters);
  root.appendChild(head);

  if (!trips.length) {
    const empty = el('div');
    empty.className = 'rvts-empty';
    empty.append(el('strong', all.length ? 'No trips match these filters' : 'No trips yet'), el('span', all.length ? 'Try another month or show every trip.' : 'Save a trip in Plan my trip, or book one, and it shows here.'));
    if (tripsView.view === 'calendar' && all.length) root.appendChild(calendarView(trips));
    root.appendChild(empty);
    return;
  }
  root.appendChild(tripsView.view === 'calendar' ? calendarView(trips) : cardsView(trips));
}

/* ---------- Itineraries ---------- */

/* The trips that have (or can have) an itinerary, as cards. Each opens that trip's own page (workspace.js). */
function renderItineraries() {
  seedExamples();
  const root = $('review-itineraries');
  root.replaceChildren();
  const trips = allTrips();
  const head = el('header');
  head.className = 'review-head';
  const text = el('div');
  text.append(el('h2', 'Itineraries'), el('p', 'One for each trip you have booked or saved. Open one for the days, where you sleep and your flights.'));
  head.appendChild(text);
  root.appendChild(head);
  if (!trips.length) {
    const empty = el('div');
    empty.className = 'rvts-empty';
    empty.append(el('strong', 'No itineraries yet'), el('span', 'Save or book a trip and its days show here.'));
    root.appendChild(empty);
    return;
  }
  const grid = el('div');
  grid.className = 'ipl-grid';
  trips.forEach((t) => {
    const doc = itinGet(t.id);
    const card = el('a');
    card.className = 'ipl-card';
    card.href = `#itinerary/${encodeURIComponent(t.id)}`;
    const photo = el('span');
    photo.className = 'ipl-photo';
    paintTrip(photo, t);
    photo.appendChild(statusBadge(t));
    const body = el('span');
    body.className = 'ipl-body';
    const when = el('small', `${t.from ? shortRange(t.from, t.to) : 'No dates yet'} · ${t.people} ${t.people === 1 ? 'traveller' : 'travellers'}`);
    const state = el('em', doc ? `${doc.days.length} days planned` : 'Not planned yet');
    if (doc) state.className = 'is-ready';
    body.append(el('strong', t.title), when, state);
    card.append(photo, body);
    grid.appendChild(card);
  });
  root.appendChild(grid);
}

/* ---------- Flight tracker ---------- */

function sparkline(points, target) {
  const w = 260;
  const h = 64;
  const lo = Math.min(...points, target || Infinity) * 0.97;
  const hi = Math.max(...points) * 1.03;
  const x = (i) => (i / (points.length - 1)) * w;
  const y = (v) => h - ((v - lo) / (hi - lo)) * h;
  const line = points.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${w} ${h} L0 ${h} Z`;
  const goal = target ? `<line x1="0" x2="${w}" y1="${y(target).toFixed(1)}" y2="${y(target).toFixed(1)}" class="spark-goal"/>` : '';
  const last = points[points.length - 1];
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path class="spark-area" d="${area}"/>${goal}<path class="spark-line" d="${line}"/><circle class="spark-dot" cx="${w}" cy="${y(last).toFixed(1)}" r="4"/></svg>`;
}

/* The tracker shows real prices only: the cheapest one other travellers' searches found for the route and month,
   checked every day by the server (server/tracking.py). Routes live on the server, so it needs an account. */

const trackState = { routes: [], limit: 5, loaded: false };

function trackDay(iso) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function trackStatusText(route) {
  const move = route.change_since_last_eur;
  if (route.status === 'waiting') return 'No real price found yet. We check every day.';
  if (route.status === 'new') return 'First price found. The line grows as we check each day.';
  if (route.status === 'flat') return 'Same as the last check';
  return `${route.status === 'down' ? '↓' : '↑'} ${money(Math.abs(move))} since the last check`;
}

function routeCard(route, reload) {
  const latest = route.latest;
  const points = route.history.map((h) => h.price_eur);
  const under = route.below_target;

  const card = el('article');
  card.className = `track-card${under ? ' is-under' : ''}`;
  const head = el('div');
  head.className = 'track-head';
  const route1 = el('div');
  route1.className = 'track-route';
  route1.append(el('strong', airportCode(route.origin)), el('i'), el('strong', airportCode(route.destination)));
  const names = el('p', `${route.origin} to ${route.destination} · ${monthName(new Date(`${route.month}-01T00:00:00`))}`);
  names.className = 'track-names';
  const x = el('button', '×');
  x.type = 'button';
  x.className = 'acc-coupon-x';
  x.setAttribute('aria-label', 'Stop tracking');
  x.addEventListener('click', async () => {
    await authCall('DELETE', `tracking/${route.id}`);
    reload();
  });
  head.append(route1, x);

  const nowBox = el('div');
  nowBox.className = 'track-now';
  const delta = el('span', trackStatusText(route));
  delta.className = route.status === 'down' ? 'is-down' : route.status === 'up' ? 'is-up' : '';
  if (latest) nowBox.append(flipPrice(latest.price_eur), delta);
  else nowBox.append(delta);

  card.append(head, names, nowBox);

  if (points.length > 1) {
    const chart = el('div');
    chart.className = 'track-chart';
    chart.innerHTML = sparkline(points, route.target_eur);
    const scale = el('div');
    scale.className = 'track-scale';
    scale.append(el('span', trackDay(route.history[0].day)), el('span', `Low ${money(route.lowest_eur)}`), el('span', trackDay(latest.day)));
    card.append(chart, scale);
  }

  const alert = el('label');
  alert.className = 'track-alert';
  const input = el('input');
  input.type = 'number';
  input.min = '0';
  input.step = '5';
  input.placeholder = 'Your price';
  if (route.target_eur !== null) input.value = String(Math.round(route.target_eur * currency.rate));
  input.addEventListener('change', async () => {
    const value = input.value.trim() === '' ? null : Math.max(0, Number(input.value) || 0) / currency.rate;
    await authCall('PATCH', `tracking/${route.id}`, { target_eur: value });
    reload();
  });
  alert.append(el('span', `Tell me under ${currency.symbol.trim()}`), input);
  card.appendChild(alert);

  if (latest && route.target_eur !== null) {
    const status = el('p', under ? 'Below your price now. A good moment to book.' : `${money(latest.price_eur - route.target_eur)} above your price.`);
    status.className = 'track-status';
    card.appendChild(status);
  }
  if (latest) {
    const source = el('p', `Cheapest price found by travellers' searches, checked ${trackDay(latest.day)}. `);
    source.className = 'track-source';
    if (latest.link) {
      const link = el('a', 'See this fare on Aviasales');
      link.href = latest.link;
      link.target = '_blank';
      link.rel = 'noopener';
      source.appendChild(link);
    }
    card.appendChild(source);
  }
  return card;
}

async function renderTracker() {
  const root = $('review-tracker');
  root.replaceChildren();
  const head = el('header');
  head.className = 'review-head';
  const text = el('div');
  text.append(el('h2', 'Flight tracker'), el('p', 'Follow a route and see how its price moves. Set the price you want to pay.'));
  head.appendChild(text);
  root.appendChild(head);

  if (!authUser()) {
    const card = el('section');
    card.className = 'acc-card track-form-card';
    const login = reviewButton('Log in or register');
    login.addEventListener('click', () => openAccountPop());
    card.append(el('strong', 'Log in to track a route'), el('p', 'We check the price of every route you follow each day and show how it moves. It is free for up to 5 routes.'), login);
    root.appendChild(card);
    return;
  }

  const grid = el('div');
  grid.className = 'track-grid';
  const reload = async () => {
    const result = await authCall('GET', 'tracking');
    if (result.ok) {
      trackState.routes = result.data.routes;
      trackState.limit = result.data.limit;
      trackState.loaded = true;
    } else if (result.status === 401) {
      authForget();
      return;
    }
    drawRoutes();
  };

  // Add a route
  const form = el('div');
  form.className = 'track-form';
  const from = accPlace('', 'From', () => {});
  const to = accPlace('', 'To', () => {});
  const now = today();
  const months = [];
  for (let i = 0; i < 12; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    months.push([monthKey(d), monthName(d)]);
  }
  const month = selectOfOptions(months, months[1][0], () => {});
  month.className = 'rvts-month';
  const add = reviewButton('Track route');
  const error = el('p');
  error.className = 'acc-error';
  add.addEventListener('click', async () => {
    const a = from.input.value.trim();
    const b = to.input.value.trim();
    if (!a || !b) { error.textContent = 'Add where you fly from and to.'; return; }
    error.textContent = '';
    add.disabled = true;
    const result = await authCall('POST', 'tracking', { origin: a, destination: b, month: month.value });
    add.disabled = false;
    if (!result.ok) { error.textContent = authProblem(result, 'That route could not be tracked.'); return; }
    from.input.value = '';
    to.input.value = '';
    reload();
  });
  form.append(accField('From', from.wrap), accField('To', to.wrap), accField('Month', month), add);
  const formCard = el('section');
  formCard.className = 'acc-card track-form-card';
  const counter = el('small');
  counter.className = 'track-count';
  formCard.append(form, error, counter);
  root.append(formCard, grid);

  function drawRoutes() {
    counter.textContent = `${trackState.routes.length} of ${trackState.limit} routes tracked`;
    grid.replaceChildren();
    if (!trackState.routes.length) {
      const empty = el('div');
      empty.className = 'rvts-empty';
      empty.append(el('strong', 'No routes tracked'), el('span', 'Add one above to follow its price.'));
      grid.appendChild(empty);
    }
    trackState.routes.forEach((r) => grid.appendChild(routeCard(r, reload)));
  }

  if (trackState.loaded) drawRoutes();
  else grid.appendChild(el('p', 'Loading your routes...'));
  reload();
}

/* ---------- the section ---------- */

function renderReview(name) {
  closeTripDrawer();
  if (name === 'trips') renderTrips();
  if (name === 'itineraries') renderItineraries();
  if (name === 'tracker') renderTracker();
}

window.addEventListener('currencychange', () => {
  const panel = document.querySelector('[data-view="review"]');
  if (panel && !panel.hidden) renderReview(lastTool.review);
});
