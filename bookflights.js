/* Book flights is the one place to search. The bar asks for passengers (each with a passport and where they fly from),
   a destination (empty means Anywhere), dates, a price and filters. What opens depends on what was filled in:

     no destination, one origin ........ the destinations map (Find destinations)
     no destination, several origins ... Meet half way
     a destination, flexible layover ... Find me a layover
     a destination ..................... the flight list

   Those tools keep doing the work; this file only hands the search over, with the bar's values put into theirs.
   The menu shows all of them under "Book flights". */

const BOOK_FILTERS = { layover: false, visa: 'any' };

const bookFiltersWrap = document.getElementById('flight-filters-wrap');
const bookFiltersBtn = document.getElementById('flight-filters-btn');
const bookFiltersPop = document.getElementById('flight-filters-pop');
const bookFiltersSummary = document.getElementById('flight-filters-summary');
const bookLayoverBox = document.getElementById('filter-layover');

const VISA_FILTER_TEXT = { any: '', free: 'Visa free', easy: 'Visa free, eVisa, on arrival' };

function bookFiltersText() {
  return [BOOK_FILTERS.layover ? 'Flexible layover' : '', VISA_FILTER_TEXT[BOOK_FILTERS.visa]].filter(Boolean).join(' · ') || 'None';
}

makePopover(bookFiltersWrap, bookFiltersBtn, bookFiltersPop, null);

bookLayoverBox.addEventListener('change', () => {
  BOOK_FILTERS.layover = bookLayoverBox.checked;
  bookFiltersSummary.textContent = bookFiltersText();
});
bookFiltersPop.querySelectorAll('input[name="filter-visa"]').forEach((radio) => {
  radio.addEventListener('change', () => {
    if (!radio.checked) return;
    BOOK_FILTERS.visa = radio.value;
    bookFiltersSummary.textContent = bookFiltersText();
  });
});

/* ---------- the visa filter ---------- */

// The people on the bar, in the shape visa.js checks: a passport (nationality) and a place they live
function bookPassengers() {
  const countries = flightTravellers.list();
  const origins = flightTravellers.origins();
  return countries.map((country, i) => ({
    origin: origins[i] || null,
    nationalities: country ? [country] : [],
  }));
}

// Does a place pass the visa filter for everyone on the bar? Places are kept when nobody has a passport yet.
function visaFilterAllows(place, people = bookPassengers()) {
  if (BOOK_FILTERS.visa === 'any') return true;
  const code = codeOfCountry(place.country);
  if (!code) return true;
  const check = groupCheck(people, code);
  if (!check.group) return true;
  if (BOOK_FILTERS.visa === 'free') return check.group === 'free';
  // "Visa free, eVisa and on arrival": visa on arrival counts as easy, a visa to apply for in advance does not
  const worst = check.results.every((r) => !r.check || r.check.status === 'S' || r.check.status === 'F'
    || r.check.status === 'A' || r.check.status === 'E' || r.check.status === 'V');
  return worst;
}

// Changes with the filter or the people on the bar, so the ranked places are worked out again
function bookFilterKey() {
  if (BOOK_FILTERS.visa === 'any') return 'any';
  return `${BOOK_FILTERS.visa}:${bookPassengers().map((p) => `${p.origin ? p.origin.name : ''}/${p.nationalities.map((c) => c.code).join('+')}`).join(',')}`;
}

/* ---------- handing the search over ---------- */

function bookNote(text) {
  const box = document.getElementById('flight-result');
  box.hidden = false;
  box.replaceChildren(el('p', text));
  box.firstChild.className = 'dest-note';
  const art = document.getElementById('flight-art');
  if (art) art.hidden = true;
}

function fillRange(target, range) {
  target.from = range.from || '';
  target.to = range.to || '';
}

function openTool(name) {
  window.location.hash = `#plan/${name}`;
}

async function bookToDestinations(from, range) {
  const origin = PLACES.find((p) => p.name.toLowerCase() === from.toLowerCase());
  if (!origin) {
    bookNote('Add where you fly from (in Passengers), so the map knows where to start.');
    return;
  }
  openTool('destinations');
  document.getElementById('dest-origin').value = origin.name;
  fillRange(DEST.range, range);
  updateDestDates();
  // the price: same mode and limit as on this bar
  const modeButton = document.querySelector(`#dest-price-wrap .mode-opt[data-mode="${flightPrice.mode}"]`);
  if (modeButton && flightPrice.mode !== DEST.price.mode) modeButton.click();
  const max = document.getElementById('dest-max');
  max.value = flightPrice.max === null ? max.max : String(flightPrice.max);
  max.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('dest-count').value = '1';
  destForm.requestSubmit();
}

