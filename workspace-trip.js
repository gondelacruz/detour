/* Detour: the itinerary page, under the days: where they sleep, tips, food and markets, flights, and the one line about AI
   (see workspace.js). Hotels and flights are what the person types or picks from a real search (workspace-find.js); Detour never makes one up. */

function ipSection(title, sub) {
  const sec = ipNode('section', 'ip-sec');
  sec.appendChild(el('h2', title));
  if (sub) sec.appendChild(ipNode('p', 'ip-sub', sub));
  return sec;
}

/* ---------- where they sleep ---------- */

function ipHotelForm(doc, stopName) {
  const current = itinHotel(doc, stopName);
  const form = ipNode('form', 'ip-form ip-hotelform');
  const name = el('input');
  name.type = 'text';
  name.maxLength = 80;
  name.value = current ? current.name : '';
  name.placeholder = 'Name of the hotel or place';
  name.setAttribute('aria-label', `Where you stay in ${itinTown(stopName)}`);
  const address = el('input');
  address.type = 'text';
  address.maxLength = 120;
  address.value = current ? current.address : '';
  address.placeholder = 'Address or area (optional)';
  address.setAttribute('aria-label', 'Address or area');
  const save = ipNode('button', 'ip-primary is-small', 'Save');
  save.type = 'submit';
  const cancel = ipNode('button', 'ip-ghost', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => { ipState.hotelEdit = null; ipRenderMain(); });
  form.append(name, address, save, cancel);
  if (current) {
    const remove = ipNode('button', 'ip-textbtn is-remove', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () => { ipState.hotelEdit = null; ipChange(itinSetHotel(doc, stopName, { name: '' })); });
    form.appendChild(remove);
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!name.value.trim()) { name.focus(); return; }
    ipState.hotelEdit = null;
    ipChange(itinSetHotel(doc, stopName, { name: name.value, address: address.value }));
  });
  return form;
}

// The picture of a hotel that was chosen from a search (Google's own picture server; nothing is stored here but its address)
function ipHotelPhoto(hotel) {
  const img = el('img');
  img.className = 'ip-hotelphoto';
  img.src = itinCleanPhoto(hotel.photo);
  img.alt = hotel.name;
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error', () => img.remove());
  return img;
}

