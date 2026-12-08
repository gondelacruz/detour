/* Detour: the itinerary page, under the days: where they sleep, tips, food and markets, transport, and the one line about AI
   (see workspace.js). Hotels and flights are what the person types or picks from a real search (workspace-find.js); Detour never makes one up. */

function ipSection(title, sub) {
  const sec = ipNode('section', 'ip-sec');
  sec.appendChild(el('h2', title));
  if (sub) sec.appendChild(ipNode('p', 'ip-sub', sub));
  return sec;
}

/* ---------- where they sleep ---------- */

// The kinds of place to sleep: a hotel, a rental (Airbnb and the like), friends or family, the person's own place, anything else
const IP_STAY_KINDS = [['hotel', 'Hotel', 'Name of the hotel'], ['rental', 'Airbnb or rental', 'A name for it, e.g. Airbnb in Jumeirah'],
  ['friend', 'Friends or family', 'Whose place, e.g. Natalie\'s flat'], ['home', 'My place', 'e.g. My apartment'], ['other', 'Something else', 'What it is, e.g. Camping in Wadi Rum']];

function ipHotelForm(doc, stopName) {
  const current = itinHotel(doc, stopName);
  let kind = (current && current.kind) || 'hotel';
  const form = ipNode('form', 'ip-form ip-hotelform');
  const kinds = ipNode('div', 'ip-staykinds');
  kinds.setAttribute('role', 'radiogroup');
  kinds.setAttribute('aria-label', 'Where you sleep');
  const name = el('input');
  name.type = 'text';
  name.maxLength = 80;
  name.value = current ? current.name : '';
  name.setAttribute('aria-label', `Where you stay in ${itinTown(stopName)}`);
  const paint = () => {
    kinds.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.kind === kind)));
    name.placeholder = IP_STAY_KINDS.find((k) => k[0] === kind)[2];
  };
  IP_STAY_KINDS.forEach(([key, label]) => {
    const b = ipNode('button', 'ip-staykind', label);
    b.type = 'button';
    b.dataset.kind = key;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { kind = key; paint(); name.focus(); });
    kinds.appendChild(b);
  });
  const address = el('input');
  address.type = 'text';
  address.maxLength = 120;
  address.value = current ? current.address : '';
  address.placeholder = 'Address or area (optional)';
  address.setAttribute('aria-label', 'Address or area');
  const link = el('input');
  link.type = 'url';
  link.maxLength = 400;
  link.value = current && current.link ? current.link : '';
  link.placeholder = 'Link to the listing or booking (optional)';
  link.setAttribute('aria-label', 'Link');
  const note = el('input');
  note.type = 'text';
  note.maxLength = 160;
  note.value = current && current.note ? current.note : '';
  note.placeholder = 'A note, e.g. key under the mat, check-in after 3 (optional)';
  note.setAttribute('aria-label', 'Note');
  const problem = ipNode('p', 'ip-problem');
  problem.hidden = true;
  const save = ipNode('button', 'ip-primary is-small', 'Save');
  save.type = 'submit';
  const cancel = ipNode('button', 'ip-ghost', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => { ipState.hotelEdit = null; ipRenderMain(); });
  form.append(kinds, name, address, link, note, problem, save, cancel);
  if (current) {
    const remove = ipNode('button', 'ip-textbtn is-remove', 'Remove');
    remove.type = 'button';
    remove.addEventListener('click', () => { ipState.hotelEdit = null; ipChange(itinSetHotel(doc, stopName, { name: '' })); });
    form.appendChild(remove);
  }
  paint();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!name.value.trim()) { name.focus(); return; }
    if (link.value.trim() && !itinCleanLink(link.value)) {
      problem.textContent = 'The link must be a full web address starting with https://';
      problem.hidden = false;
      link.focus();
      return;
    }
    ipState.hotelEdit = null;
    ipChange(itinSetHotel(doc, stopName, { kind, name: name.value, address: address.value, link: link.value, note: note.value, photo: current && current.kind !== 'friend' ? current.photo : null }));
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
      const kindLabel = hotel.kind && hotel.kind !== 'hotel' ? (IP_STAY_KINDS.find((k) => k[0] === hotel.kind) || [])[1] : '';
      mine.append(ipIcon(hotel.kind === 'friend' || hotel.kind === 'home' ? 'home' : 'bed'), ipNode('strong', '', hotel.name));
      if (kindLabel) mine.appendChild(ipNode('em', 'ip-staytag', kindLabel));
      if (hotel.address) mine.appendChild(ipNode('span', '', hotel.address));
      card.appendChild(mine);
      if (hotel.note) card.appendChild(ipNode('p', 'ip-sub ip-hotelnote', hotel.note));
      const row = ipNode('p', 'ip-links');
      if (hotel.link) row.appendChild(ipLinkOut(hotel.kind === 'rental' ? 'Open the listing' : 'Open the link', hotel.link));
      if (hotel.address || hotel.kind === 'hotel' || !hotel.kind) row.appendChild(ipLinkOut('Maps', itinMapsLink({ name: hotel.kind === 'hotel' || !hotel.kind ? hotel.name : '', area: hotel.address }, itinTown(stop.name))));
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
      const have = ipNode('button', 'ip-textbtn', 'I already have a place: hotel, Airbnb, friends…');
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