async function bookToMeet(people, range) {
  openTool('meet');
  ensureMeetMap();
  await Promise.all(people.filter((p) => p.origin).map((p) => ensureFares(p.origin)));
  meetState.travellers.length = 0;
  people.filter((p) => p.origin).forEach((p, i) => meetState.travellers.push({
    name: p.name || `Passenger ${i + 1}`,
    origin: p.origin,
    nationalities: p.nationalities,
  }));
  fillRange(meetState.range, range);
  refreshMeet();
}

function bookToLayover(from, to, range, count) {
  const origin = PLACES.find((p) => p.name.toLowerCase() === from.toLowerCase());
  const dest = PLACES.find((p) => p.name.toLowerCase() === to.toLowerCase());
  if (!origin || !dest) return false;
  openTool('layover');
  document.getElementById('lay-origin').value = origin.name;
  document.getElementById('lay-dest').value = dest.name;
  fillRange(LAY.range, range);
  updateLayDates();
  layForm.requestSubmit();
  return true;
}

// Called by the Book flights form before it searches flights. true: the search went somewhere else.
function routeBookSearch({ from, to, depart, back }) {
  flightTravellers.seedYou();
  const range = { from: depart || '', to: back || '' };
  const people = flightTravellers.names().map((name, i) => ({
    name: name || `Traveller ${i + 1}`,
    origin: flightTravellers.origins()[i] || null,
    nationalities: flightTravellers.list()[i] ? [flightTravellers.list()[i]] : [],
  }));
  const anywhere = !document.getElementById('to-input').value.trim();
  const origins = people.filter((p) => p.origin);

  if (anywhere) {
    if (origins.length > 1) { bookToMeet(origins, range); return true; }
    if (!from) {
      bookNote('Add where you fly from (in Passengers) to see where you can go.');
      return true;
    }
    bookToDestinations(from, range);
    return true;
  }
  if (BOOK_FILTERS.layover && bookToLayover(from, to, range)) return true;

  // Dynamic dates, or several people flying to one place, are searched here (live prices for each)
  const destination = cityNamed(to);
  // No date chosen is the same as "any day": the cheapest dates come back as a card
  if (destination && origins.length && (BOOK_DYN.on || !depart || origins.length > 1)) {
    const dynamic = BOOK_DYN.on || !depart;
    if (origins.length > 1) {
      if (dynamic) bookDynamicGroup(origins, destination);
      else bookGroupFixed(origins, destination, depart, back);
    } else if (dynamic) {
      bookDynamicSingle(origins[0].origin, destination, 1);
    } else {
      return false;
    }
    return true;
  }
  return false;
}

/* ---------- dates: set dates or dynamic dates ---------- */

const BOOK_DYN = { on: false, minNights: null, minNightsSet: false, out: dynNewLeg(), back: dynNewLeg() };
const DYN_SAMPLE = 6;          // date pairs checked with live prices each time
const DYN_GROUP_SAMPLE = 3;    // for a group: each pair costs one live search per person

const datesPop = document.getElementById('flight-dates-pop');
const datesCalendarBox = document.getElementById('flight-cal');

const modeBar = el('div');
modeBar.className = 'dates-mode';
modeBar.setAttribute('role', 'group');
modeBar.setAttribute('aria-label', 'How to choose dates');
[['set', 'Set dates'], ['dynamic', 'Dynamic dates']].forEach(([key, label]) => {
  const b = el('button', label);
  b.type = 'button';
  b.dataset.mode = key;
  b.setAttribute('aria-pressed', String((key === 'dynamic') === BOOK_DYN.on));
  b.addEventListener('click', () => setDynamic(key === 'dynamic'));
  modeBar.appendChild(b);
});
datesPop.insertBefore(modeBar, datesCalendarBox);

const dynPanel = el('div');
dynPanel.className = 'dyn-panel';
dynPanel.hidden = true;
datesPop.appendChild(dynPanel);