function ipHotels(doc) {
  const sec = ipSection('Where you sleep', 'Add the hotel you have, find one with real prices, or open a search for an area the city guide suggests.');
  const adults = Math.max(1, Math.min(9, ipItem.people || 1));
  const short = (iso) => parseIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const cards = ipNode('div', 'ip-hotels');
  itinStayDates(doc).forEach((stop) => {
    if (stop.nights < 1 && doc.stops.length > 1) return;
    const card = ipNode('article', 'ip-hotel');
    const head = ipNode('header');
    head.appendChild(el('h3', itinTown(stop.name)));
    const bits = [`${stop.nights} ${stop.nights === 1 ? 'night' : 'nights'}`];
    if (stop.checkin) bits.push(`${short(stop.checkin)} – ${short(stop.checkout)}`);
    head.appendChild(ipNode('span', '', bits.join(' · ')));
    card.appendChild(head);

    const hotel = itinHotel(doc, stop.name);
    const editing = ipState.hotelEdit === stop.name;
    if (hotel && !editing) {
      const mine = ipNode('div', 'ip-mine');
      if (itinCleanPhoto(hotel.photo)) card.appendChild(ipHotelPhoto(hotel));
      mine.append(ipIcon('bed'), ipNode('strong', '', hotel.name));
      if (hotel.address) mine.appendChild(ipNode('span', '', hotel.address));
      card.appendChild(mine);
      if (hotel.note) card.appendChild(ipNode('p', 'ip-sub ip-hotelnote', hotel.note));
      const row = ipNode('p', 'ip-links');
      row.appendChild(ipLinkOut('Maps', itinMapsLink({ name: hotel.name, area: hotel.address }, itinTown(stop.name))));
      const change = ipNode('button', 'ip-textbtn', 'Change');
      change.type = 'button';
      change.addEventListener('click', () => { ipState.hotelEdit = stop.name; ipRenderMain(); });
      row.appendChild(change);
      card.appendChild(row);
    } else if (editing) {
      card.appendChild(ipHotelForm(doc, stop.name));
    } else {
      const searchParams = (area) => {
        const p = { city: stop.name, adults };
        if (area) p.area = area;
        if (stop.checkin) Object.assign(p, { checkin: stop.checkin, checkout: stop.checkout });
        return p;
      };
      const areas = doc.stay.filter((s) => s.stop === stop.name);
      const list = ipNode('ul', 'ip-areas');
      areas.forEach((a) => {
        const li = el('li');
        const text = ipNode('span');
        text.append(ipNode('strong', '', a.area), ipNode('em', '', a.why || ''));
        li.append(text, bookingButton('Search hotels', 'stay', () => searchParams(a.area), 'book-link ip-book'));
        list.appendChild(li);
      });
      const any = el('li');
      any.append(ipNode('span', '', ''), bookingButton(`Search all of ${itinTown(stop.name)}`, 'stay', () => searchParams(null), 'book-link ip-book'));
      any.firstChild.append(ipNode('strong', '', areas.length ? 'Anywhere in town' : 'No areas suggested yet'));
      list.appendChild(any);
      card.appendChild(list);
      const have = ipNode('button', 'ip-textbtn', 'I already have a hotel here');
      have.type = 'button';
      have.addEventListener('click', () => { ipState.hotelEdit = stop.name; ipRenderMain(); });
      card.appendChild(have);
    }
    if (!editing) card.appendChild(ipFindHotels(doc, stop));
    cards.appendChild(card);
  });
  sec.appendChild(cards);
  return sec;
}

/* ---------- tips and food ---------- */

function ipStopPicker(doc) {
  const stops = doc.stops.filter((s) => s.nights > 0 || doc.stops.length === 1);
  const pick = el('select');
  pick.setAttribute('aria-label', 'Which city');
  (stops.length ? stops : doc.stops).forEach((s) => { const o = el('option', itinTown(s.name)); o.value = s.name; pick.appendChild(o); });
  pick.hidden = pick.options.length < 2;
  return pick;
}

function ipTips(doc) {
  const sec = ipSection('Good to know');
  if (doc.tips.length) {
    const list = ipNode('ul', 'ip-tips');
    doc.tips.forEach((t, k) => {
      const li = el('li');
      const side = ipNode('span', 'ip-tip-side');
      if (t.ai) {
        const badge = ipNode('span', 'ip-ai', 'AI');
        badge.title = 'Written by an AI model and not checked by a person.';
        side.appendChild(badge);
      }
      const gone = ipNode('button', 'ip-textbtn is-remove', 'Remove');
      gone.type = 'button';
      gone.setAttribute('aria-label', `Remove this tip: ${t.text.slice(0, 40)}`);
      gone.addEventListener('click', () => ipChange(itinRemoveTip(doc, k)));
      side.appendChild(gone);
      li.append(ipNode('strong', '', itinTown(t.stop)), ipNode('span', 'ip-tip-text', t.text), side);
      list.appendChild(li);
    });
    sec.appendChild(list);
  }
  if (doc.tips.length < ITIN_MAX_TIPS) {
    const form = ipNode('form', 'ip-form ip-addform ip-tipform');
    const pick = ipStopPicker(doc);
    const text = el('input');
    text.type = 'text';
    text.maxLength = 260;
    text.placeholder = 'Add your own tip';
    text.setAttribute('aria-label', 'Add your own tip');
    const add = ipNode('button', 'ip-primary is-small', 'Add');
    add.type = 'submit';
    form.append(pick, text, add);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const next = itinAddTip(doc, pick.value, text.value);
      if (!next) { text.focus(); return; }
      ipChange(next);
    });
    sec.appendChild(form);
  }
  return sec;
}