/* ---------- transport: flights, trains, boats, buses, cars ---------- */

// What each kind asks for: the words on the form, and an example of each
const IP_TRANSPORT_FORM = {
  plane: { code: ['Flight code', 'EK 924', 12], from: ['From', 'DXB', 3], to: ['To', 'CAI', 3], next: 'Lands the next day' },
  train: { code: ['Train number or name (optional)', 'Nile Express', 30], from: ['From', 'Cairo Ramses', 40], to: ['To', 'Luxor', 40], next: 'Arrives the next day' },
  boat: { code: ['Boat or line (optional)', 'Blue Star Ferries', 30], from: ['From', 'Piraeus', 40], to: ['To', 'Naxos', 40], next: 'Arrives the next day' },
  bus: { code: ['Bus company or number (optional)', 'FlixBus 1234', 30], from: ['From', 'Central bus station', 40], to: ['To', 'Old town', 40], next: 'Arrives the next day' },
  car: { code: ['Label (optional)', 'Rental car', 30], from: ['From', 'Airport', 40], to: ['To', 'Hotel', 40], next: 'Arrives the next day' },
  other: { code: ['Name (optional)', 'Night ferry', 30], from: ['From', 'Pier 4', 40], to: ['To', 'Island', 40], next: 'Arrives the next day' },
};

// The people on the trip, by name: the travellers saved with it, then "Traveller 2", "Traveller 3" up to its number of people
function ipTravellerNames() {
  const trip = ipItem && ipItem.trip;
  const named = ((trip && trip.travellers) || []).map((t) => (t && t.name ? String(t.name).trim() : '')).filter(Boolean);
  const out = [...new Set(named)];
  const count = Math.max(1, (ipItem && ipItem.people) || 1, out.length);
  for (let i = out.length; i < count; i += 1) out.push(`Traveller ${i + 1}`);
  return out;
}

// "Natalie, Hannah", or "" when everyone takes it
function ipWhoText(f) {
  return f.who && f.who.length ? f.who.join(', ') : '';
}

// Who takes this leg: Everyone (the default), or the people picked
function ipWhoPicker() {
  const names = ipTravellerNames();
  const wrap = ipNode('div', 'ip-who');
  if (names.length < 2) return null;
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'Who takes it');
  wrap.appendChild(ipNode('span', 'ip-who-label', 'Who'));
  const chips = ipNode('div', 'ip-who-chips');
  const buttons = [];
  const paint = () => buttons.forEach(([b, name]) => b.setAttribute('aria-pressed', String(name === null ? !ipState.transportWho.length : ipState.transportWho.includes(name))));
  [null].concat(names).forEach((name) => {
    const b = ipNode('button', 'ip-who-chip', name === null ? 'Everyone' : name);
    b.type = 'button';
    b.addEventListener('click', () => {
      if (name === null) ipState.transportWho = [];
      else {
        const picked = ipState.transportWho.includes(name) ? ipState.transportWho.filter((n) => n !== name) : ipState.transportWho.concat([name]);
        ipState.transportWho = picked.length === names.length ? [] : picked;
      }
      paint();
    });
    buttons.push([b, name]);
    chips.appendChild(b);
  });
  paint();
  wrap.appendChild(chips);
  return wrap;
}