function dynWindow() {
  return FLIGHT.range.from && FLIGHT.range.to ? { from: FLIGHT.range.from, to: FLIGHT.range.to } : null;
}

// With no window, the next two months starting in two weeks
function dynEffectiveWindow() {
  if (dynWindow()) return dynWindow();
  const today = new Date().toISOString().slice(0, 10);
  return { from: dynAddDays(today, 14), to: dynAddDays(today, 75) };
}

function dynMinNights() {
  return BOOK_DYN.minNightsSet ? BOOK_DYN.minNights : dynDefaultNights(dynEffectiveWindow());
}

// With no window of the person's own, stays are no longer than a week over the least asked for
function dynMaxNights(minNights) {
  return dynWindow() ? Infinity : minNights + 7;
}

function setDynamic(on) {
  BOOK_DYN.on = on;
  modeBar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.mode === 'dynamic') === on)));
  dynPanel.hidden = !on;
  datesPop.classList.toggle('is-dynamic', on);
  updateFlightDates();
  if (on) drawDynPanel();
  fitDatesPop();
}

// The wider pop (calendar and panel side by side) is placed again with its new width, inside the window
function fitDatesPop() {
  if (datesPop.hidden) return;
  lift(datesPop, document.getElementById('flight-dates-wrap'), { align: 'left', width: BOOK_DYN.on ? 880 : 470 });
}

function drawDynPanel() {
  dynPanel.replaceChildren();

  const nights = el('div');
  nights.className = 'dyn-nights';
  nights.appendChild(el('span', 'Minimum number of nights'));
  const stepper = el('div');
  stepper.className = 'dyn-stepper';
  const minus = el('button', '−');
  const plus = el('button', '+');
  [minus, plus].forEach((b) => { b.type = 'button'; });
  const value = el('strong', String(dynMinNights()));
  const change = (delta) => {
    BOOK_DYN.minNights = Math.max(1, Math.min(60, dynMinNights() + delta));
    BOOK_DYN.minNightsSet = true;
    value.textContent = String(BOOK_DYN.minNights);
  };
  minus.addEventListener('click', () => change(-1));
  plus.addEventListener('click', () => change(1));
  minus.setAttribute('aria-label', 'Fewer nights');
  plus.setAttribute('aria-label', 'More nights');
  stepper.append(minus, value, plus);
  nights.appendChild(stepper);
  const doneTop = el('button', 'Done');
  doneTop.type = 'button';
  doneTop.className = 'pill solid dyn-done';
  doneTop.addEventListener('click', () => setFlightDatesOpen(false));
  nights.appendChild(doneTop);
  dynPanel.appendChild(nights);

  const legs = el('div');
  legs.className = 'dyn-legs';
  [['out', 'Leave on'], ['back', 'Come back on']].forEach(([key, title]) => {
    const leg = BOOK_DYN[key];
    const box = el('div');
    box.className = 'dyn-leg';
    box.appendChild(el('h4', title));
    const list = el('div');
    list.className = 'dyn-days';
    // one row per day of the week: a circle to press, the day, and the hours it can leave between once it is on
    DYN_DAYS.forEach((initial, day) => {
      const row = el('div');
      row.className = 'dyn-hours';
      const dot = el('button');
      dot.type = 'button';
      dot.className = 'dyn-dot';
      dot.setAttribute('aria-label', DYN_DAY_NAMES[day]);
      const name = el('span', DYN_DAY_NAMES[day].slice(0, 3));
      name.className = 'dyn-day';
      const times = el('span');
      times.className = 'dyn-times';
      const from = hourSelect(0, 23, leg.from[day], (v) => { leg.from[day] = v; clampHours(leg, day, from, to); });
      const to = hourSelect(1, 24, leg.to[day], (v) => { leg.to[day] = v; clampHours(leg, day, from, to); });
      times.append(from, el('i', '–'), to);
      const show = () => {
        dot.setAttribute('aria-pressed', String(!!leg.days[day]));
        times.hidden = !leg.days[day];
      };
      dot.addEventListener('click', () => {
        leg.days[day] = !leg.days[day];
        show();
      });
      show();
      row.append(dot, name, times);
      list.appendChild(row);
    });
    box.appendChild(list);
    legs.appendChild(box);
  });
  dynPanel.appendChild(legs);

  const note = el('p', 'Hours apply to the flight out only.');
  note.className = 'dyn-note';
  dynPanel.appendChild(note);
}

