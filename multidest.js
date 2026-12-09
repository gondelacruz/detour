/* Book flights with several destinations.
   Once a destination is in the bar, a plus sits at the right of the field. It opens a pop-up under the field that lists the places of
   the trip in order, each with "Add dates" for how many days to spend there, and a dashed box to add one more. The cheapest order is
   suggested (from cached fares); the places can be moved up and down. Searching then looks up every flight the trip needs, the way a
   group search does: each traveller's flight to the first place, the flights from place to place (everyone together) and each
   traveller's flight home. One card shows the whole trip's price, and a tab for each flight lists the live options. */

const BOOK_STOPS = { list: [] };     // [{ name, days }] in order; the first is the bar's destination. days null until set.
const MULTI_MAX = 4;

const toWrap = document.getElementById('to-wrap');
const toInput = document.getElementById('to-input');

const multiAdd = el('button');
multiAdd.type = 'button';
multiAdd.className = 'to-add';
multiAdd.setAttribute('aria-label', 'Add another destination');
multiAdd.title = 'Add another destination';
multiAdd.setAttribute('aria-haspopup', 'dialog');
multiAdd.setAttribute('aria-expanded', 'false');
multiAdd.hidden = true;

// The X clears the destination (the search is then for anywhere); it sits beside the plus
const toClear = el('button');
toClear.type = 'button';
toClear.className = 'to-clear';
toClear.setAttribute('aria-label', 'Clear the destination: fly anywhere');
toClear.title = 'Clear: fly anywhere';
toClear.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
toClear.hidden = true;
const toTools = el('div');
toTools.className = 'to-tools';
toTools.append(toClear, multiAdd);
toWrap.appendChild(toTools);

// With several places the field reads "Barcelona, Madrid" (or "Barcelona +2" when they do not fit); a tap opens the list
const toSummary = el('button');
toSummary.type = 'button';
toSummary.className = 'to-multi';
toSummary.hidden = true;
toWrap.appendChild(toSummary);

function clearBookDestination() {
  BOOK_STOPS.list = [];
  toInput.value = '';
  if (!multiPop.hidden) setMultiOpen(false);
  paintMultiAdd();
  toInput.dispatchEvent(new Event('input', { bubbles: true }));
}
toClear.addEventListener('click', (event) => { event.stopPropagation(); clearBookDestination(); });
toSummary.addEventListener('click', (event) => { event.stopPropagation(); syncFirstStop(); setMultiOpen(multiPop.hidden); });

function fitMultiSummary() {
  if (toSummary.hidden) return;
  // it lies exactly over the field's text box
  Object.assign(toSummary.style, { left: `${toInput.offsetLeft}px`, top: `${toInput.offsetTop}px`, width: `${toInput.offsetWidth}px`, height: `${toInput.offsetHeight}px`, lineHeight: `${toInput.offsetHeight}px`, paddingLeft: getComputedStyle(toInput).paddingLeft });
  const names = multiNames();
  for (let k = names.length; k >= 1; k -= 1) {
    toSummary.textContent = names.slice(0, k).join(', ') + (k < names.length ? ` +${names.length - k}` : '');
    if (k === 1 || toSummary.scrollWidth <= toSummary.clientWidth + 1) break;
  }
}
window.addEventListener('resize', fitMultiSummary);

const multiPop = el('div');
multiPop.className = 'pop align-left multi-pop';
multiPop.id = 'to-multi-pop';
multiPop.setAttribute('role', 'dialog');
multiPop.setAttribute('aria-label', 'Destinations');
multiPop.hidden = true;
toWrap.appendChild(multiPop);

function multiNames() {
  return BOOK_STOPS.list.map((s) => s.name);
}

function multiOn() {
  return BOOK_STOPS.list.length > 1;
}

// The bar's destination is always the first place of the trip
function syncFirstStop() {
  const value = toInput.value.trim();
  if (!value) {
    BOOK_STOPS.list = [];
  } else if (!BOOK_STOPS.list.length) {
    BOOK_STOPS.list = [{ name: value, days: null }];
  } else if (BOOK_STOPS.list[0].name !== value) {
    BOOK_STOPS.list[0] = { name: value, days: BOOK_STOPS.list[0].days };
  }
  paintMultiAdd();
}

