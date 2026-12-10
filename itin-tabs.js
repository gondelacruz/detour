/* Detour: the itinerary page on a phone, in tabs.

   Under the photo a row of tabs splits the trip: Schedule (the days), Stay (where they sleep, one small card a city), Transport
   (journeys, documents and codes), What to do (where to eat, sights, coffee) and Tips. The photo changes city with a swipe, and the
   page has no stage bar and no AI buttons of its own: the AI bar is always at the bottom.

   It reuses the page's own parts (workspace-*.js) and only arranges them; on a laptop nothing changes. */

const IT_PHONE = window.matchMedia('(max-width: 760px)');
const IT_TABS = [['info', 'Info'], ['schedule', 'Schedule'], ['bookings', 'Bookings'], ['places', 'Places'], ['expenses', 'Expenses']];
// the old tab names (stays and transport are under Bookings now, eating, seeing and tips under Places)
const IT_TAB_OLD = { stay: 'bookings', transport: 'bookings', todo: 'places', tips: 'places' };
const IT_ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
const IT_NOT_THINGS = new Set(['food', 'market', 'travel', 'free', 'stay', 'flight', 'note', 'relax']);
const IT_COFFEE = /caf[eé]|coffee|bakery|pastel|pastry|patisserie|confeitaria|kaffee|espresso|tea ?house|brunch/i;

function itOn() { return IT_PHONE.matches; }

/* ---------- the tabs ---------- */

function itTabBar() {
  const bar = ipNode('nav', 'it-tabs');
  bar.setAttribute('aria-label', 'Parts of the trip');
  IT_TABS.forEach(([key, label]) => {
    const b = ipNode('button', `it-tab it-tab-${key}`, key === 'info' ? '' : label);
    b.type = 'button';
    if (key === 'info') {
      // Info is the i in a circle, so the other tabs keep their room
      b.setAttribute('aria-label', 'Trip info');
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".6" fill="currentColor"/></svg>';
    }
    b.setAttribute('aria-pressed', String((ipState.tab || 'info') === key));
    b.addEventListener('click', () => {
      if ((ipState.tab || 'info') === key) return;
      Object.assign(ipState, { tab: key, hotelEdit: null, stayExplore: null, transportForm: false });
      ipRenderMain();
      // the tabs stay in view: the new part starts right under them
      const now = ipUi.main.querySelector('.it-tabs');
      const head = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pn-head')) || 92;
      if (now && now.getBoundingClientRect().top < head - 1) {
        const scroller = document.body.scrollTop ? document.body : document.scrollingElement;
        scroller.scrollTop += now.getBoundingClientRect().top - head;
      }
      if (b.scrollIntoView) now.querySelector('[aria-pressed="true"]').scrollIntoView({ inline: 'center', block: 'nearest' });
    });
    bar.appendChild(b);
  });
  return bar;
}

const _itOverview = ipOverview;
ipOverview = function itOverview(main, doc) {
  main.classList.add('it-main');
  main.appendChild(itTabBar());
  if (IT_TAB_OLD[ipState.tab]) ipState.tab = IT_TAB_OLD[ipState.tab];
  const tab = ipState.tab || 'info';
  const panel = ipNode('div', `it-panel it-p-${tab}`);
  main.appendChild(panel);                    // in the page first: the documents section draws itself only once it is shown
  if (tab === 'schedule') itSchedule(panel, doc);
  else if (tab === 'bookings') {
    // Bookings: where you sleep, then the journeys and the documents
    itStay(panel, doc);
    panel.appendChild(ipNode('div', 'it-split'));
    itTransport(panel, doc);
  } else if (tab === 'places') {
    // Places: where to eat, coffee, what to see, then the tips
    itTodo(panel, doc);
    const further = itGroundFurther(doc);
    if (further) { panel.appendChild(ipNode('div', 'it-split')); panel.appendChild(further); }
    panel.appendChild(ipNode('div', 'it-split'));
    itTips(panel, doc);
  } else if (tab === 'expenses') itExpenses(panel, doc);
  else itInfo(panel, doc);
};

/* ---------- Info: the trip at a glance: who is going, sharing, what was said, flights and where you sleep ---------- */

function itInfoCard(title, icon) {
  const card = ipNode('section', 'it-info-card');
  const head = ipNode('header');
  if (icon) head.appendChild(ipIcon(icon));
  head.appendChild(el('h3', title));
  card.appendChild(head);
  return card;
}

function itInfo(panel, doc) {
  // The trip at a glance, the same summary as the calendar's pop-up: name, countries, when, length, travellers, price, who, places
  const item = ipItem;
  const sum = ipNode('div', 'it-sum rvt-drawer-body');
  const parts = tripSummaryNodes(item);
  // the price: a white card that opens down into each traveller's estimate, part by part
  const priceCard = itPriceCard(item, false);
  parts[3].replaceWith(priceCard);
  parts[3] = priceCard;
  sum.append(...parts);
  // the places day by day: from the trip's own days, else from the itinerary's stops
  const stops = parts[6];
  if (!stops.children.length) {
    let day = 1;
    const list = doc && typeof itinStayDates === 'function' ? itinStayDates(doc).filter((s) => s.nights > 0 || doc.stops.length === 1) : item.trip.stops.map((s, i) => ({ name: s.name, nights: s.nights || (i === 0 ? item.nights : 0) }));
    list.forEach((s) => {
      const n = Math.max(1, s.nights || 1);
      const li = el('li');
      const what = el('div');
      const city = CITIES.find((c) => c.name === s.name);
      what.append(el('strong', typeof itinTown === 'function' ? itinTown(s.name) : s.name));
      if (city && city.highlights && city.highlights.length) what.appendChild(el('small', city.highlights.slice(0, 3).join(' · ')));
      li.append(what, el('span', n === 1 ? `Day ${day}` : `Days ${day}–${day + n - 1}`));
      stops.appendChild(li);
      day += n;
    });
  }
  // no one listed: the count stands in
  const whoBox = sum.querySelector('.rvt-people');
  if (whoBox && whoBox.children.length < 2) whoBox.appendChild(ipNode('p', 'it-info-note', `${item.people} ${item.people === 1 ? 'traveller' : 'travellers'}`));
  const share = doc && typeof ipToolbar === 'function' ? ipToolbar(doc).querySelector('.ip-share') : null;
  if (share && whoBox) { share.classList.add('it-info-share'); whoBox.appendChild(share); }
  // what to do with it: see the days, then dates or flights
  const actions = ipNode('div', 'rvt-actions it-sum-actions');
  const button = (label, solid, run) => {
    const b = ipNode('button', `pill${solid ? ' solid' : ''}`, label);
    b.type = 'button';
    b.addEventListener('click', run);
    actions.appendChild(b);
  };
  if (doc) button('View itinerary', false, () => { ipState.tab = 'schedule'; ipRenderMain(); window.scrollTo({ top: 0 }); });
  const undated = !(item.trip.dates && item.trip.dates.from);
  if (!item.booked && undated) {
    button('Set dates', true, () => openSetDates(item, () => showItinerary(item.id)));
    button('Explore dates', false, () => {
      if (typeof setDynamic === 'function') { setDynamic(true); BOOK_DYN.minNights = Math.max(1, item.trip.nights || 4); BOOK_DYN.minNightsSet = true; }
      openBookFlights({ travellers: item.trip.travellers, stops: item.trip.stops, range: null });
    });
  } else if (!item.booked) {
    button('Book flights', true, () => openBookFlights({ travellers: item.trip.travellers, stops: item.trip.stops, range: item.trip.dates }));
  }
  // On a laptop the summary is three cards: the trip (name, facts, price), who is going, and the places with the buttons.
  // On a phone the cards fold away (display: contents) and the parts stay one under the other as before.
  const card = (cls, ...kids) => { const c = ipNode('div', `it-sum-card ${cls}`); c.append(...kids.filter(Boolean)); return c; };
  const [title, subLine, facts, price, people, itHead] = parts;
  sum.replaceChildren(
    card('it-sum-head', card('it-sum-name', title, subLine), price, facts),
    card('it-sum-who', people),
    card('it-sum-trip', itHead, stops, actions.children.length ? actions : null),
  );
  panel.appendChild(sum);

  // What is left to do for this trip, the most urgent first
  panel.appendChild(itTodoCard(item, doc));
  // A long stay in one city: places close by on the ground, so the trip need not stay in one place
  if (doc && itGroundStops(doc).length === 1 && itGroundStops(doc)[0].nights >= 4) {
    const suggest = itGroundFurther(doc, { longOnly: true, highlight: true, limit: 3, title: 'More than one city?' });
    if (suggest) panel.appendChild(suggest);
  }
  // and at the very bottom, delete the trip
  panel.appendChild(itDeleteRow(item));
}