function hourSelect(low, high, current, onChange) {
  const select = el('select');
  select.className = 'dyn-hour';
  for (let h = low; h <= high; h += 1) {
    const option = new Option(`${String(h).padStart(2, '0')}:00`, String(h));
    if (h === current) option.selected = true;
    select.appendChild(option);
  }
  select.addEventListener('change', () => onChange(Number(select.value)));
  return select;
}

// the "from" hour stays before the "to" hour
function clampHours(leg, day, fromSelect, toSelect) {
  if (leg.from[day] >= leg.to[day]) {
    if (fromSelect.contains(document.activeElement)) { leg.to[day] = Math.min(24, leg.from[day] + 1); toSelect.value = String(leg.to[day]); }
    else { leg.from[day] = Math.max(0, leg.to[day] - 1); fromSelect.value = String(leg.from[day]); }
  }
}

// the dates line on the bar says "Any day" while dynamic
{
  const plain = updateFlightDates;
  updateFlightDates = function updateFlightDates() {
    plain();
    if (!BOOK_DYN.on) return;
    const summary = document.getElementById('flight-dates-summary');
    const window = dynWindow();
    summary.textContent = window ? dynWindowText(window, formatDate) : 'Any day';
    document.getElementById('trip-select').value = 'return';
  };
}

/* ---------- the results area ---------- */

function resultBoxFresh() {
  const box = document.getElementById('flight-result');
  box.hidden = false;
  box.classList.remove('fl-result');
  const art = document.getElementById('flight-art');
  if (art) art.hidden = true;
  box.replaceChildren();
  return box;
}

function dynProblemText(result) {
  if (result.code === 'not_configured') return 'Live prices are not switched on for this server, so I cannot compare dates.';
  if (result.code === 'rate') return 'That is a lot of live searches. Try again in a little while.';
  if (result.code === 'budget' || result.code === 'over_budget') return 'This month’s live searches are used up.';
  return result.message || 'The live search failed.';
}

function dateLine(depart, ret) {
  return `${shortDate(depart)} → ${shortDate(ret)}`;
}

function pairCard(title, hint, pair) {
  const card = el('div');
  card.className = 'dyn-card';
  card.appendChild(el('span', title));
  if (!pair) {
    card.appendChild(el('strong', '—'));
    return card;
  }
  card.appendChild(el('strong', money(pair.price)));
  card.appendChild(el('p', `${dateLine(pair.depart, pair.ret)} · ${pair.nights} nights`));
  card.appendChild(el('small', hint));
  return card;
}

/* ---------- dynamic dates, one passenger ---------- */

const dynRun = { token: 0 };

