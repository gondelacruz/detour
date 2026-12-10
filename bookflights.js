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

// A short message that floats at the top of the screen: it shows on whichever screen the search ended up on
let bookToastTimer = null;
function bookToast(text, actions = []) {
  let box = document.getElementById('book-toast');
  if (!box) {
    box = el('div');
    box.id = 'book-toast';
    box.setAttribute('role', 'status');
    document.body.appendChild(box);
  }
  box.replaceChildren(el('span', text));
  actions.forEach(({ label, run }) => {
    const button = el('button', label);
    button.type = 'button';
    button.addEventListener('click', () => { box.hidden = true; run(); });
    box.appendChild(button);
  });
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'book-toast-close';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', () => { box.hidden = true; });
  box.appendChild(close);
  box.hidden = false;
  clearTimeout(bookToastTimer);
  bookToastTimer = setTimeout(() => { box.hidden = true; }, 12000);
}

// The flight list and the date cards are drawn on Book flights: if the bar was docked in a map tool, go back there first
function showFlightsScreen() {
  if (!/^#plan\/flights\b/.test(window.location.hash)) window.location.hash = '#plan/flights';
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
// A small floating "Searching" with a spinner for as long as a search of the bar is working (it shows on whichever screen the search is on)
let bookBusyCount = 0;
function bookBusy(job) {
  if (!job || typeof job.then !== 'function') return job;
  let box = document.getElementById('book-busy');
  if (!box) {
    box = el('div');
    box.id = 'book-busy';
    box.setAttribute('role', 'status');
    box.append(el('i'), el('span', 'Searching…'));
    document.body.appendChild(box);
  }
  bookBusyCount += 1;
  box.hidden = false;
  const done = () => { bookBusyCount -= 1; if (bookBusyCount <= 0) { bookBusyCount = 0; box.hidden = true; } };
  job.then(done, done);
  return job;
}

// Leaving Book flights stops its search: the "Searching" sign goes, and what was still being fetched never arrives
document.addEventListener('detour:screen-left', (event) => {
  if (event.detail.left !== 'book' && !/^plan\/(flights|destinations|layover|meet)$/.test(event.detail.left)) return;
  bookBusyCount = 0;
  const box = document.getElementById('book-busy');
  if (box) box.hidden = true;
});

function routeBookSearch({ from, to, depart, back }) {
  document.body.classList.add('book-searched');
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
    if (BOOK_FILTERS.layover) bookToast('Flexible layover looks at a route, so it needs a destination. Choose one in the bar and search again.');
    if (origins.length > 1) { bookBusy(bookToMeet(origins, range)); return true; }
    if (!from) {
      bookNote('Add where you fly from (in Passengers) to see where you can go.');
      return true;
    }
    bookBusy(bookToDestinations(from, range));
    return true;
  }
  if (BOOK_FILTERS.layover && origins.length > 1) {
    // Flexible layover is one person's route: the group search runs, and each person can look for a layover from the message
    bookToast('Flexible layover works one person at a time. Showing the group flights; pick a person to look for a layover:', origins.slice(0, 4).map((p) => ({
      label: `${p.name} from ${p.origin.name}`,
      run: () => bookToLayover(p.origin.name, to, range),
    })));
  } else if (BOOK_FILTERS.layover) {
    if (bookToLayover(from, to, range)) return true;
    bookToast('I could not find a layover route for that pair. Showing the flights instead.');
  }
  showFlightsScreen();

  // Dynamic dates, or several people flying to one place, are searched here (live prices for each)
  const destination = cityNamed(to);
  // No date chosen is the same as "any day": the cheapest dates come back as a card
  if (destination && origins.length && (BOOK_DYN.on || !depart || origins.length > 1)) {
    const dynamic = BOOK_DYN.on || !depart;
    if (origins.length > 1) {
      if (dynamic) bookBusy(bookDynamicGroup(origins, destination));
      else bookBusy(bookGroupFixed(origins, destination, depart, back));
    } else if (dynamic) {
      bookBusy(bookDynamicSingle(origins[0].origin, destination, 1));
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

const bookPicker = dynPicker({
  pop: datesPop,
  calBox: datesCalendarBox,
  range: FLIGHT.range,
  state: BOOK_DYN,
  wrap: document.getElementById('flight-dates-wrap'),
  onChange: () => updateFlightDates(),
  close: () => setFlightDatesOpen(false),
});
const dynWindow = bookPicker.window;
const dynEffectiveWindow = bookPicker.effectiveWindow;
const dynMinNights = bookPicker.minNights;
const dynMaxNights = bookPicker.maxNights;
const setDynamic = bookPicker.setDynamic;
const fitDatesPop = bookPicker.fit;
document.getElementById('flight-dates-btn').addEventListener('click', () => setTimeout(fitDatesPop, 0));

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
      const live = await loadLiveFlights(origin.name, destination.name, pair.depart, pair.ret, count, dynBackHours(BOOK_DYN.back, pair.ret));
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


/* ---------- the group's flights: a pop-up with everyone's flight side by side, and a pick one passenger at a time ---------- */

function bookModal(title, subtitle, nodes) {
  const overlay = el('div');
  overlay.className = 'itin-overlay book-modal-overlay';
  const box = el('section');
  box.className = 'book-modal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  const head = el('div');
  head.className = 'book-modal-head';
  const titles = el('div');
  titles.append(el('h3', title), ...(subtitle ? [el('p', subtitle)] : []));
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'itin-close';
  close.setAttribute('aria-label', 'Close');
  head.append(titles, close);
  const body = el('div');
  body.className = 'book-modal-body';
  body.append(...nodes);
  box.append(head, body);
  overlay.appendChild(box);
  const shut = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (event) => { if (event.key === 'Escape') shut(); };
  close.addEventListener('click', shut);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) shut(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  return shut;
}

// Everyone's flight of one plan (the cheapest or the best), one under the other, with the total and how far apart they land
function groupPlanModal(title, plan, people, datas, depart, back, destination) {
  const nights = back ? nightsBetween(depart, back) || 0 : 0;
  const nodes = [];
  const sum = el('p', `Total ${money(plan.total)} · landing ${plan.spreadHours < 1 ? 'within an hour' : `${Math.round(plan.spreadHours)} h apart`}`);
  sum.className = 'book-modal-sum';
  nodes.push(sum);
  people.forEach((p, i) => {
    const search = { from: p.origin.name, to: destination.name, depart, back, count: 1, live: datas[i], serverFare: null };
    const rows = liveFlightRows(datas[i], search, nights);
    const row = rows[plan.picks[i]];
    const block = el('div');
    block.className = 'book-modal-person';
    block.appendChild(el('h4', `${p.name} · from ${p.origin.name}`));
    if (row) block.appendChild(flightCard(priceFlightRow(row, p.origin.name, destination.name), search, []));
    nodes.push(block);
  });
  bookModal(title, `${people.map((p) => p.name).join(', ')} → ${destination.name} · ${dateLine(depart, back || depart)}`, nodes);
}

function makeClickable(card, label, run) {
  card.classList.add('is-clickable');
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', label);
  card.addEventListener('click', run);
  card.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); run(); } });
  const hint = el('small', 'See everyone’s flights ›');
  hint.className = 'dyn-card-open';
  card.appendChild(hint);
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
  const datas = results.map((r) => r.data);
  const openable = (title, hint, p) => {
    const c = groupCard(title, hint, p, people, results);
    return p ? makeClickable(c, `${title}: see everyone’s flights`, () => groupPlanModal(title, p, people, datas, depart, back, destination)) : c;
  };
  cards.append(
    openable('Best', 'Balances price and landing close together', plan.best),
    openable('Cheapest', 'Lowest total, everyone within 24 hours', plan.cheapest)
  );
  box.appendChild(cards);
  box.appendChild(el('p', `Same dates for everyone: ${dateLine(depart, back || depart)}. Everyone lands within 24 hours of each other.`)).className = 'dyn-note';

  // One passenger at a time: a flight picked is shown above the tabs, and the next passenger's list starts with the flights that land near it
  const chosen = people.map(() => null);
  const chosenBox = el('div');
  chosenBox.className = 'group-chosen';
  const tabs = el('div');
  tabs.className = 'dyn-tabs';
  const panel = el('div');
  panel.className = 'fl-list';
  const arrivalOf = (i, index) => groupArrival(depart, results[i].data.options[index].arrive);
  const anchorArrival = () => {
    const picked = chosen.map((c, i) => (c === null ? null : arrivalOf(i, c))).filter((v) => v !== null);
    return picked.length ? picked[0] : null;
  };
  const drawChosen = () => {
    chosenBox.replaceChildren();
    const picked = chosen.map((c, i) => ({ c, i })).filter((x) => x.c !== null);
    if (!picked.length) { chosenBox.hidden = true; return; }
    chosenBox.hidden = false;
    picked.forEach(({ c, i }) => {
      const o = results[i].data.options[c];
      const chip = el('div');
      chip.className = 'group-chip';
      chip.append(el('strong', people[i].name), el('span', `${o.carrier} · ${money(o.price)} · lands ${clockText(o.arrive)}${dayMark(o.arrive)}`));
      const undo = el('button', '×');
      undo.type = 'button';
      undo.setAttribute('aria-label', `Change ${people[i].name}’s flight`);
      undo.addEventListener('click', () => { chosen[i] = null; drawChosen(); show(i); });
      chip.appendChild(undo);
      chosenBox.appendChild(chip);
    });
    if (picked.length === people.length) {
      const total = picked.reduce((s, { c, i }) => s + results[i].data.options[c].price, 0);
      const times = picked.map(({ c, i }) => arrivalOf(i, c));
      const spread = (Math.max(...times) - Math.min(...times)) / 60;
      chosenBox.appendChild(el('p', `Everyone has a flight: ${money(total)} in all, landing ${spread < 1 ? 'within an hour' : `${Math.round(spread)} h apart`}. Open each one to book it.`)).className = 'group-done';
    }
  };
  let active = 0;
  const show = (i) => {
    active = i;
    tabs.querySelectorAll('button').forEach((b, k) => { b.setAttribute('aria-pressed', String(k === i)); b.classList.toggle('is-done', chosen[k] !== null); });
    const search = { from: people[i].origin.name, to: destination.name, depart, back, count: 1, live: results[i].data, serverFare: null };
    const nights = back ? nightsBetween(depart, back) || 0 : 0;
    const anchor = anchorArrival();
    const near = (index) => anchor !== null && chosen[i] === null && Math.abs(arrivalOf(i, index) - anchor) <= GROUP_WINDOW_HOURS * 60;
    const rows = liveFlightRows(results[i].data, search, nights).map((row, index) => ({ row, index }))
      .sort((a, b) => (anchor === null ? 0 : near(b.index) - near(a.index)) || a.row.ticket - b.row.ticket);
    panel.replaceChildren(...rows.map(({ row, index }) => {
      const tags = [];
      if (plan.best && plan.best.picks[i] === index) tags.push('Best');
      if (plan.cheapest && plan.cheapest.picks[i] === index) tags.push('Cheapest');
      if (near(index)) tags.push('Fits');
      const wrap = el('div');
      wrap.className = 'fl-pick';
      const card = flightCard(priceFlightRow(row, people[i].origin.name, destination.name), search, tags);
      wrap.appendChild(card);
      // The choice is a round black arrow inside the card, on the same line as the airline, times and price
      const isChosen = chosen[i] === index;
      const pick = el('button');
      pick.type = 'button';
      pick.className = `fl-choose${isChosen ? ' is-chosen' : ''}`;
      pick.title = isChosen ? `Chosen for ${people[i].name}` : `Choose this flight for ${people[i].name}`;
      pick.setAttribute('aria-label', pick.title);
      pick.setAttribute('aria-pressed', String(isChosen));
      pick.innerHTML = isChosen
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
      card.classList.add('has-choose');
      card.appendChild(pick);
      pick.addEventListener('click', (event) => {
        event.stopPropagation();
        chosen[i] = index;
        drawChosen();
        const next = people.findIndex((_, k) => chosen[k] === null);
        show(next === -1 ? i : next);
        chosenBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      return wrap;
    }));
    if (!rows.length) panel.replaceChildren(el('p', `No flights from ${people[i].origin.name} for these dates.`));
  };
  people.forEach((p, i) => {
    const b = el('button', `${p.name} · ${p.origin.name}`);
    b.type = 'button';
    b.addEventListener('click', () => show(i));
    tabs.appendChild(b);
  });
  chosenBox.hidden = true;
  box.append(chosenBox, tabs, panel);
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
      const live = await Promise.all(people.map((p) => loadLiveFlights(p.origin.name, destination.name, pair.depart, pair.ret, 1, dynBackHours(BOOK_DYN.back, pair.ret))));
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
      return makeClickable(c, `${title}: see everyone’s flights`, () => groupPlanModal(title, pair.plan.cheapest, people, pair.filtered.map((f) => f.data), pair.depart, pair.ret, destination));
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
  if (!host) { document.body.classList.remove('book-searched'); bookBarForm.classList.remove('is-compact'); }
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

/* Opens Book flights filled in and searches at once: used by every "Book" button outside the AI chat (the map, Plan my trip,
   Review my plans). travellers: [{ name, origin: place or name, passports or nationalities }]; stops: [{ name }] or names;
   range: { from, to } (empty for any day: the cheapest dates come back). */
function bookPlaceOf(value) {
  if (!value) return null;
  if (typeof value === 'object' && Number.isFinite(value.lat)) return value;
  const name = typeof value === 'string' ? value : value.name;
  return (typeof cityNamed === 'function' && cityNamed(name)) || findPlaceIn(name || '') || (name ? { name } : null);
}

function bookCountryOf(value) {
  if (!value) return null;
  const name = typeof value === 'string' ? value : value.name;
  return (typeof COUNTRIES !== 'undefined' && Array.isArray(COUNTRIES) && COUNTRIES.find((c) => c.name === name)) || (name ? { name } : null);
}

function openBookFlights({ travellers = [], stops = [], to = '', range = null, search = true } = {}) {
  const people = travellers.map((t, i) => ({
    name: t.name || `Traveller ${i + 1}`,
    origin: bookPlaceOf(t.origin),
    nationalities: (t.nationalities || t.passports || []).map(bookCountryOf).filter(Boolean),
  })).filter((t) => t.origin || t.name);
  const names = (stops || []).map((s) => (typeof s === 'string' ? s : s && s.name)).filter(Boolean);
  const dest = to || names[0] || '';
  if (typeof closeItinerary === 'function') closeItinerary();
  if (typeof closeTripDrawer === 'function') closeTripDrawer();
  bookBarFill({ travellers: people.length ? people : null, to: dest, range: range || { from: '', to: '' } });
  if (typeof setBookStops === 'function') setBookStops(names);       // a trip of several places searches each leg
  go('plan/flights');
  if (search && dest) setTimeout(() => { if (bookBarForm.requestSubmit) bookBarForm.requestSubmit(); else bookBarForm.dispatchEvent(new Event('submit', { cancelable: true })); }, 150);
}