// The guide's food and markets, with the day each one is planned for (if any); each opens in Google Maps. The person can add their own.
function ipFood(doc) {
  const rows = [];
  const seen = new Set();
  const planned = new Map();
  doc.days.forEach((d, i) => d.items.forEach((it) => { if (!planned.has(it.name.toLowerCase())) planned.set(it.name.toLowerCase(), i); }));
  const take = (it, stop, inPool) => {
    const key = it.name.toLowerCase();
    if (seen.has(key) || (it.kind !== 'food' && it.kind !== 'market')) return;
    seen.add(key);
    rows.push({ it, stop, day: planned.has(key) ? planned.get(key) : null, inPool });
  };
  doc.days.forEach((d) => d.items.forEach((it) => take(it, d.stop, false)));
  Object.keys(doc.pool).forEach((stop) => doc.pool[stop].forEach((it) => take(it, stop, true)));
  const sec = ipSection('Food and markets', 'From the city guides and what you add. Each opens in Google Maps.');
  if (rows.length) {
    const list = ipNode('ul', 'ip-food');
    rows.slice(0, 24).forEach(({ it, stop, day, inPool }) => {
      const li = el('li');
      li.append(ipLinkOut(it.name, itinMapsLink(it, itinTown(stop))), ipNode('small', '', [it.area, day === null ? '' : `Day ${day + 1}`].filter(Boolean).join(' · ')));
      if (inPool && day === null) {
        const gone = ipNode('button', 'ip-x');
        gone.type = 'button';
        gone.setAttribute('aria-label', `Take ${it.name} off the list`);
        gone.appendChild(ipIcon('close'));
        gone.addEventListener('click', () => ipChange(itinRemoveFood(doc, stop, it.name)));
        li.appendChild(gone);
      }
      list.appendChild(li);
    });
    sec.appendChild(list);
  }
  const form = ipNode('form', 'ip-form ip-addform ip-foodform');
  const pick = ipStopPicker(doc);
  const name = el('input');
  name.type = 'text';
  name.maxLength = 80;
  name.placeholder = 'A place to eat or a market';
  name.setAttribute('aria-label', 'A place to eat or a market');
  const kind = el('select');
  kind.setAttribute('aria-label', 'Food or market');
  [['food', 'Food'], ['market', 'Market']].forEach(([v, t]) => { const o = el('option', t); o.value = v; kind.appendChild(o); });
  const add = ipNode('button', 'ip-primary is-small', 'Add');
  add.type = 'submit';
  form.append(pick, name, kind, add);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const next = itinAddFood(doc, pick.value, name.value, kind.value);
    if (!next) { name.focus(); return; }
    ipChange(next);
  });
  sec.appendChild(form);
  sec.appendChild(ipFindFood(doc));
  return sec;
}

/* ---------- flights ---------- */