async function bookDynamicSingle(origin, destination, count) {
  const token = (dynRun.token += 1);
  const window = dynEffectiveWindow();
  const minNights = dynMinNights();
  const pairs = dynCandidates({ window, minNights, out: BOOK_DYN.out, back: BOOK_DYN.back, maxNights: dynMaxNights(minNights) });
  const box = resultBoxFresh();
  const head = el('h3', `${origin.name} → ${destination.name}`);
  box.appendChild(head);
  if (!pairs.length) {
    box.appendChild(el('p', 'No pair of dates fits. Widen the window, allow more days or lower the minimum nights.'));
    return;
  }
  const status = el('p');
  status.className = 'dyn-status';
  const cards = el('div');
  cards.className = 'dyn-cards';
  const table = el('div');
  table.className = 'dyn-table';
  const more = el('button', `Check ${DYN_SAMPLE} more dates`);
  more.type = 'button';
  more.className = 'pill';
  more.hidden = true;
  box.append(el('p', `${pairs.length} date pairs fit. Each date checked is one live search.`), status, cards, table, more);
  box.firstChild.nextSibling.className = 'dyn-note';

  const checked = [];
  const results = [];

  async function checkMore() {
    more.hidden = true;
    more.disabled = true;
    const batch = dynSample(pairs, DYN_SAMPLE, checked);
    if (!batch.length) { status.textContent = 'Every pair that fits has been checked.'; return; }
    for (let i = 0; i < batch.length; i += 1) {
      if (token !== dynRun.token) return;
      const pair = batch[i];
      status.textContent = `Checking dates ${i + 1} of ${batch.length}: ${dateLine(pair.depart, pair.ret)}`;
      const live = await loadLiveFlights(origin.name, destination.name, pair.depart, pair.ret, count);
      if (token !== dynRun.token) return;
      checked.push(pair);
      if (!live.ok) {
        status.textContent = dynProblemText(live);
        if (live.code === 'not_configured' || live.code === 'rate' || live.code === 'budget' || live.code === 'over_budget') return;
        results.push({ ...pair, price: null, note: 'Could not check' });
      } else {
        const fits = live.data.options.filter((o) => dynTimeOK(BOOK_DYN.out, pair.depart, o.depart));
        const cheapest = fits.length ? fits.reduce((a, b) => (b.price < a.price ? b : a)) : null;
        results.push({ ...pair, price: cheapest ? cheapest.price : null, option: cheapest,
          note: live.data.options.length ? (cheapest ? '' : 'No flight leaves in your hours') : 'No flights' });
      }
      drawResults();
    }
    status.textContent = `${checked.length} of ${pairs.length} date pairs checked.`;
    more.hidden = checked.length >= pairs.length;
    more.disabled = false;
  }

  function drawResults() {
    const { cheapest, best } = dynPick(results, minNights);
    cards.replaceChildren(
      pairCard('Cheapest', 'Lowest price found', cheapest),
      pairCard('Best', `Cheapest for ${minNights}–${minNights + 2} nights`, best)
    );
    table.replaceChildren();
    [...results].sort((a, b) => (a.price === null) - (b.price === null) || a.price - b.price).forEach((r) => {
      const row = el('div');
      row.className = 'dyn-row';
      row.append(el('span', dateLine(r.depart, r.ret)), el('small', `${r.nights} nights`));
      const flight = r.option ? `${r.option.carrier}${r.option.stops ? `, ${r.option.stops} ${r.option.stops === 1 ? 'stop' : 'stops'}` : ', direct'}` : r.note;
      row.appendChild(el('small', flight));
      row.appendChild(el('strong', r.price === null ? '—' : money(r.price)));
      if (r.price !== null) {
        const see = el('button', 'See flights');
        see.type = 'button';
        see.className = 'pill';
        see.addEventListener('click', () => seeDates(r.depart, r.ret));
        row.appendChild(see);
      }
      table.appendChild(row);
    });
  }

  more.addEventListener('click', checkMore);
  await checkMore();
}

// Back to set dates with one pair chosen: the usual flight list opens
function seeDates(depart, ret) {
  dynRun.token += 1;
  FLIGHT.range.from = depart;
  FLIGHT.range.to = ret;
  setDynamic(false);
  flightCal.show(parseIso(depart));
  document.getElementById('flight-form').requestSubmit();
}


/* ---------- several people, one destination ---------- */

function groupLists(results, depart) {
  return results.map((r) => (r.ok ? r.data.options.map((o) => ({ price: o.price, arrival: groupArrival(depart, o.arrive) })) : []));
}

function groupPickLine(people, lists, results, plan) {
  return people.map((p, i) => {
    const o = results[i].data.options[plan.picks[i]];
    return `${p.name}: ${money(o.price)} · lands ${clockText(o.arrive)}${dayMark(o.arrive)}`;
  });
}

function groupCard(title, hint, plan, people, results) {
  const card = el('div');
  card.className = 'dyn-card';
  card.appendChild(el('span', title));
  if (!plan) { card.appendChild(el('strong', '—')); card.appendChild(el('small', 'Nobody lands within 24 hours of each other')); return card; }
  card.appendChild(el('strong', money(plan.total)));
  card.appendChild(el('p', `Landing ${plan.spreadHours < 1 ? 'within an hour' : `${Math.round(plan.spreadHours)} h apart`}`));
  groupPickLine(people, null, results, plan).forEach((line) => card.appendChild(el('small', line)));
  card.appendChild(el('small', hint));
  return card;
}

