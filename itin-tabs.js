/* Detour: the itinerary page on a phone, in tabs.

   Under the photo a row of tabs splits the trip: Schedule (the days), Stay (where they sleep, one small card a city), Transport
   (journeys, documents and codes), What to do (where to eat, sights, coffee) and Tips. The photo changes city with a swipe, and the
   page has no stage bar and no AI buttons of its own: the AI bar is always at the bottom.

   It reuses the page's own parts (workspace-*.js) and only arranges them; on a laptop nothing changes. */

const IT_PHONE = window.matchMedia('(max-width: 760px)');
const IT_TABS = [['info', 'Info'], ['schedule', 'Schedule'], ['stay', 'Stay'], ['transport', 'Transport'], ['todo', 'What to do'], ['tips', 'Tips']];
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
  if (!itOn()) { _itOverview(main, doc); return; }
  main.classList.add('it-main');
  main.appendChild(itTabBar());
  const tab = ipState.tab || 'info';
  const panel = ipNode('div', `it-panel it-p-${tab}`);
  main.appendChild(panel);                    // in the page first: the documents section draws itself only once it is shown
  if (tab === 'schedule') itSchedule(panel, doc);
  else if (tab === 'stay') itStay(panel, doc);
  else if (tab === 'transport') itTransport(panel, doc);
  else if (tab === 'todo') itTodo(panel, doc);
  else if (tab === 'info') itInfo(panel, doc);
  else itTips(panel, doc);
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
  if (actions.children.length) sum.appendChild(actions);
  panel.appendChild(sum);

  // What is left to do for this trip, the most urgent first
  panel.appendChild(itTodoCard(item, doc));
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
        list.push({ key: `stay:${item.id}:${stop.name}`, title: `Find where to sleep in ${town}`, sub: `${stop.nights} ${stop.nights === 1 ? 'night' : 'nights'}`, action: 'Stay', run: () => { ipState.tab = 'stay'; ipRenderMain(); }, score: (days !== null ? days : 40) + 14 });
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
  if (typeof ipWallet === 'function') {
    panel.appendChild(ipWallet(doc));
    if (typeof walletDraw === 'function') walletDraw(doc);      // it draws only once it is in the page
  }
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