// The page's delete button: the trip and its itinerary go, and the page goes back where it came from
function itDeleteRow(item) {
  const row = ipNode('div', 'it-delete-row');
  row.appendChild(tripDeleteButton(item, () => go(String(ipState.backTo || '#review/itineraries').replace(/^#/, ''))));
  return row;
}

/* ---------- the trip's to-do list: urgent first, chill last ---------- */

const IT_URGENCY = [[21, 'Urgent', 'is-urgent'], [60, 'Soon', 'is-soon'], [150, 'Later', 'is-later'], [Infinity, 'Chill', 'is-chill']];

function itTripTodos(item, doc) {
  const list = [];
  const days = item.from && typeof pnDaysTo === 'function' ? pnDaysTo(item.from) : null;
  const undated = !(item.trip.dates && item.trip.dates.from);
  const book = () => openBookFlights({ travellers: item.trip.travellers || [], stops: item.trip.stops, range: item.trip.dates || null });
  if (undated) {
    list.push({ key: `dates:${item.id}`, title: 'Pick the dates', sub: 'Everything else waits for them', action: 'Set dates', run: () => openSetDates(item, () => showItinerary(item.id)), score: 0, tag: ['First', 'is-urgent'] });
  }
  if (!item.booked) {
    list.push({ key: `flights:${item.id}`, title: `Book flights to ${item.short}`, sub: days !== null ? (days <= 0 ? 'The trip has started' : `${days} days to go`) : 'Once the dates are set', action: 'Book', run: book, score: days !== null ? days : 40 });
  }
  if (doc) {
    if (typeof itinStayDates === 'function') {
      itinStayDates(doc).forEach((stop) => {
        if (stop.nights < 1 && doc.stops.length > 1) return;
        if (typeof itinHotel === 'function' && itinHotel(doc, stop.name)) return;
        const town = typeof itinTown === 'function' ? itinTown(stop.name) : stop.name;
        list.push({ key: `stay:${item.id}:${stop.name}`, title: `Find where to sleep in ${town}`, sub: `${stop.nights} ${stop.nights === 1 ? 'night' : 'nights'}`, action: 'Stay', run: () => { ipState.tab = 'bookings'; ipRenderMain(); }, score: (days !== null ? days : 40) + 14 });
      });
    }
    let n = 0;
    (doc.days || []).forEach((day, d) => (day.items || []).forEach((it) => {
      if (n >= 3 || typeof ITIN_TICKET_KINDS === 'undefined' || !ITIN_TICKET_KINDS.includes(it.kind) || !it.name) return;
      n += 1;
      const town = day.stop || item.short;
      list.push({ key: `tickets:${item.id}:${it.id || it.name}`, title: `Tickets: ${it.name}`, sub: `${typeof itinTown === 'function' ? itinTown(town) : town} · day ${d + 1}`, link: typeof itinTicketsLink === 'function' ? itinTicketsLink(it, town) : '', score: (days !== null ? days : 60) + 30 + d });
    }));
  }
  const many = (item.trip.travellers || []).length > 1;
  if (many) list.push({ key: `share:${item.id}`, title: 'Share the plan with the others', sub: 'So everyone sees the same days', score: 400 });
  list.push({ key: `pack:${item.id}`, title: 'Check passports, plugs and money', sub: [...new Set(item.trip.stops.map((s) => s.country))].join(', '), score: (days !== null ? Math.max(days, 160) : 500) });
  const done = typeof PN_TODO_DONE !== 'undefined' ? readStore(PN_TODO_DONE, {}) : {};
  list.forEach((t) => {
    t.done = !!done[t.key];
    if (!t.tag) { const [, label, cls] = IT_URGENCY.find(([max]) => t.score <= max); t.tag = [label, cls]; }
  });
  return list.sort((a, b) => (a.done - b.done) || (a.score - b.score));
}

function itTodoCard(item, doc) {
  const card = ipNode('section', 'it-info-card it-todo');
  const todos = itTripTodos(item, doc);
  const left = todos.filter((t) => !t.done).length;
  const head = ipNode('header');
  head.append(el('h3', 'To do'), ipNode('small', '', left ? `${left} left` : 'All done'));
  card.appendChild(head);
  const ul = ipNode('ul', 'it-todo-list');
  todos.forEach((t) => {
    const li = ipNode('li', `it-todo-row${t.done ? ' is-done' : ''}`);
    const tick = ipNode('button', 'it-tick');
    tick.type = 'button';
    tick.setAttribute('aria-pressed', String(t.done));
    tick.setAttribute('aria-label', t.done ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`);
    tick.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    tick.addEventListener('click', () => {
      const done = readStore(PN_TODO_DONE, {});
      if (t.done) delete done[t.key]; else done[t.key] = Date.now();
      writeStore(PN_TODO_DONE, done);
      card.replaceWith(itTodoCard(item, doc));
      if (typeof pnBadge === 'function') pnBadge();
    });
    const text = ipNode('div', 'it-todo-text');
    text.append(ipNode('strong', '', t.title), ipNode('small', '', t.sub));
    const tag = ipNode('span', `it-todo-tag ${t.tag[1]}`, t.tag[0]);
    li.append(tick, text, tag);
    if (!t.done && t.link) {
      const a = ipNode('a', 'it-todo-go', 'Tickets');
      a.href = t.link; a.target = '_blank'; a.rel = 'noopener';
      li.appendChild(a);
    } else if (!t.done && t.run) {
      const go = ipNode('button', 'it-todo-go', t.action || 'Open');
      go.type = 'button';
      go.addEventListener('click', t.run);
      li.appendChild(go);
    }
    ul.appendChild(li);
  });
  card.appendChild(ul);
  return card;
}

/* ---------- what the trip costs: an estimate for each traveller, part by part ---------- */

const IT_DAY_COSTS = { food: 30, transport: 10, fun: 15 };      // euros a day when the country's own figures are not known
const IT_EXPENSE_KEY = 'detour.expenses';
const IT_EXPENSE_KINDS = [['flights', 'Flights'], ['stay', 'Where you sleep'], ['food', 'Food and drinks'], ['transport', 'Getting around'], ['fun', 'Things to do'], ['other', 'Other']];

function itCountryCosts(item) {
  if (typeof exploreState === 'undefined' || !exploreState.facts) return null;
  const country = item.trip.stops[0] && item.trip.stops[0].country;
  const facts = country ? exploreState.facts.get(country) : null;
  return facts && facts.costs ? facts.costs : null;
}

// The country's daily costs are looked up once; the card that asked is drawn again when they come
function itAskCosts(item, redraw) {
  const country = item.trip.stops[0] && item.trip.stops[0].country;
  if (!country || typeof exploreFacts !== 'function' || typeof exploreState === 'undefined' || exploreState.facts.has(country)) return;
  exploreFacts(country).then((f) => { if (f && f.costs) redraw(); });
}

function itEstimate(item) {
  const trip = item.trip;
  const nights = Math.max(1, item.nights || trip.nights || 4);
  const days = nights + 1;
  const travellers = (trip.travellers || []).filter((t) => t && t.name);
  const people = Math.max(1, travellers.length || item.people || 1);
  const known = itCountryCosts(item);
  const flightsAll = Number.isFinite(trip.flights) ? trip.flights : null;
  const perPerson = Number.isFinite(trip.perPerson) ? trip.perPerson : null;
  // the stays are shared: what is left of the price per person once the flights are taken out
  let stay = perPerson !== null && flightsAll !== null ? Math.max(0, Math.round(perPerson - flightsAll / people)) : null;
  if (!stay && known) stay = Math.round(known.stay * nights);
  const food = Math.round((known ? known.food : IT_DAY_COSTS.food) * days);
  const transport = Math.round((known ? known.transport : IT_DAY_COSTS.transport) * days);
  const fun = Math.round(IT_DAY_COSTS.fun * days);
  const who = (travellers.length ? travellers : [{ name: 'Per person' }]).map((t, i) => {
    // a fare of 0 means it was never found: not priced, rather than free
    const fare = trip.origins && trip.origins[i] ? trip.origins[i].flights : null;
    const own = Number.isFinite(fare) && fare > 0 ? fare : (!trip.origins && flightsAll ? Math.round(flightsAll / people) : null);
    const lines = [['flights', 'Flights', own, t.origin ? `from ${typeof t.origin === 'string' ? t.origin : t.origin.name}` : ''],
      ['stay', 'Where you sleep', stay, `${nights} ${nights === 1 ? 'night' : 'nights'}, shared`],
      ['food', 'Food and drinks', food, `about ${euro(Math.round(food / days))} a day`],
      ['transport', 'Getting around', transport, `about ${euro(Math.round(transport / days))} a day`],
      ['fun', 'Things to do', fun, 'tickets and visits']];
    const total = lines.reduce((sum, l) => sum + (l[2] || 0), 0);
    return { name: t.name, lines, total };
  });
  const avg = Math.round(who.reduce((s, w) => s + w.total, 0) / who.length);
  return { who, nights, people, avg, all: travellers.length ? who.reduce((s, w) => s + w.total, 0) : avg * people };
}

// The white price card: the price per person, and a button that opens it down into tabs, one per traveller
function itPriceCard(item, open) {
  const card = ipNode('div', `it-price${open ? ' is-open' : ''}`);
  const draw = () => {
    const est = itEstimate(item);
    card.replaceChildren();
    const head = ipNode('button', 'it-price-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(card.classList.contains('is-open')));
    // everything in, on average: the same sum the parts below add up to
    head.append(ipNode('span', 'it-price-label', est.who.length > 1 ? 'Per person, on average' : 'Per person, all in'), flipPrice(est.avg), ipNode('i', 'it-price-chev'));
    head.querySelector('.it-price-chev').innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>';
    head.addEventListener('click', () => { card.classList.toggle('is-open'); draw(); });
    card.appendChild(head);
    if (!card.classList.contains('is-open')) return;
    const body = ipNode('div', 'it-price-body');
    let pick = Math.min(Number(card.dataset.pick || 0), est.who.length - 1);
    if (est.who.length > 1) {
      const tabs = ipNode('div', 'it-price-tabs');
      est.who.forEach((w, i) => {
        const t = ipNode('button', 'it-price-tab', w.name);
        t.type = 'button';
        t.setAttribute('aria-pressed', String(i === pick));
        t.addEventListener('click', () => { card.dataset.pick = String(i); draw(); });
        tabs.appendChild(t);
      });
      body.appendChild(tabs);
    }
    const w = est.who[pick];
    const ul = ipNode('ul', 'it-price-lines');
    w.lines.forEach(([, label, value, note]) => {
      const li = el('li');
      const words = ipNode('span', 'it-price-words');
      words.append(ipNode('strong', '', label), ipNode('small', '', note));
      li.append(words, ipNode('b', '', value === null ? 'Not priced' : euro(value)));
      ul.appendChild(li);
    });
    const total = el('li');
    total.className = 'is-total';
    total.append(ipNode('strong', '', est.who.length > 1 ? `${w.name}, in all` : 'In all'), ipNode('b', '', euro(w.total)));
    ul.appendChild(total);
    body.append(ul, ipNode('small', 'it-price-note', 'Estimates: flights and stays from the trip’s prices, the rest from typical daily costs.'));
    card.appendChild(body);
  };
  draw();
  itAskCosts(item, () => { if (card.isConnected) draw(); });
  return card;
}

/* ---------- Expenses: a budget for each part (from the estimate, editable), what is spent day by day, and where it is heading ---------- */

const IT_DAILY_KINDS = ['food', 'transport', 'fun', 'other'];      // spent day after day: the trip's end is guessed from the pace
const IT_SPLIT_HOSTS = { splitwise: /(^|\.)splitwise\.com$/i, tricount: /(^|\.)tricount\.(com|app)$/i };

// The trip's money, kept on this device: { budget: {kind: euros}, items: [{id, date, kind, amount, what, from}], links: {splitwise, tricount} }
function itMoney(item) {
  const all = readStore(IT_EXPENSE_KEY, {}) || {};
  let m = all[item.id];
  if (Array.isArray(m)) m = { items: m.map((e) => ({ date: '', ...e })) };          // the first version kept only a list
  m = m && typeof m === 'object' ? m : {};
  return { budget: m.budget || null, items: Array.isArray(m.items) ? m.items : [], links: m.links || {} };
}

function itSaveMoney(item, money) {
  const all = readStore(IT_EXPENSE_KEY, {}) || {};
  all[item.id] = money;
  writeStore(IT_EXPENSE_KEY, all);
}

// The starting budget: your own estimate, part by part (Other starts at nothing)
function itBudgetFromEstimate(item) {
  const est = itEstimate(item);
  const you = est.who[0];
  const out = { other: 0 };
  you.lines.forEach(([kind, , value]) => { out[kind] = value || 0; });
  return out;
}

function itTripDays(item) {
  return Math.max(1, (item.nights || item.trip.nights || 4) + 1);
}

// How many days of the trip have gone by (0 before it starts, every day once it is over)
function itDaysGone(item) {
  if (!item.from || typeof today !== 'function') return 0;
  const gone = Math.floor((today().getTime() - item.from.getTime()) / 86400000) + 1;
  return Math.max(0, Math.min(itTripDays(item), gone));
}

/* Where the spending is heading: flights and stays are what was paid (or the budget while nothing is paid yet); the daily parts
   go on at the pace of the days gone by, or the budget before the trip starts */
function itProjection(item, money) {
  const budget = money.budget;
  const spent = {};
  IT_EXPENSE_KINDS.forEach(([k]) => { spent[k] = 0; });
  money.items.forEach((e) => { spent[e.kind in spent ? e.kind : 'other'] += Number(e.amount) || 0; });
  const days = itTripDays(item);
  const gone = itDaysGone(item);
  const heading = {};
  IT_EXPENSE_KINDS.forEach(([k]) => {
    const b = budget[k] || 0;
    if (!IT_DAILY_KINDS.includes(k)) heading[k] = spent[k] > 0 ? spent[k] : b;
    else if (gone > 0) heading[k] = Math.round((spent[k] / gone) * days);
    else heading[k] = Math.max(b, spent[k]);
  });
  const sum = (o) => Object.values(o).reduce((s, v) => s + (Number(v) || 0), 0);
  return { spent, heading, totalBudget: sum(budget), totalSpent: sum(spent), totalHeading: sum(heading), days, gone,
    perDay: IT_DAILY_KINDS.reduce((s, k) => s + (budget[k] || 0), 0) / days };
}

function itExpenses(panel, doc) {
  const item = ipItem;
  const money = itMoney(item);
  if (!money.budget) { money.budget = itBudgetFromEstimate(item); itSaveMoney(item, money); }
  const save = () => { itSaveMoney(item, money); ipRenderMain(); };
  const pro = itProjection(item, money);
  const kindName = (k) => (IT_EXPENSE_KINDS.find((x) => x[0] === k) || IT_EXPENSE_KINDS[5])[1];
  const iso = (d) => (typeof toIsoDate === 'function' ? toIsoDate(d) : d.toISOString().slice(0, 10));
  panel.appendChild(el('h2', 'Expenses'));
  panel.appendChild(ipNode('p', 'it-exp-sub', 'Your budget for each part, what you spend each day, and where the trip is heading.'));

  // 1. Where it is heading: the projected total against the budget
  const top = ipNode('section', 'exp-head');
  const diff = Math.round(pro.totalHeading - pro.totalBudget);
  const state = Math.abs(diff) < Math.max(10, pro.totalBudget * 0.02) ? ['On budget', 'is-on'] : diff > 0 ? [`${euro(diff)} over budget`, 'is-over'] : [`${euro(-diff)} under budget`, 'is-under'];
  top.append(ipNode('span', 'exp-head-label', pro.gone > 0 ? 'Heading for' : 'Expected total'), ipNode('strong', 'exp-head-total', euro(Math.round(pro.totalHeading))), ipNode('span', `exp-chip ${state[1]}`, state[0]));
  const nums = ipNode('div', 'exp-head-nums');
  [['Budget', euro(Math.round(pro.totalBudget))], ['Spent', euro(Math.round(pro.totalSpent))], ['Left', euro(Math.round(pro.totalBudget - pro.totalSpent))]].forEach(([k, v]) => {
    const d = el('div');
    d.append(ipNode('span', '', k), ipNode('b', '', v));
    nums.appendChild(d);
  });
  top.appendChild(nums);
  top.appendChild(ipNode('small', 'exp-head-note', pro.gone > 0
    ? `Day ${pro.gone} of ${pro.days}: food, transport and the rest are projected from your pace so far.`
    : `For your share of the trip. Spending day by day starts counting once the trip begins${item.from ? '' : ' (set the dates to see the days)'}.`));
  panel.appendChild(top);

  // 2. Add what you spent: amount, what, part and day
  const add = ipNode('section', 'it-info-card exp-add');
  const addHead = ipNode('header');
  addHead.append(el('h3', 'Add an expense'));
  add.appendChild(addHead);
  const form = ipNode('form', 'exp-form');
  const amount = el('input');
  Object.assign(amount, { type: 'number', inputMode: 'decimal', min: '0', step: '0.01', placeholder: '0', required: true });
  amount.className = 'exp-amount';
  const amountWrap = ipNode('label', 'exp-amount-wrap');
  amountWrap.append(ipNode('span', '', '€'), amount);
  const what = el('input');
  Object.assign(what, { type: 'text', placeholder: 'What was it? (dinner, museum, taxi…)', maxLength: 80, required: true });
  const kinds = ipNode('div', 'exp-kinds');
  let picked = 'food';
  IT_EXPENSE_KINDS.forEach(([k, label]) => {
    const c = ipNode('button', 'exp-kind', label);
    c.type = 'button';
    c.setAttribute('aria-pressed', String(k === picked));
    c.addEventListener('click', () => { picked = k; kinds.querySelectorAll('.exp-kind').forEach((x) => x.setAttribute('aria-pressed', String(x === c))); });
    kinds.appendChild(c);
  });
  const date = el('input');
  date.type = 'date';
  const now = iso(typeof today === 'function' ? today() : new Date());
  const inTrip = item.from && item.to && now >= iso(item.from) && now <= iso(item.to);
  date.value = inTrip || !item.from ? now : iso(item.from);
  const go = ipNode('button', 'pill solid', 'Add');
  go.type = 'submit';
  const row = ipNode('div', 'exp-form-row');
  row.append(date, go);
  form.append(amountWrap, what, kinds, row);
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const value = Number(amount.value);
    if (!what.value.trim() || !Number.isFinite(value) || value <= 0) return;
    money.items.push({ id: Date.now().toString(36), date: date.value, kind: picked, amount: Math.round(value * 100) / 100, what: what.value.trim() });
    save();
  });
  add.appendChild(form);
  panel.appendChild(add);

  // 3. The budget, part by part: a bar each, the budget can be changed with a tap
  const bud = ipNode('section', 'it-info-card exp-budget');
  const budHead = ipNode('header');
  const reset = ipNode('button', 'exp-link', 'Reset to the estimate');
  reset.type = 'button';
  reset.addEventListener('click', () => { money.budget = itBudgetFromEstimate(item); save(); });
  budHead.append(el('h3', 'Budget'), reset);
  bud.appendChild(budHead);
  IT_EXPENSE_KINDS.forEach(([k, label]) => {
    const b = money.budget[k] || 0;
    const s = pro.spent[k];
    const line = ipNode('div', 'exp-line');
    const words = ipNode('div', 'exp-line-words');
    const daily = IT_DAILY_KINDS.includes(k) && b ? ` · ${euro(Math.round(b / pro.days))} a day` : '';
    words.append(ipNode('strong', '', label), ipNode('small', '', `${euro(Math.round(s))} spent${daily}`));
    const edit = ipNode('button', 'exp-budget-amount', euro(Math.round(b)));
    edit.type = 'button';
    edit.setAttribute('aria-label', `Change the budget for ${label}`);
    edit.addEventListener('click', () => {
      const input = el('input');
      Object.assign(input, { type: 'number', inputMode: 'decimal', min: '0', step: '1', value: String(Math.round(b)) });
      input.className = 'exp-budget-input';
      const done = () => { const v = Number(input.value); if (Number.isFinite(v) && v >= 0) { money.budget[k] = Math.round(v); } save(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } if (e.key === 'Escape') ipRenderMain(); });
      input.addEventListener('blur', done);
      edit.replaceWith(input);
      input.focus();
      input.select();
    });
    const bar = ipNode('div', `exp-bar${s > b ? ' is-over' : ''}`);
    const fill = ipNode('i');
    fill.style.width = `${b ? Math.min(100, Math.round((s / b) * 100)) : (s ? 100 : 0)}%`;
    bar.appendChild(fill);
    const headRow = ipNode('div', 'exp-line-top');
    headRow.append(words, edit);
    line.append(headRow, bar);
    bud.appendChild(line);
  });
  panel.appendChild(bud);

  // 4. Day by day: each day's spending against the daily allowance, every expense under its day
  const log = ipNode('section', 'it-info-card exp-days');
  const logHead = ipNode('header');
  logHead.append(el('h3', 'Day by day'), ipNode('small', '', pro.perDay ? `about ${euro(Math.round(pro.perDay))} a day to spend` : ''));
  log.appendChild(logHead);
  if (!money.items.length) {
    log.appendChild(ipNode('p', 'it-info-note', 'Nothing spent yet. Add what you pay as you go, or bring it in from Splitwise or Tricount below.'));
  } else {
    const byDay = new Map();
    [...money.items].sort((a, b) => String(b.date).localeCompare(String(a.date))).forEach((e) => {
      const key = e.date || 'undated';
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(e);
    });
    byDay.forEach((list, key) => {
      const day = ipNode('div', 'exp-day');
      const total = list.reduce((s, e) => s + (Number(e.amount) || 0), 0);
      const daily = list.filter((e) => IT_DAILY_KINDS.includes(e.kind)).reduce((s, e) => s + (Number(e.amount) || 0), 0);
      const over = pro.perDay && daily > pro.perDay;
      let label = 'No date';
      if (key !== 'undated') {
        const d = parseIso(key);
        const n = item.from ? Math.floor((d.getTime() - item.from.getTime()) / 86400000) + 1 : 0;
        label = `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}${n >= 1 && n <= pro.days ? ` · day ${n}` : ''}`;
      }
      const head = ipNode('div', 'exp-day-head');
      head.append(ipNode('strong', '', label), ipNode('span', `exp-day-total${over ? ' is-over' : ''}`, euro(Math.round(total * 100) / 100)));
      day.appendChild(head);
      list.forEach((e) => {
        const r = ipNode('div', 'exp-item');
        const words = ipNode('span', 'it-price-words');
        words.append(ipNode('strong', '', e.what), ipNode('small', '', `${kindName(e.kind)}${e.from ? ` · from ${e.from}` : ''}`));
        const del = ipNode('button', 'it-exp-del', '×');
        del.type = 'button';
        del.setAttribute('aria-label', `Remove ${e.what}`);
        del.addEventListener('click', () => { money.items = money.items.filter((x) => x.id !== e.id); save(); });
        r.append(words, ipNode('b', '', euro(Number(e.amount) || 0)), del);
        day.appendChild(r);
      });
      log.appendChild(day);
    });
  }
  panel.appendChild(log);

  // 5. Splitwise and Tricount: keep the group's link here, and bring its expenses in from the file either app exports
  const split = ipNode('section', 'it-info-card exp-split');
  const splitHead = ipNode('header');
  splitHead.append(el('h3', 'Splitwise and Tricount'));
  split.appendChild(splitHead);
  split.appendChild(ipNode('p', 'it-info-note', 'Paste your group’s link to open it from here, then import its export (CSV) to count those expenses in your budget.'));
  [['splitwise', 'Splitwise'], ['tricount', 'Tricount']].forEach(([key, name]) => {
    const r = ipNode('div', 'exp-split-row');
    const link = money.links[key];
    r.appendChild(ipNode('b', `exp-split-logo is-${key}`, name.charAt(0)));
    if (link) {
      const a = ipNode('a', 'exp-split-open', `Open in ${name}`);
      a.href = link; a.target = '_blank'; a.rel = 'noopener';
      const un = ipNode('button', 'exp-link', 'Remove');
      un.type = 'button';
      un.addEventListener('click', () => { delete money.links[key]; save(); });
      r.append(a, un);
    } else {
      const f = ipNode('form', 'exp-split-form');
      const input = el('input');
      Object.assign(input, { type: 'url', placeholder: `${name} group link`, inputMode: 'url' });
      const ok = ipNode('button', 'it-todo-go', 'Save');
      ok.type = 'submit';
      const err = ipNode('small', 'exp-split-err', '');
      f.append(input, ok);
      f.addEventListener('submit', (ev) => {
        ev.preventDefault();
        let url = null;
        try { url = new URL(input.value.trim()); } catch (e) { url = null; }
        if (!url || url.protocol !== 'https:' || !IT_SPLIT_HOSTS[key].test(url.hostname)) { err.textContent = `That is not a ${name} link.`; return; }
        money.links[key] = url.href;
        save();
      });
      r.append(f, err);
    }
    split.appendChild(r);
  });
  const file = el('input');
  Object.assign(file, { type: 'file', accept: '.csv,text/csv' });
  file.hidden = true;
  const pick = ipNode('button', 'pill', 'Import a Splitwise or Tricount export');
  pick.type = 'button';
  pick.addEventListener('click', () => file.click());
  const said = ipNode('small', 'exp-split-err', '');
  file.addEventListener('change', () => {
    const f = file.files && file.files[0];
    if (!f) return;
    f.text().then((text) => {
      const found = itParseSplitCsv(text);
      if (!found.length) { said.textContent = 'No expenses found in that file.'; return; }
      const seen = new Set(money.items.filter((e) => e.from).map((e) => `${e.date}|${e.what}`));
      const fresh = found.filter((e) => !seen.has(`${e.date}|${e.what}`));
      const part = shareBox.checked ? people : 1;
      fresh.forEach((e, i) => money.items.push({ id: `${Date.now().toString(36)}${i}`, ...e, amount: Math.round((e.amount / part) * 100) / 100 }));
      save();
    }).catch(() => { said.textContent = 'That file could not be read.'; });
  });
  const people = Math.max(1, item.people || (item.trip.travellers || []).length || 1);
  const share = ipNode('label', 'exp-share');
  const shareBox = el('input');
  shareBox.type = 'checkbox';
  shareBox.checked = people > 1;
  share.append(shareBox, ipNode('span', '', `Count only my share (the group's cost ÷ ${people})`));
  if (people > 1) split.appendChild(share);
  split.append(pick, file, said);
  panel.appendChild(split);
}

/* Reads the CSV that Splitwise ("Export as spreadsheet") or Tricount (export) gives: finds the date, description, amount and category
   columns by their names; payments between friends are left out. Returns [{date, what, amount, kind, from}]. */
function itParseSplitCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const src = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === ';' || c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i += 1; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const clean = rows.filter((r) => r.some((x) => x.trim()));
  if (clean.length < 2) return [];
  const head = clean[0].map((h) => h.trim().toLowerCase());
  const col = (re) => head.findIndex((h) => re.test(h));
  const cDate = col(/^(date|datum|fecha|data)/);
  const cWhat = col(/^(description|title|titre|what|concepto|descripci)/);
  const cAmount = col(/^(cost|amount|montant|importe|betrag)/);
  const cKind = col(/^(category|catégorie|categoria|kategorie)/);
  const cSource = head.length ? 'csv' : '';
  if (cAmount < 0 || (cWhat < 0 && cDate < 0)) return [];
  const kindOf = (t) => {
    const s = String(t || '').toLowerCase();
    if (/flight|plane|vuelo|vol\b|airline/.test(s)) return 'flights';
    if (/hotel|hostel|airbnb|accommodation|lodging|rent|alojamiento/.test(s)) return 'stay';
    if (/food|dinner|lunch|breakfast|restaurant|drink|bar|groceries|coffee|caf|comida|cena/.test(s)) return 'food';
    if (/taxi|uber|bus|train|metro|transport|parking|gas|fuel|car|bolt/.test(s)) return 'transport';
    if (/museum|ticket|tour|entertainment|activity|concert|game|entrada/.test(s)) return 'fun';
    return 'other';
  };
  const out = [];
  clean.slice(1).forEach((r) => {
    const what = (cWhat >= 0 ? r[cWhat] : '').trim() || 'Expense';
    if (/^(total balance|payment|settle|reembolso|remboursement)/i.test(what)) return;
    const amount = Number(String(r[cAmount] || '').replace(/[^\d,.-]/g, '').replace(/,(\d{1,2})$/, '.$1').replace(/,/g, ''));
    if (!Number.isFinite(amount) || amount <= 0) return;
    let date = cDate >= 0 ? String(r[cDate] || '').trim() : '';
    const m = date.match(/^(\d{4})-(\d{2})-(\d{2})/) || null;
    const e = date.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
    date = m ? `${m[1]}-${m[2]}-${m[3]}` : e ? `${e[3]}-${e[2].padStart(2, '0')}-${e[1].padStart(2, '0')}` : '';
    out.push({ date, what: what.slice(0, 80), amount: Math.round(amount * 100) / 100, kind: kindOf(`${cKind >= 0 ? r[cKind] : ''} ${what}`), from: cSource && 'import' });
  });
  return out;
}

/* ---------- Schedule: the days (sharing is on the Info tab) ---------- */

function itSchedule(panel, doc) {
  const bar = ipToolbar(doc);
  bar.classList.add('it-dayhead');
  bar.querySelectorAll('.ip-actions > *').forEach((n) => n.remove());
  const kept = bar.querySelector('.ip-kept');
  if (kept) kept.remove();
  panel.append(bar, ipDays(doc));
}

/* ---------- Stay: a small card a city; a tap adds the place, a button explores hotels and areas ---------- */

function itStayAreas(doc, stop) {
  const box = ipNode('div', 'it-explore');
  const adults = Math.max(1, Math.min(9, ipItem.people || 1));
  const params = (area) => {
    const p = { city: stop.name, adults };
    if (area) p.area = area;
    if (stop.checkin) Object.assign(p, { checkin: stop.checkin, checkout: stop.checkout });
    return p;
  };
  const list = ipNode('ul', 'ip-areas');
  doc.stay.filter((s) => s.stop === stop.name).forEach((a) => {
    const li = el('li');
    const text = ipNode('span');
    text.append(ipNode('strong', '', a.area), ipNode('em', '', a.why || ''));
    li.append(text, bookingButton('Hotels', 'stay', () => params(a.area), 'book-link ip-book'));
    list.appendChild(li);
  });
  const any = el('li');
  const text = ipNode('span');
  text.appendChild(ipNode('strong', '', `Anywhere in ${itinTown(stop.name)}`));
  any.append(text, bookingButton('Hotels', 'stay', () => params(null), 'book-link ip-book'));
  list.appendChild(any);
  box.appendChild(list);
  if (stop.checkin && typeof ipHotelOpen === 'function') {
    const open = ipNode('button', 'ip-primary is-small', 'See hotels with prices on a map');
    open.type = 'button';
    open.addEventListener('click', () => ipHotelOpen(stop.name, ''));
    box.appendChild(open);
  }
  return box;
}

function itStay(panel, doc) {
  panel.appendChild(el('h2', 'Where you sleep'));
  const short = (iso) => parseIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  itinStayDates(doc).forEach((stop) => {
    if (stop.nights < 1 && doc.stops.length > 1) return;
    const card = ipNode('article', 'it-stay');
    const head = ipNode('header');
    const bits = [`${stop.nights} ${stop.nights === 1 ? 'night' : 'nights'}`];
    if (stop.checkin) bits.push(`${short(stop.checkin)} – ${short(stop.checkout)}`);
    head.append(el('h3', itinTown(stop.name)), ipNode('span', '', bits.join(' · ')));
    card.appendChild(head);
    const hotel = itinHotel(doc, stop.name);
    if (ipState.hotelEdit === stop.name) {
      card.appendChild(ipHotelForm(doc, stop.name));
    } else {
      const pick = ipNode('button', `it-stay-pick${hotel ? ' is-set' : ''}`);
      pick.type = 'button';
      if (hotel) {
        const kind = hotel.kind && hotel.kind !== 'hotel' ? (IP_STAY_KINDS.find((k) => k[0] === hotel.kind) || [])[1] : 'Hotel';
        const words = ipNode('span', 'it-stay-words');
        words.append(ipNode('strong', '', hotel.name), ipNode('small', '', [kind, hotel.address].filter(Boolean).join(' · ')));
        pick.append(ipIcon(hotel.kind === 'friend' || hotel.kind === 'home' ? 'home' : 'bed'), words);
      } else {
        const words = ipNode('span', 'it-stay-words');
        words.append(ipNode('strong', '', 'Add where you stay'), ipNode('small', '', 'Hotel, Airbnb, friends or anything else'));
        pick.append(ipNode('b', 'it-plus', '+'), words);
      }
      pick.insertAdjacentHTML('beforeend', `<i class="it-chev">${IT_ARROW}</i>`);
      pick.addEventListener('click', () => { ipState.hotelEdit = stop.name; ipRenderMain(); });
      card.appendChild(pick);
      if (hotel && hotel.link) {
        const row = ipNode('p', 'ip-links');
        row.appendChild(ipLinkOut(hotel.kind === 'rental' ? 'Open the listing' : 'Open the link', hotel.link));
        card.appendChild(row);
      }
      const open = ipState.stayExplore === stop.name;
      const explore = ipNode('button', 'it-explore-btn', open ? 'Hide hotels and areas' : 'Explore hotels and areas');
      explore.type = 'button';
      explore.setAttribute('aria-expanded', String(open));
      explore.addEventListener('click', () => { ipState.stayExplore = open ? null : stop.name; ipRenderMain(); });
      card.appendChild(explore);
      if (open) card.appendChild(itStayAreas(doc, stop));
    }
    panel.appendChild(card);
  });
}

/* ---------- Transport: the journeys and the documents, with few words ---------- */

function itTransport(panel, doc) {
  const sec = ipTransport(doc);
  const sub = sec.querySelector('.ip-sub');
  if (sub) sub.remove();
  const none = sec.querySelector('.ip-nothing');
  if (none) none.textContent = 'Nothing added yet.';
  panel.appendChild(sec);
  const between = itGroundBetween(doc);
  if (between) panel.appendChild(between);
  if (typeof ipWallet === 'function') {
    panel.appendChild(ipWallet(doc));
    if (typeof walletDraw === 'function') walletDraw(doc);      // it draws only once it is in the page
  }
}

/* ---------- On a laptop the photo beside the itinerary stays where it is while the page scrolls ---------- */

// The photo is sticky; its top is where the page first puts it, so scrolling the text never moves it (the header scrolls away)
function itPinMedia() {
  const media = document.querySelector('#itinerary-page .ip-media');
  if (!media) return;
  if (window.innerWidth <= 1040) { media.style.top = ''; return; }
  const top = media.parentElement.getBoundingClientRect().top + (window.scrollY || 0);
  media.style.top = `${Math.max(16, Math.round(top))}px`;
}
const _itShowItinerary = showItinerary;
showItinerary = function itShowItinerary(...args) {
  const out = _itShowItinerary.apply(this, args);
  requestAnimationFrame(itPinMedia);
  return out;
};
const _itRenderMain = ipRenderMain;
ipRenderMain = function itRenderMain(...args) {
  const out = _itRenderMain.apply(this, args);
  requestAnimationFrame(itPinMedia);
  return out;
};
window.addEventListener('resize', () => requestAnimationFrame(itPinMedia));

/* ---------- By land: trains and buses between the trip's cities, and places close enough to add ---------- */

// The cities you sleep in, in order (the ones with nights)
function itGroundStops(doc) {
  return (doc && doc.stops ? doc.stops : []).filter((s) => s.nights > 0 || doc.stops.length === 1);
}

// Bookings: for each move between two cities, the best way by land and whether it beats flying
function itGroundBetween(doc) {
  const stops = itGroundStops(doc);
  if (stops.length < 2 || typeof groundLegNote !== 'function') return null;
  const card = itInfoCard('Between your cities', 'train');
  card.classList.add('it-ground');
  card.appendChild(ipNode('p', 'it-ground-sub', 'A train or bus is often easier than a flight between nearby cities. Nothing to book here: times and prices are estimates.'));
  for (let i = 1; i < stops.length; i += 1) {
    const row = ipNode('div', 'it-ground-leg');
    row.appendChild(ipNode('p', 'it-ground-pair', `${itinTown(stops[i - 1].name)} → ${itinTown(stops[i].name)}`));
    row.appendChild(groundLegNote(el('div'), stops[i - 1].name, stops[i].name));
    card.appendChild(row);
  }
  return card;
}

// Places tab and Info: places close by on the ground, each with a button that asks the AI to add it to the trip
function itGroundFurther(doc, opts = {}) {
  const stops = itGroundStops(doc).filter((s) => !opts.longOnly || s.nights >= 4);
  if (!stops.length || typeof loadGroundNearby !== 'function') return null;
  const card = itInfoCard(opts.title || 'Go further by train or bus', 'train');
  card.classList.add('it-ground');
  if (opts.highlight) card.classList.add('is-suggest');
  const sub = opts.sub || (stops.length === 1
    ? `Your trip does not have to stay in ${itinTown(stops[0].name)}. These are close by train or bus: a day trip, or a few nights.`
    : 'Close to your cities by train or bus: a day trip, or a few nights there.');
  card.appendChild(ipNode('p', 'it-ground-sub', sub));
  const body = el('div');
  card.appendChild(body);
  const planned = new Set();
  doc.days.forEach((d) => { if (/^Day trip to /.test(d.title || '')) planned.add(d.title.replace(/^Day trip to /, '').toLowerCase()); });
  const inTrip = new Set(doc.stops.map((s) => itinTown(s.name).toLowerCase()));
  const dayText = doc.days.map((d) => `${d.title || ''} ${d.items.map((it) => it.name).join(' ')}`).join(' ').toLowerCase();
  stops.slice(0, 3).forEach((stop) => {
    const town = itinTown(stop.name);
    const block = el('div');
    if (stops.length > 1) block.appendChild(ipNode('p', 'it-ground-pair', `From ${town}`));
    body.appendChild(block);
    loadGroundNearby(stop.name, 3.5, opts.limit || 5).then((items) => {
      const list = (items || []).filter((n) => !inTrip.has(n.name.toLowerCase()));
      if (!list.length) { block.remove(); if (!body.children.length) card.remove(); return; }
      block.appendChild(groundNearbyList(list, {
        action: (n) => {
          const mode = n.best.mode === 'bus' ? 'bus' : (n.best.mode === 'hsr' ? 'high-speed train' : 'train');
          if (planned.has(n.name.toLowerCase()) || dayText.includes(n.name.toLowerCase())) return ipNode('span', 'ground-tag is-planned', 'Planned');
          const b = ipNode('button', 'ground-add', n.day_trip ? 'Add' : 'Add nights');
          b.type = 'button';
          b.setAttribute('aria-label', n.day_trip ? `Ask the AI to add a day trip to ${n.name}` : `Ask the AI to add nights in ${n.name}`);
          b.addEventListener('click', () => ipAskAi(n.day_trip
            ? `Add a day trip from ${town} to ${n.name} by ${mode} (about ${groundHours(n.best.hours)} each way).`
            : `Add 2 nights in ${n.name}, going from ${town} by ${mode} (about ${groundHours(n.best.hours)}), and take them from ${town}.`));
          return b;
        },
      }));
    });
  });
  card.appendChild(ipNode('p', 'it-ground-note', 'Times are city centre to city centre; prices are per person, one way. Estimates, not quoted fares.'));
  return card;
}

/* ---------- What to do: where to eat, sights, coffee ---------- */

// The places of one sort, from the days and from the city guides, each with the day it is planned for
function itPlaces(doc, keep) {
  const rows = [];
  const seen = new Set();
  const planned = new Map();
  doc.days.forEach((d, i) => d.items.forEach((it) => { const k = it.name.toLowerCase(); if (!planned.has(k)) planned.set(k, i); }));
  const take = (it, stop, inPool) => {
    const key = it.name.toLowerCase();
    if (seen.has(key) || !keep(it)) return;
    seen.add(key);
    rows.push({ it, stop, day: planned.has(key) ? planned.get(key) : null, inPool });
  };
  doc.days.forEach((d) => d.items.forEach((it) => take(it, d.stop, false)));
  Object.keys(doc.pool || {}).forEach((stop) => doc.pool[stop].forEach((it) => take(it, stop, true)));
  return rows;
}

function itPlaceList(doc, rows, removable) {
  const list = ipNode('ul', 'it-places');
  rows.slice(0, 20).forEach(({ it, stop, day, inPool }) => {
    const li = el('li');
    const words = ipNode('span', 'it-place-words');
    words.append(ipLinkOut(it.name, itinMapsLink(it, itinTown(stop))), ipNode('small', '', [itinTown(stop), it.area, day === null ? '' : `Day ${day + 1}`].filter(Boolean).join(' · ')));
    li.appendChild(words);
    if (it.ai) li.appendChild(ipNode('span', 'ip-ai', 'AI'));
    if (removable && inPool && day === null) {
      const gone = ipNode('button', 'ip-x');
      gone.type = 'button';
      gone.setAttribute('aria-label', `Take ${it.name} off the list`);
      gone.appendChild(ipIcon('close'));
      gone.addEventListener('click', () => ipChange(itinRemoveFood(doc, stop, it.name)));
      li.appendChild(gone);
    }
    list.appendChild(li);
  });
  return list;
}

function itAskButton(text, prompt) {
  const b = ipNode('button', 'it-ask');
  b.type = 'button';
  b.append(ipIcon('spark'), document.createTextNode(text));
  b.addEventListener('click', () => ipAskAi(prompt));
  return b;
}

function itTodo(panel, doc) {
  const towns = doc.stops.map((s) => itinTown(s.name)).join(' and ');
  const food = itPlaces(doc, (it) => it.kind === 'food' || it.kind === 'market');
  const coffee = food.filter((r) => IT_COFFEE.test(r.it.name));
  const meals = food.filter((r) => !IT_COFFEE.test(r.it.name));

  // Where to eat: what the guides and the AI suggest, then a card to add a place
  panel.appendChild(el('h2', 'Where to eat'));
  const ai = ipNode('article', 'it-card it-aicard');
  const aiHead = ipNode('header');
  aiHead.append(ipIcon('spark'), el('h3', 'Recommended'));
  ai.appendChild(aiHead);
  if (meals.length) ai.appendChild(itPlaceList(doc, meals, true));
  else ai.appendChild(ipNode('p', 'ip-sub', 'No places to eat suggested yet.'));
  panel.appendChild(ai);

  const add = ipNode('article', 'it-card it-addcard');
  add.appendChild(el('h3', 'Add a restaurant'));
  const form = ipNode('form', 'ip-form it-row');
  const pick = ipStopPicker(doc);
  const name = el('input');
  name.type = 'text';
  name.maxLength = 80;
  name.placeholder = 'Name of the place';
  name.setAttribute('aria-label', 'A place to eat');
  const go = ipNode('button', 'it-go');
  go.type = 'submit';
  go.setAttribute('aria-label', 'Add this place');
  go.innerHTML = IT_ARROW;
  form.append(pick, name, go);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const next = itinAddFood(doc, pick.value, name.value, 'food');
    if (!next) { name.focus(); return; }
    ipChange(next);
  });
  add.append(form, itAskButton('Ask AI for restaurants', `Suggest a few good places to eat in ${towns} and add them to my trip`));
  panel.appendChild(add);

  // Sights: everything to see and do in the days and the guides
  const sights = itPlaces(doc, (it) => !IT_NOT_THINGS.has(it.kind));
  panel.appendChild(el('h2', 'Sights'));
  const seeCard = ipNode('article', 'it-card');
  if (sights.length) seeCard.appendChild(itPlaceList(doc, sights, false));
  else seeCard.appendChild(ipNode('p', 'ip-sub', 'Nothing planned to see yet.'));
  seeCard.appendChild(itAskButton('Ask AI for more to see', `What else is worth seeing in ${towns}?`));
  panel.appendChild(seeCard);

  // Coffee shops
  panel.appendChild(el('h2', 'Coffee and sweets'));
  const cup = ipNode('article', 'it-card');
  if (coffee.length) cup.appendChild(itPlaceList(doc, coffee, true));
  else cup.appendChild(ipNode('p', 'ip-sub', 'No coffee shops on the list yet.'));
  cup.appendChild(itAskButton('Ask AI for coffee shops', `Suggest some nice coffee shops and bakeries in ${towns} and add them to my trip`));
  panel.appendChild(cup);

  const foot = ipFootnote(doc);
  if (foot) panel.appendChild(foot);
}

/* ---------- Tips: the city picker, the field and an arrow, all one height ---------- */

function itTips(panel, doc) {
  const sec = ipTips(doc);
  const form = sec.querySelector('.ip-tipform');
  if (form) {
    form.classList.add('it-row');
    const add = form.querySelector('button[type="submit"]');
    add.className = 'it-go';
    add.setAttribute('aria-label', 'Add this tip');
    add.innerHTML = IT_ARROW;
    sec.insertBefore(form, sec.querySelector('.ip-tips'));       // adding comes first, the list under it
  }
  panel.appendChild(sec);
  const foot = ipFootnote(doc);
  if (foot) panel.appendChild(foot);
}

/* ---------- the photo: no city buttons, a swipe changes the city; dots show where you are ---------- */

const _itPaintMedia = ipPaintMedia;
ipPaintMedia = function itPaintMedia() {
  _itPaintMedia();
  if (!itOn() || !ipUi.cap) return;
  // the photo keeps only the title and the dates under it: no "Itinerary" over it, no small city name, no counts
  const small = ipUi.cap.querySelector('small');
  if (small) small.remove();
  const factsLine = ipUi.cap.querySelector('.ip-facts');
  if (factsLine) factsLine.textContent = ipItem.from ? shortRange(ipItem.from, ipItem.to) : 'No dates yet';
  const chips = ipUi.cap.querySelector('.ip-cities');
  if (chips) chips.remove();
  const stops = ipItem.trip.stops;
  if (stops.length > 1 && !ipState.map) {
    const dots = ipNode('div', 'it-dots');
    stops.forEach((s, i) => {
      const dot = ipNode('button', '');
      dot.type = 'button';
      dot.setAttribute('aria-label', `Show ${itinTown(s.name)}`);
      dot.setAttribute('aria-pressed', String(i === ipState.stop));
      dot.addEventListener('click', () => itStopTo(i));
      dots.appendChild(dot);
    });
    // which picture this is: dots at the bottom right, level with the facts line under the title
    const facts = ipUi.cap.querySelector('.ip-facts');
    const row = ipNode('div', 'it-factrow');
    if (facts) { facts.replaceWith(row); row.appendChild(facts); } else ipUi.cap.appendChild(row);
    row.appendChild(dots);
  }
};

function itStopTo(i) {
  const stops = ipItem.trip.stops;
  const next = (i + stops.length) % stops.length;
  if (next === ipState.stop) return;
  ipState.stop = next;
  ipPaintMedia();
}

const _itBuild = ipBuild;
ipBuild = function itBuild(host) {
  _itBuild(host);
  const media = ipUi.media;
  if (!media) return;
  let start = null;
  media.addEventListener('touchstart', (e) => {
    if (!itOn() || ipState.map || e.touches.length !== 1 || e.target.closest('a, button, .ip-map')) { start = null; return; }
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });
  media.addEventListener('touchend', (e) => {
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) itStopTo(ipState.stop + (dx < 0 ? 1 : -1));
  });
};

/* The photo sits as close to the green banner as to the sides, over the header's cream edge: only while the page is at its top */
(function itTopWatch() {
  const check = () => {
    const y = Math.max(window.scrollY || 0, document.body.scrollTop || 0, (document.scrollingElement || document.documentElement).scrollTop || 0);
    document.documentElement.classList.toggle('it-top', y <= 2);
  };
  window.addEventListener('scroll', check, { passive: true, capture: true });
  window.addEventListener('hashchange', () => setTimeout(check, 50));
  check();
})();