async function bookGroupFixed(people, destination, depart, back) {
  const token = (dynRun.token += 1);
  const box = resultBoxFresh();
  box.appendChild(el('h3', `${people.map((p) => p.name).join(', ')} → ${destination.name}`));
  const status = el('p', 'Looking up live prices for everyone…');
  status.className = 'dyn-status';
  box.appendChild(status);
  const results = await Promise.all(people.map((p) => loadLiveFlights(p.origin.name, destination.name, depart, back, 1)));
  if (token !== dynRun.token) return;
  const bad = results.find((r) => !r.ok);
  if (bad) { status.textContent = dynProblemText(bad); return; }
  status.remove();
  const plan = groupPlan(groupLists(results, depart));
  const cards = el('div');
  cards.className = 'dyn-cards';
  cards.append(
    groupCard('Best', 'Balances price and landing close together', plan.best, people, results),
    groupCard('Cheapest', 'Lowest total, everyone within 24 hours', plan.cheapest, people, results)
  );
  box.appendChild(cards);
  box.appendChild(el('p', `Same dates for everyone: ${dateLine(depart, back || depart)}. Everyone lands within 24 hours of each other.`)).className = 'dyn-note';

  const tabs = el('div');
  tabs.className = 'dyn-tabs';
  const panel = el('div');
  panel.className = 'fl-list';
  const show = (i) => {
    tabs.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
    const search = { from: people[i].origin.name, to: destination.name, depart, back, count: 1, live: results[i].data, serverFare: null };
    const nights = back ? nightsBetween(depart, back) || 0 : 0;
    const rows = liveFlightRows(results[i].data, search, nights).map((row, index) => ({ row, index }))
      .sort((a, b) => a.row.ticket - b.row.ticket);
    panel.replaceChildren(...rows.map(({ row, index }) => {
      const tags = [];
      if (plan.best && plan.best.picks[i] === index) tags.push('Best');
      if (plan.cheapest && plan.cheapest.picks[i] === index) tags.push('Cheapest');
      return flightCard(priceFlightRow(row, people[i].origin.name, destination.name), search, tags);
    }));
    if (!rows.length) panel.replaceChildren(el('p', `No flights from ${people[i].origin.name} for these dates.`));
  };
  people.forEach((p, i) => {
    const b = el('button', `${p.name} · ${p.origin.name}`);
    b.type = 'button';
    b.addEventListener('click', () => show(i));
    tabs.appendChild(b);
  });
  box.append(tabs, panel);
  show(0);
}