function paintMultiAdd() {
  const has = !!toInput.value.trim();
  multiAdd.hidden = !has;
  const extra = BOOK_STOPS.list.length - 1;
  multiAdd.classList.toggle('has-more', extra > 0);
  const html = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>${extra > 0 ? `<b>${extra}</b>` : ''}`;
  if (multiAdd.dataset.drawn !== html) { multiAdd.innerHTML = html; multiAdd.dataset.drawn = html; }   // redrawn mid-click, the click would be lost
  multiAdd.title = extra > 0 ? `${extra} more ${extra === 1 ? 'destination' : 'destinations'}: open to change them` : 'Add another destination';
  toWrap.classList.toggle('is-multi', extra > 0);
  toClear.hidden = !has;
  toSummary.hidden = extra <= 0;
  if (extra > 0) requestAnimationFrame(fitMultiSummary);
}

// Used by openBookFlights: a trip of several places fills every one of them
function setBookStops(names) {
  const list = (names || []).filter(Boolean).slice(0, MULTI_MAX);
  BOOK_STOPS.list = list.map((name) => ({ name, days: null }));
  if (list.length) toInput.value = list[0];
  paintMultiAdd();
}

function setMultiOpen(open) {
  multiPop.hidden = !open;
  multiAdd.setAttribute('aria-expanded', String(open));
  if (open) {
    drawMulti();
    lift(multiPop, toWrap, { align: 'left' });
  }
}

multiAdd.addEventListener('click', (event) => {
  event.stopPropagation();
  syncFirstStop();
  setMultiOpen(multiPop.hidden);
});
document.addEventListener('click', (event) => {
  if (multiPop.hidden) return;
  const path = event.composedPath();
  if (!path.includes(multiPop) && !path.includes(multiAdd) && !path.includes(toSummary) && !path.some((n) => n.classList && n.classList.contains('multi-menu'))) setMultiOpen(false);
});
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !multiPop.hidden) setMultiOpen(false); });
['input', 'change'].forEach((type) => toInput.addEventListener(type, syncFirstStop));
toInput.addEventListener('blur', () => setTimeout(syncFirstStop, 200));   // a place picked from the list fills the field after the click

/* ---------- the cheapest order, from cached fares (an estimate, to suggest an order) ---------- */

function multiFare(origin, city) {
  if (!origin || !city) return 0;
  const fares = typeof faresFrom === 'function' ? faresFrom(origin) : null;
  const fare = fares && fares.get ? fares.get(city.name) : null;
  if (fare && Number.isFinite(fare.flight)) return fare.flight;
  return typeof legFare === 'function' && Number.isFinite(origin.lat) ? legFare(origin, city) : 0;
}

function multiOrderCost(order, origins) {
  const cities = order.map((n) => cityNamed(n));
  if (cities.some((c) => !c || !Number.isFinite(c.lat))) return null;
  const people = Math.max(1, origins.length);
  let cost = 0;
  origins.forEach((o) => { cost += multiFare(o, cities[0]) + multiFare(o, cities[cities.length - 1]); });
  for (let i = 1; i < cities.length; i += 1) cost += people * legFare(cities[i - 1], cities[i]);
  return cost;
}

function multiPermutations(items) {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => multiPermutations(items.slice(0, i).concat(items.slice(i + 1))).map((rest) => [item, ...rest]));
}

function multiCheapest() {
  const names = multiNames();
  if (names.length < 2 || typeof legFare !== 'function') return null;
  const origins = (flightTravellers.origins() || []).filter(Boolean);
  if (!origins.length) return null;
  const now = multiOrderCost(names, origins);
  if (now === null) return null;
  let best = { order: names, cost: now };
  multiPermutations(names).forEach((order) => {
    const cost = multiOrderCost(order, origins);
    if (cost !== null && cost < best.cost - 1) best = { order, cost };
  });
  return best.order.join('|') === names.join('|') ? null : { order: best.order, saves: Math.round(now - best.cost) };
}

function multiReorder(order) {
  const byName = new Map(BOOK_STOPS.list.map((s) => [s.name, s]));
  BOOK_STOPS.list = order.map((n) => byName.get(n));
  toInput.value = BOOK_STOPS.list[0].name;
  paintMultiAdd();
  drawMulti();
}

/* ---------- the pop-up ---------- */

function multiDaysControl(stop) {
  const wrap = el('div');
  wrap.className = 'multi-days';
  if (stop.days === null) {
    const add = el('button', 'Add dates');
    add.type = 'button';
    add.className = 'multi-add-dates';
    add.addEventListener('click', () => { stop.days = 3; drawMulti(); });
    wrap.appendChild(add);
    return wrap;
  }
  const minus = el('button', '−');
  const plus = el('button', '+');
  [minus, plus].forEach((b) => { b.type = 'button'; });
  minus.setAttribute('aria-label', 'Fewer days');
  plus.setAttribute('aria-label', 'More days');
  const value = el('span', `${stop.days} ${stop.days === 1 ? 'day' : 'days'}`);
  minus.addEventListener('click', () => { if (stop.days <= 1) stop.days = null; else stop.days -= 1; drawMulti(); });
  plus.addEventListener('click', () => { stop.days = Math.min(30, stop.days + 1); drawMulti(); });
  wrap.append(minus, value, plus);
  return wrap;
}

function drawMulti() {
  multiPop.replaceChildren();
  const head = el('div');
  head.className = 'pop-head';
  head.appendChild(el('span', 'Destinations'));
  head.firstChild.className = 'pop-title';
  multiPop.appendChild(head);

  const list = el('ol');
  list.className = 'multi-list';
  BOOK_STOPS.list.forEach((stop, i) => {
    const row = el('li');
    row.className = 'multi-row';
    const num = el('span', String(i + 1));
    num.className = 'multi-num';
    const name = el('strong', stop.name);
    const tools = el('div');
    tools.className = 'multi-tools';
    if (BOOK_STOPS.list.length > 1) {
      const up = el('button');
      up.type = 'button';
      up.className = 'multi-move';
      up.disabled = i === 0;
      up.setAttribute('aria-label', `Move ${stop.name} earlier`);
      up.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>';
      up.addEventListener('click', () => { const order = multiNames(); [order[i - 1], order[i]] = [order[i], order[i - 1]]; multiReorder(order); });
      const down = el('button');
      down.type = 'button';
      down.className = 'multi-move';
      down.disabled = i === BOOK_STOPS.list.length - 1;
      down.setAttribute('aria-label', `Move ${stop.name} later`);
      down.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
      down.addEventListener('click', () => { const order = multiNames(); [order[i + 1], order[i]] = [order[i], order[i + 1]]; multiReorder(order); });
      const remove = el('button', '×');
      remove.type = 'button';
      remove.className = 'multi-remove';
      remove.setAttribute('aria-label', `Remove ${stop.name}`);
      remove.addEventListener('click', () => {
        BOOK_STOPS.list.splice(i, 1);
        toInput.value = BOOK_STOPS.list[0].name;
        paintMultiAdd();
        drawMulti();
      });
      tools.append(up, down, remove);
    } else {
      const remove = el('button', '×');
      remove.type = 'button';
      remove.className = 'multi-remove';
      remove.setAttribute('aria-label', `Remove ${stop.name}: fly anywhere`);
      remove.addEventListener('click', clearBookDestination);
      tools.append(remove);
    }
    row.append(num, name, multiDaysControl(stop), tools);
    list.appendChild(row);
  });
  multiPop.appendChild(list);

  if (BOOK_STOPS.list.length < MULTI_MAX) {
    const box = el('div');
    box.className = 'multi-new';
    const plusIcon = el('span', '+');
    plusIcon.className = 'multi-new-plus';
    const input = el('input');
    input.type = 'text';
    input.placeholder = 'Add destination';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Add a destination');
    const menu = el('div');
    menu.className = 'pop pop-menu align-left multi-menu';
    menu.hidden = true;
    box.append(plusIcon, input, menu);
    setupPlaceCombo(box, input, menu, PLACES, (place) => {
      if (!place || multiNames().includes(place.name)) { input.value = ''; return; }
      BOOK_STOPS.list.push({ name: place.name, days: null });
      paintMultiAdd();
      drawMulti();
      const next = multiPop.querySelector('.multi-new input');
      if (next && !matchMedia('(max-width: 760px)').matches) next.focus();
    });
    box.addEventListener('click', () => input.focus());
    multiPop.appendChild(box);
  }

  const better = multiCheapest();
  if (better) {
    const tip = el('div');
    tip.className = 'multi-tip';
    tip.appendChild(el('p', `Cheaper in this order: ${better.order.join(' → ')}${better.saves > 0 ? `, about ${money(better.saves)} less for everyone` : ''}.`));
    const use = el('button', 'Use this order');
    use.type = 'button';
    use.className = 'pill';
    use.addEventListener('click', () => multiReorder(better.order));
    tip.appendChild(use);
    multiPop.appendChild(tip);
  } else if (BOOK_STOPS.list.length > 1) {
    const ok = el('p', 'This order is the cheapest Detour can see. Move places up or down to change it.');
    ok.className = 'multi-note';
    multiPop.appendChild(ok);
  }
  if (!multiPop.hidden) lift(multiPop, toWrap, { align: 'left' });
}

/* ---------- the search: every flight the trip needs ---------- */

function multiAddDays(iso, n) {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return toIsoDate(d);
}

// Days in each place: those set, and the rest of the trip's length shared out (three days each with no return date)
function multiDays(depart, back) {
  const stops = BOOK_STOPS.list;
  const set = stops.reduce((sum, s) => sum + (s.days || 0), 0);
  const unset = stops.filter((s) => !s.days).length;
  const total = back ? nightsBetween(depart, back) || 0 : 0;
  const share = unset ? Math.max(1, Math.floor(((total || set + unset * 3) - set) / unset)) : 0;
  const days = stops.map((s) => s.days || share || 3);
  // with a return date, the last place unset takes whatever is left of the trip
  const lastUnset = stops.map((s) => !s.days).lastIndexOf(true);
  if (total && lastUnset >= 0) {
    const others = days.reduce((sum, d, i) => sum + (i === lastUnset ? 0 : d), 0);
    if (total - others >= 1) days[lastUnset] = total - others;
  }
  return days;
}

function multiLegs(people, depart, back) {
  const days = multiDays(depart, back);
  const names = multiNames();
  const legs = [];
  const byOrigin = new Map();
  people.forEach((p, i) => {
    const key = p.origin.name;
    if (!byOrigin.has(key)) byOrigin.set(key, []);
    byOrigin.get(key).push(i);
  });
  byOrigin.forEach((who, origin) => legs.push({ who, from: origin, to: names[0], date: depart }));
  let day = depart;
  for (let i = 1; i < names.length; i += 1) {
    day = multiAddDays(day, days[i - 1]);
    legs.push({ who: people.map((_, k) => k), from: names[i - 1], to: names[i], date: day });
  }
  const home = back || multiAddDays(day, days[days.length - 1]);
  byOrigin.forEach((who, origin) => legs.push({ who, from: names[names.length - 1], to: origin, date: home }));
  return { legs, days, home };
}

// The day of every flight of the trip, with the days in each place to change: the trip is searched again with them
function multiDatesCard(depart, back, days) {
  const card = el('section');
  card.className = 'multi-dates';
  const names = multiNames();
  const plan = days.slice();
  const fixedLast = !!back;                 // with a return date the last place takes what is left
  const head = el('div');
  head.className = 'multi-dates-head';
  head.append(el('h4', 'Your flights'), el('small', 'Change the days in each place'));
  const list = el('ol');
  const again = el('button', 'Search these dates');
  again.type = 'button';
  again.className = 'pill solid multi-again';
  again.hidden = true;
  const draw = () => {
    list.replaceChildren();
    if (fixedLast) {
      const total = nightsBetween(depart, back) || 0;
      const others = plan.slice(0, -1).reduce((a, b) => a + b, 0);
      plan[plan.length - 1] = Math.max(1, total - others);
    }
    let day = depart;
    const row = (label, date, control) => {
      const li = el('li');
      const text = el('div');
      text.append(el('strong', label), el('small', date));
      li.append(text);
      if (control) li.append(control);
      list.appendChild(li);
    };
    names.forEach((name, i) => {
      const leave = multiAddDays(day, plan[i]);
      const control = el('div');
      control.className = 'multi-days';
      if (!(fixedLast && i === names.length - 1)) {
        const minus = el('button', '−');
        const plus = el('button', '+');
        [minus, plus].forEach((b) => { b.type = 'button'; });
        minus.setAttribute('aria-label', `One day less in ${name}`);
        plus.setAttribute('aria-label', `One day more in ${name}`);
        minus.disabled = plan[i] <= 1;
        minus.addEventListener('click', () => { plan[i] = Math.max(1, plan[i] - 1); again.hidden = false; draw(); });
        plus.addEventListener('click', () => { plan[i] = Math.min(30, plan[i] + 1); again.hidden = false; draw(); });
        control.append(minus, el('span', `${plan[i]} ${plan[i] === 1 ? 'day' : 'days'}`), plus);
      } else {
        control.append(el('span', `${plan[i]} ${plan[i] === 1 ? 'day' : 'days'}`));
      }
      row(`${i === 0 ? 'Fly to' : 'Then'} ${name}`, `${shortDate(day)} – ${shortDate(leave)}`, control);
      day = leave;
    });
    row('Fly home', shortDate(back || day), null);
  };
  again.addEventListener('click', () => {
    plan.forEach((d, i) => { if (BOOK_STOPS.list[i]) BOOK_STOPS.list[i].days = d; });
    if (fixedLast && BOOK_STOPS.list.length) BOOK_STOPS.list[BOOK_STOPS.list.length - 1].days = null;
    const form = document.getElementById('flight-form');
    if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true }));
  });
  draw();
  card.append(head, list, again);
  return card;
}

async function bookMultiSearch(people, depart, back) {
  const token = (dynRun.token += 1);
  const names = multiNames();
  const box = resultBoxFresh();
  box.appendChild(el('h3', `${people.map((p) => p.name).join(', ')} · ${names.join(' → ')}`));
  if (!depart) {
    box.appendChild(el('p', 'Pick the day you leave: a trip with several places is searched flight by flight from that day.')).className = 'dyn-status';
    setFlightDatesOpen(true);
    return;
  }
  const { legs, days, home } = multiLegs(people, depart, back);
  box.appendChild(multiDatesCard(depart, back, days));
  const status = el('p', `Looking up live prices for ${legs.length} flights…`);
  status.className = 'dyn-status';
  box.appendChild(status);
  const results = await Promise.all(legs.map((leg) => loadLiveFlights(leg.from, leg.to, leg.date, '', 1)));
  if (token !== dynRun.token) return;
  const bad = results.find((r) => !r.ok);
  if (bad && results.every((r) => !r.ok)) { status.textContent = dynProblemText(bad); return; }
  status.remove();

  const cheapestIndex = (r) => (r.ok && r.data.options.length ? r.data.options.reduce((b, o, k, all) => (o.price < all[b].price ? k : b), 0) : null);
  const chosen = results.map(() => null);
  const pickOf = (i) => (chosen[i] !== null ? chosen[i] : cheapestIndex(results[i]));
  const legLabel = (leg) => `${leg.from} → ${leg.to}`;
  const whoLabel = (leg) => (leg.who.length === people.length ? (people.length > 1 ? 'everyone' : people[0].name) : leg.who.map((k) => people[k].name).join(', '));

  // The whole trip: the chosen flight of each leg (the cheapest until one is chosen), for everyone on it
  const card = el('div');
  card.className = 'dyn-card multi-total';
  const drawTotal = () => {
    card.replaceChildren();
    card.appendChild(el('span', 'The whole trip'));
    let total = 0;
    let missing = 0;
    legs.forEach((leg, i) => {
      const k = pickOf(i);
      if (k === null) { missing += 1; return; }
      total += results[i].data.options[k].price * leg.who.length;
    });
    card.appendChild(el('strong', money(total)));
    card.appendChild(el('p', `${legs.length} flights for ${people.length} ${people.length === 1 ? 'person' : 'people'} · ${money(Math.round(total / people.length))} each on average`));
    legs.forEach((leg, i) => {
      const k = pickOf(i);
      const o = k === null ? null : results[i].data.options[k];
      card.appendChild(el('small', `${shortDate(leg.date)} · ${legLabel(leg)} (${whoLabel(leg)}): ${o ? `${o.carrier} ${money(o.price)}${chosen[i] === null ? ' · cheapest' : ''}` : 'no flight found'}`));
    });
    if (missing) card.appendChild(el('small', `${missing} ${missing === 1 ? 'flight has' : 'flights have'} no live price for that day: try other days.`));
  };
  drawTotal();
  box.appendChild(card);

  const tabs = el('div');
  tabs.className = 'dyn-tabs multi-tabs';
  const panel = el('div');
  panel.className = 'fl-list';
  const show = (i) => {
    tabs.querySelectorAll('button').forEach((b, k) => { b.setAttribute('aria-pressed', String(k === i)); b.classList.toggle('is-done', chosen[k] !== null); });
    const leg = legs[i];
    const r = results[i];
    if (!r.ok || !r.data.options.length) { panel.replaceChildren(el('p', r.ok ? `No flights ${legLabel(leg)} on ${formatDate(leg.date)}.` : dynProblemText(r))); return; }
    const search = { from: leg.from, to: leg.to, depart: leg.date, back: '', count: 1, live: r.data, serverFare: null };
    const cheap = cheapestIndex(r);
    const rows = liveFlightRows(r.data, search, 0).map((row, index) => ({ row, index })).sort((a, b) => a.row.ticket - b.row.ticket);
    panel.replaceChildren(...rows.map(({ row, index }) => {
      const wrap = el('div');
      wrap.className = 'fl-pick';
      const flight = flightCard(priceFlightRow(row, leg.from, leg.to), search, index === cheap ? ['Cheapest'] : []);
      wrap.appendChild(flight);
      const isChosen = chosen[i] === index;
      const pick = el('button');
      pick.type = 'button';
      pick.className = `fl-choose${isChosen ? ' is-chosen' : ''}`;
      pick.title = isChosen ? 'Chosen for this flight of the trip' : 'Choose this flight';
      pick.setAttribute('aria-label', pick.title);
      pick.setAttribute('aria-pressed', String(isChosen));
      pick.innerHTML = isChosen
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
      flight.classList.add('has-choose');
      flight.appendChild(pick);
      pick.addEventListener('click', (event) => {
        event.stopPropagation();
        chosen[i] = index;
        drawTotal();
        const next = legs.findIndex((_, k) => chosen[k] === null);
        show(next === -1 ? i : next);
      });
      return wrap;
    }));
  };
  legs.forEach((leg, i) => {
    const b = el('button');
    b.type = 'button';
    b.append(el('strong', legLabel(leg)), el('small', `${shortDate(leg.date)} · ${whoLabel(leg)}`));
    b.addEventListener('click', () => show(i));
    tabs.appendChild(b);
  });
  box.append(tabs, panel);
  show(0);
}

// The bar's search: a trip of several places goes here before anything else
{
  const single = routeBookSearch;
  routeBookSearch = function routeBookSearch(args) {
    syncFirstStop();
    if (!multiOn()) return single(args);
    document.body.classList.add('book-searched');
    flightTravellers.seedYou();
    const people = flightTravellers.names().map((name, i) => ({
      name: name || `Traveller ${i + 1}`,
      origin: flightTravellers.origins()[i] || null,
    })).filter((p) => p.origin);
    if (!people.length) { bookNote('Add where you fly from (in Passengers) to search the trip.'); return true; }
    showFlightsScreen();
    bookBusy(bookMultiSearch(people, args.depart, args.back));
    return true;
  };
}

paintMultiAdd();