function ipFlightCard(doc, f) {
  const card = ipNode('article', 'ip-flight');
  const code = el('div');
  const airline = itinAirline(f.code);
  code.append(ipNode('strong', '', f.code), ipNode('span', '', airline || 'Airline not in Detour\'s list'));
  const route = el('div');
  const line = ipNode('p', 'ip-route-line');
  const end = (airport, time, plus) => {
    const part = ipNode('span');
    part.append(ipNode('b', '', airport || '?'), document.createTextNode(time ? ` ${time}${plus ? ` +${plus}` : ''}` : ''));
    return part;
  };
  line.append(end(f.from, f.dep, 0), ipIcon('plane'), end(f.to, f.arr, f.arr_days));
  const when = parseIso(f.date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const dayAt = doc.depart ? Math.round((parseIso(f.date) - parseIso(doc.depart)) / 86400000) : -1;
  const onTrip = dayAt >= 0 && dayAt < doc.days.length ? ` · on day ${dayAt + 1}` : '';
  route.append(line, ipNode('p', 'ip-flight-date', `${when}${onTrip}`));
  const remove = ipNode('button', 'ip-textbtn is-remove', 'Remove');
  remove.type = 'button';
  remove.setAttribute('aria-label', `Remove flight ${f.code}`);
  remove.addEventListener('click', () => ipChange(itinRemoveFlight(doc, f.id)));
  card.append(code, route, remove);
  return card;
}

function ipFlightForm(doc) {
  const form = ipNode('form', 'ip-form ip-flightform');
  const field = (label, attrs) => {
    const wrap = ipNode('label');
    const input = el('input');
    Object.assign(input, attrs);
    wrap.append(ipNode('span', '', label), input);
    form.appendChild(wrap);
    return input;
  };
  const lastDay = doc.flights.length ? doc.flights[doc.flights.length - 1].date : (doc.depart || '');
  const code = field('Flight code', { type: 'text', placeholder: 'EK 924', maxLength: 12, name: 'code' });
  const date = field('Date', { type: 'date', value: lastDay, name: 'date' });
  const from = field('From', { type: 'text', placeholder: 'DXB', maxLength: 3, name: 'from' });
  const to = field('To', { type: 'text', placeholder: 'CAI', maxLength: 3, name: 'to' });
  const dep = field('Departs', { type: 'time', name: 'dep' });
  const arr = field('Arrives', { type: 'time', name: 'arr' });
  const nextDay = ipNode('label', 'ip-check');
  const box = el('input');
  box.type = 'checkbox';
  nextDay.append(box, ipNode('span', '', 'Lands the next day'));
  form.appendChild(nextDay);
  if (ipState.flightError) {
    const problem = ipNode('p', 'ip-problem', ipState.flightError);
    problem.setAttribute('role', 'alert');
    form.appendChild(problem);
  }
  const add = ipNode('button', 'ip-primary is-small', 'Add flight');
  add.type = 'submit';
  const cancel = ipNode('button', 'ip-ghost', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => { ipState.flightForm = false; ipState.flightError = ''; ipRenderMain(); });
  form.append(add, cancel);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const made = itinAddFlight(doc, { code: code.value, date: date.value, from: from.value, to: to.value, dep: dep.value, arr: arr.value, arr_days: box.checked ? 1 : 0 });
    if (made.error) { ipState.flightError = made.error; ipRenderMain(); return; }
    Object.assign(ipState, { flightForm: false, flightError: '' });
    ipChange(made.doc);
  });
  return form;
}

function ipFlights(doc) {
  const sec = ipSection('Flights', 'Add a flight by its code and it shows on its day above. Detour cannot look flights up yet, so the airports and times are the ones you type from your booking.');
  if (doc.flights.length) {
    const list = ipNode('div', 'ip-flights');
    doc.flights.forEach((f) => list.appendChild(ipFlightCard(doc, f)));
    sec.appendChild(list);
  } else if (!ipState.flightForm) {
    sec.appendChild(ipNode('p', 'ip-nothing', 'No flights added yet.'));
  }
  if (ipState.flightForm) {
    sec.appendChild(ipFlightForm(doc));
  } else if (doc.flights.length < ITIN_MAX_FLIGHTS) {
    const add = ipNode('button', 'ip-plus is-slim');
    add.type = 'button';
    add.append(ipNode('b', '', '+'), el('span', 'Add a flight'));
    add.addEventListener('click', () => { ipState.flightForm = true; ipRenderMain(); });
    sec.appendChild(add);
  }
  return sec;
}

// The one line about AI: places and tips marked AI came from an AI-written city guide
function ipFootnote(doc) {
  if (!doc.guide.ai.length && !doc.tips.some((t) => t.ai)) return null;
  return ipNode('p', 'ip-foot', 'Places and tips marked AI were suggested by an AI model and have not been checked by a person. Check that a place is open before you plan around it.');
}