async function bookDynamicGroup(people, destination) {
  const token = (dynRun.token += 1);
  const window = dynEffectiveWindow();
  const minNights = dynMinNights();
  const pairs = dynCandidates({ window, minNights, out: BOOK_DYN.out, back: BOOK_DYN.back, maxNights: dynMaxNights(dynMinNights()) });
  const box = resultBoxFresh();
  box.appendChild(el('h3', `${people.map((p) => p.name).join(', ')} → ${destination.name}`));
  if (!pairs.length) { box.appendChild(el('p', 'No pair of dates fits. Widen the window, allow more days or lower the minimum nights.')); return; }
  box.appendChild(el('p', `${pairs.length} date pairs fit. Each pair checked is ${people.length} live searches, one per person. Everyone flies on the same dates and lands within 24 hours.`)).className = 'dyn-note';
  const status = el('p');
  status.className = 'dyn-status';
  const cards = el('div');
  cards.className = 'dyn-cards';
  const table = el('div');
  table.className = 'dyn-table';
  const more = el('button', `Check ${DYN_GROUP_SAMPLE} more dates`);
  more.type = 'button';
  more.className = 'pill';
  more.hidden = true;
  box.append(status, cards, table, more);
  const checked = [];
  const results = [];

  async function checkMore() {
    more.hidden = true;
    more.disabled = true;
    const batch = dynSample(pairs, DYN_GROUP_SAMPLE, checked);
    if (!batch.length) { status.textContent = 'Every pair that fits has been checked.'; return; }
    for (let i = 0; i < batch.length; i += 1) {
      const pair = batch[i];
      status.textContent = `Checking dates ${i + 1} of ${batch.length}: ${dateLine(pair.depart, pair.ret)}`;
      const live = await Promise.all(people.map((p) => loadLiveFlights(p.origin.name, destination.name, pair.depart, pair.ret, 1)));
      if (token !== dynRun.token) return;
      checked.push(pair);
      const bad = live.find((r) => !r.ok);
      if (bad) {
        if (['not_configured', 'rate', 'budget', 'over_budget'].includes(bad.code)) { status.textContent = dynProblemText(bad); return; }
        results.push({ ...pair, price: null, note: 'Could not check' });
      } else {
        const filtered = live.map((r) => ({ ok: true, data: { options: r.data.options.filter((o) => dynTimeOK(BOOK_DYN.out, pair.depart, o.depart)) } }));
        const plan = groupPlan(groupLists(filtered, pair.depart));
        results.push({ ...pair, price: plan.cheapest ? plan.cheapest.total : null, plan, filtered,
          note: plan.cheapest ? '' : 'Nobody lands together' });
      }
      draw();
    }
    status.textContent = `${checked.length} of ${pairs.length} date pairs checked.`;
    more.hidden = checked.length >= pairs.length;
    more.disabled = false;
  }

  function draw() {
    const { cheapest, best } = dynPick(results, minNights);
    const cardFor = (title, hint, pair) => {
      if (!pair) return pairCard(title, hint, null);
      const c = pairCard(title, hint, pair);
      pair.plan.cheapest.picks.forEach((index, i) => {
        const o = pair.filtered[i].data.options[index];
        c.insertBefore(el('small', `${people[i].name}: ${money(o.price)}`), c.lastChild);
      });
      return c;
    };
    cards.replaceChildren(cardFor('Cheapest', 'Lowest total for the group', cheapest), cardFor('Best', `Cheapest for ${minNights}–${minNights + 2} nights`, best));
    table.replaceChildren();
    [...results].sort((a, b) => (a.price === null) - (b.price === null) || a.price - b.price).forEach((r) => {
      const row = el('div');
      row.className = 'dyn-row';
      row.append(el('span', dateLine(r.depart, r.ret)), el('small', `${r.nights} nights`), el('small', r.note || `${people.length} people`), el('strong', r.price === null ? '—' : money(r.price)));
      if (r.price !== null) {
        const see = el('button', 'See flights');
        see.type = 'button';
        see.className = 'pill';
        see.addEventListener('click', () => seeDates(r.depart, r.ret));
        row.appendChild(see);
      }
      table.appendChild(row);
    });
  }
  more.addEventListener('click', checkMore);
  await checkMore();
}


/* ---------- one search bar on every screen ----------
   The bar of Book flights moves up into Find destinations, Meet half way and Find me a layover, so the search looks and
   folds the same wherever it leads. The old bars of those tools stay in the page, hidden, and keep receiving the search. */

const bookBarForm = document.getElementById('flight-form');
const bookBarHome = { parent: bookBarForm.parentNode, next: bookBarForm.nextSibling };
const BOOK_DOCKS = ['destinations', 'layover', 'meet'];

function dockBookBar() {
  const match = /^#plan\/([\w-]+)/.exec(window.location.hash);
  const name = match ? match[1] : '';
  const wasIn = bookBarForm.parentNode;
  const host = BOOK_DOCKS.includes(name) ? document.querySelector(`.tool[data-tool-panel="${name}"] .map-controls`) : null;
  if (host) {
    if (bookBarForm.parentNode !== host) host.prepend(bookBarForm);
  } else if (bookBarForm.parentNode !== bookBarHome.parent) {
    bookBarHome.parent.insertBefore(bookBarForm, bookBarHome.next && bookBarHome.next.parentNode === bookBarHome.parent ? bookBarHome.next : null);
  }
  if (bookBarForm.parentNode !== wasIn) bookBarForm.classList.remove('is-compact');
  document.body.classList.toggle('book-docked', !!host);
  if (typeof placeDestSummary === 'function') requestAnimationFrame(placeDestSummary);
}
window.addEventListener('hashchange', dockBookBar);
dockBookBar();

// Searching from the map (Explore the map): the bar is filled in with what the map was showing
function bookBarFill({ travellers, to, range }) {
  if (travellers && travellers.length) {
    flightTravellers.set({
      names: travellers.map((t) => t.name),
      countries: travellers.map((t) => (t.nationalities && t.nationalities[0]) || null),
      origins: travellers.map((t) => t.origin),
    });
  }
  const toInput = document.getElementById('to-input');
  if (toInput) toInput.value = to || '';
  if (range) {
    FLIGHT.range.from = range.from || '';
    FLIGHT.range.to = range.to || '';
    updateFlightDates();
  }
}