function ipTransportCard(doc, f) {
  const card = ipNode('article', 'ip-flight');
  const mode = itinModeOf(f);
  const plane = mode === 'plane';
  const modeLabel = itinModeName(mode).replace(/^./, (c) => c.toUpperCase());
  const code = el('div');
  const airline = plane ? itinAirline(f.code) : '';
  code.append(ipNode('strong', '', f.code || modeLabel), ipNode('span', '', plane ? (airline || 'Airline not in Detour\'s list') : (f.code ? modeLabel : '')));
  const route = el('div');
  const line = ipNode('p', 'ip-route-line');
  const end = (place, time, plus) => {
    const part = ipNode('span');
    part.append(ipNode('b', '', place || '?'), document.createTextNode(time ? ` ${time}${plus ? ` +${plus}` : ''}` : ''));
    return part;
  };
  line.append(end(f.from, f.dep, 0), ipIcon(mode), end(f.to, f.arr, f.arr_days));
  const when = parseIso(f.date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const dayAt = doc.depart ? Math.round((parseIso(f.date) - parseIso(doc.depart)) / 86400000) : -1;
  const onTrip = dayAt >= 0 && dayAt < doc.days.length ? ` · on day ${dayAt + 1}` : '';
  route.append(line, ipNode('p', 'ip-flight-date', `${when}${onTrip}${ipWhoText(f) ? ` · ${ipWhoText(f)}` : ''}`));
  const remove = ipNode('button', 'ip-textbtn is-remove', 'Remove');
  remove.type = 'button';
  remove.setAttribute('aria-label', `Remove ${itinModeName(mode)} ${f.code || `${f.from} to ${f.to}`.trim()}`.trim());
  remove.addEventListener('click', () => ipChange(itinRemoveTransport(doc, f.id)));
  card.append(code, route, remove);
  return card;
}

function ipTransportForm(doc, dayIndex = null) {
  if (!Array.isArray(ipState.transportWho)) ipState.transportWho = [];
  const form = ipNode('form', 'ip-form ip-flightform');
  const mode = ITIN_MODES.some((m) => m[0] === ipState.transportMode) ? ipState.transportMode : 'plane';
  const words = IP_TRANSPORT_FORM[mode];
  const field = (label, attrs) => {
    const wrap = ipNode('label');
    const input = el('input');
    Object.assign(input, attrs);
    wrap.append(ipNode('span', '', label), input);
    form.appendChild(wrap);
    return input;
  };
  // What kind of journey it is comes first: the rest of the form follows from it
  const kindWrap = ipNode('label');
  const kind = el('select');
  kind.name = 'mode';
  ITIN_MODES.forEach(([value, label]) => {
    const option = el('option', label);
    option.value = value;
    option.selected = value === mode;
    kind.appendChild(option);
  });
  kind.addEventListener('change', () => { ipState.transportMode = kind.value; ipState.transportError = ''; ipRenderMain(); });
  kindWrap.append(ipNode('span', '', 'How'), kind);
  form.appendChild(kindWrap);
  const dayDate = dayIndex !== null && itinDayDate(doc, dayIndex) ? isoDay(itinDayDate(doc, dayIndex)) : '';
  const lastDay = dayDate || (doc.flights.length ? doc.flights[doc.flights.length - 1].date : (doc.depart || ''));
  const code = field(words.code[0], { type: 'text', placeholder: words.code[1], maxLength: words.code[2], name: 'code' });
  const date = field('Date', { type: 'date', value: lastDay, name: 'date' });
  const from = field(words.from[0], { type: 'text', placeholder: words.from[1], maxLength: words.from[2], name: 'from' });
  const to = field(words.to[0], { type: 'text', placeholder: words.to[1], maxLength: words.to[2], name: 'to' });
  const dep = field('Departs', { type: 'time', name: 'dep' });
  const arr = field('Arrives', { type: 'time', name: 'arr' });
  const who = ipWhoPicker();
  if (who) form.appendChild(who);
  const nextDay = ipNode('label', 'ip-check');
  const box = el('input');
  box.type = 'checkbox';
  nextDay.append(box, ipNode('span', '', words.next));
  form.appendChild(nextDay);
  if (ipState.transportError) {
    const problem = ipNode('p', 'ip-problem', ipState.transportError);
    problem.setAttribute('role', 'alert');
    form.appendChild(problem);
  }
  const add = ipNode('button', 'ip-primary is-small', `Add ${itinModeName(mode)}`);
  add.type = 'submit';
  const cancel = ipNode('button', 'ip-ghost', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => { Object.assign(ipState, { transportForm: false, transportError: '', transportMode: 'plane', transportWho: [] }); ipRenderMain(); });
  form.append(add, cancel);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const made = itinAddTransport(doc, { mode, code: code.value, date: date.value, from: from.value, to: to.value, dep: dep.value, arr: arr.value, arr_days: box.checked ? 1 : 0, who: ipState.transportWho });
    if (made.error) { ipState.transportError = made.error; ipRenderMain(); return; }
    Object.assign(ipState, { transportForm: false, transportError: '', transportMode: 'plane', transportWho: [] });
    ipChange(made.doc);
  });
  return form;
}

function ipTransport(doc) {
  const sec = ipSection('Transport', 'How you get between places: a flight by its code, or a train, boat, bus or car by hand. It shows on its day above. Detour cannot look any of it up yet, so the places and times are the ones you type from your booking.');
  if (doc.flights.length) {
    const list = ipNode('div', 'ip-flights');
    doc.flights.forEach((f) => list.appendChild(ipTransportCard(doc, f)));
    sec.appendChild(list);
  } else if (ipState.transportForm !== true) {
    sec.appendChild(ipNode('p', 'ip-nothing', 'No transport added yet.'));
  }
  if (ipState.transportForm === true) {
    sec.appendChild(ipTransportForm(doc));
  } else if (doc.flights.length < ITIN_MAX_TRANSPORT) {
    const add = ipNode('button', 'ip-plus is-slim');
    add.type = 'button';
    add.append(ipNode('b', '', '+'), el('span', 'Add transport'));
    add.addEventListener('click', () => { ipState.transportForm = true; ipRenderMain(); });
    sec.appendChild(add);
  }
  return sec;
}

// The one line about AI: places and tips marked AI came from an AI-written city guide
function ipFootnote(doc) {
  if (!((doc.guide && doc.guide.ai) || []).length && !doc.tips.some((t) => t.ai)) return null;
  return ipNode('p', 'ip-foot', 'Places and tips marked AI were suggested by an AI model and have not been checked by a person. Check that a place is open before you plan around it.');
}
