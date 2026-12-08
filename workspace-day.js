/* Detour: the itinerary page, one day opened (see workspace.js). A timeline of numbered places that match the pins on the map;
   each place can be dragged up or down by its grip, has an optional exact time (a reservation) and can be edited by hand;
   "Edit day" shows the tools for moving and removing; + Add breakfast / lunch / dinner and the + button add a place from the
   restaurant search, the city's guide or one typed in. */

function ipDayView(main, doc, index) {
  const day = doc.days[index];
  const wrap = ipNode('div', 'ip-dayview');

  const bar = ipNode('div', 'ip-daybar');
  const all = ipNode('button', 'ip-ghost');
  all.type = 'button';
  all.append(ipIcon('back'), document.createTextNode('All days'));
  all.addEventListener('click', () => ipGo('overview'));
  const nav = ipNode('div', 'ip-actions');
  const step = (label, icon, to) => {
    const b = ipNode('button', 'ip-round');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.disabled = to < 0 || to >= doc.days.length;
    b.appendChild(ipIcon(icon));
    b.addEventListener('click', () => ipGo(to));
    return b;
  };
  const edit = ipNode('button', 'ip-ghost');
  edit.type = 'button';
  edit.setAttribute('aria-pressed', String(ipState.edit));
  edit.append(ipIcon('edit'), document.createTextNode(ipState.edit ? 'Done' : 'Edit day'));
  edit.addEventListener('click', () => { ipState.edit = !ipState.edit; ipRenderMain(); });
  const ask = ipNode('button', 'ip-ghost ip-askai');
  ask.type = 'button';
  ask.append(ipIcon('spark'), document.createTextNode('Ask AI'));
  ask.addEventListener('click', ipAskAi);
  nav.append(step('Previous day', 'left', index - 1), step('Next day', 'right', index + 1), ask, edit);
  bar.append(all, nav);
  wrap.appendChild(bar);

  const head = ipNode('header', 'ip-dayhead');
  const hours = day.items.filter(ITIN_REAL).reduce((sum, i) => sum + (i.hours || 0), 0);
  const places = day.items.filter(ITIN_REAL).length;
  const sum = ipNode('p', 'ip-sum', `${places} ${places === 1 ? 'place' : 'places'}${hours ? ` · about ${hours} h` : ''}`);
  const route = itinDayRouteLink(doc, index);
  if (route) { sum.appendChild(document.createTextNode(' · ')); sum.appendChild(ipLinkOut('Day in Google Maps', route)); }
  const when = ipNode('div');
  when.append(ipNode('p', 'ip-date', [ipDateText(doc, index, true), itinTown(day.stop)].filter(Boolean).join(' · ')), el('h2', day.title), sum);
  head.append(ipNode('span', 'ip-bignum', String(index + 1).padStart(2, '0')), when);
  wrap.appendChild(head);

  const flights = itinTransportOn(doc, index);
  if (flights.length) {
    const box = ipNode('div', 'ip-flightday');
    flights.forEach((f) => box.appendChild(ipTransportLine(f)));
    wrap.appendChild(box);
  }

  if (ipState.undo) {
    const undo = ipNode('div', 'ip-undo');
    undo.setAttribute('role', 'status');
    undo.appendChild(el('span', ipState.undo.text));
    const back = el('button', 'Undo');
    back.type = 'button';
    back.addEventListener('click', () => {
      const saved = ipState.undo.doc;
      ipState.undo = null;
      itinPut(saved, ipItem.sample || itinMemory.has(saved.id));
      ipRenderMain();
      ipPaintMedia();
      if (ipState.map) ipDrawPins(false);
    });
    undo.appendChild(back);
    wrap.appendChild(undo);
  }

  const line = ipNode('ol', 'ip-line');
  if (!day.items.length) line.appendChild(ipNode('li', 'ip-none', 'Nothing planned for this day yet.'));
  // the empty meals are slots in the timeline, each where that meal would go (breakfast first, lunch after the morning, dinner in the evening)
  const slots = ITIN_MEALS.filter((m) => !day.items.some((i) => i.meal === m)).map((m) => ({ meal: m, at: itinMealSlot(day, m) }));
  const slotsAt = (k) => slots.filter((s) => s.at === k).forEach((s) => line.appendChild(ipMealSlot(doc, index, s.meal)));
  // the first and the last day have a slot for the way there and back
  const first = index === 0;
  const last = index === doc.days.length - 1 && !first;
  const roomForLeg = doc.flights.length < ITIN_MAX_TRANSPORT;
  if (first && roomForLeg) line.appendChild(ipTransportSlot(doc, index, 'Add transport there'));
  let number = 0;
  day.items.forEach((it, pos) => {
    slotsAt(pos);
    if (!ITIN_NO_PIN.includes(it.kind)) number += 1;
    line.appendChild(ipItemRow(doc, index, it, pos, day.items.length, ITIN_NO_PIN.includes(it.kind) ? 0 : number));
  });
  slotsAt(day.items.length);
  if (last && roomForLeg) line.appendChild(ipTransportSlot(doc, index, 'Add transport home'));
  if (index < doc.days.length - 1) line.appendChild(ipNightRow(doc, day.stop));
  wrap.appendChild(line);

  const add = ipNode('button', 'ip-plus');
  add.type = 'button';
  add.setAttribute('aria-expanded', String(ipState.adding === index));
  add.append(ipNode('b', '', ipState.adding === index ? '−' : '+'), el('span', ipState.adding === index ? 'Close' : 'Add something to this day'));
  add.addEventListener('click', () => { ipState.adding = ipState.adding === index ? null : index; ipState.addMeal = null; ipRenderMain(); });
  wrap.appendChild(add);
  if (ipState.adding === index) wrap.appendChild(ipAddPanel(doc, index));
  main.appendChild(wrap);
}

// The end of a day: where they sleep, with a way to type it in
function ipNightRow(doc, stopName) {
  const li = ipNode('li', 'ip-it ip-night');
  li.appendChild(ipNode('span', 'ip-dot is-night'));
  li.lastChild.appendChild(ipIcon('bed'));
  const card = ipNode('div', 'ip-card');
  const hotel = itinHotel(doc, stopName);
  card.appendChild(ipNode('p', 'ip-when', `Tonight in ${itinTown(stopName)}`));
  if (hotel) {
    if (itinCleanPhoto(hotel.photo)) card.appendChild(ipHotelPhoto(hotel));
    card.appendChild(el('h3', hotel.name));
    if (hotel.address) card.appendChild(ipNode('p', 'ip-meta', hotel.address));
    card.appendChild(ipLinkOut('Maps', itinMapsLink({ name: hotel.name, area: hotel.address }, itinTown(stopName))));
  } else {
    card.appendChild(ipNode('p', 'ip-note', 'No hotel added yet. Add yours here, or look at the areas to stay on the overview.'));
  }
  const toggle = ipNode('button', 'ip-textbtn', hotel ? 'Change' : 'Add your hotel');
  toggle.type = 'button';
  toggle.addEventListener('click', () => { ipState.hotelEdit = ipState.hotelEdit === stopName ? null : stopName; ipRenderMain(); });
  const find = ipNode('button', 'ip-textbtn', 'Find hotels with prices');
  find.type = 'button';
  find.addEventListener('click', () => ipHotelOpen(stopName, ''));
  const actions = ipNode('div', 'ip-night-actions');
  actions.append(toggle, find);
  card.appendChild(actions);
  if (ipState.hotelEdit === stopName) card.appendChild(ipHotelForm(doc, stopName));
  li.appendChild(card);
  return li;
}

// "Lunch · 11:45", "Dinner · Evening", or just the part of the day
function ipWhenText(it) {
  const meal = it.meal ? it.meal.charAt(0).toUpperCase() + it.meal.slice(1) : '';
  return [meal, it.time || it.when].filter(Boolean).join(' · ');
}

function ipItemRow(doc, dayIndex, it, pos, total, number) {
  const li = ipNode('li', `ip-it ws-k-${it.kind}${ITIN_REAL(it) ? '' : ' is-quiet'}`);
  li.dataset.id = it.id;
  const dot = ipNode('span', 'ip-dot', number ? String(number) : '');
  li.appendChild(dot);
  const card = ipNode('div', 'ip-card');
  const when = ipNode('p', 'ip-when', ipWhenText(it));
  if (it.ai) {
    const badge = ipNode('span', 'ip-ai', 'AI');
    badge.title = 'Suggested by an AI model and not checked by a person. Check opening times before you go.';
    when.appendChild(badge);
  }
  const nameRow = ipNode('div', 'ip-name-row');
  const pencil = ipNode('button', 'ip-pencil');
  pencil.type = 'button';
  pencil.setAttribute('aria-label', `Edit ${it.name}`);
  pencil.setAttribute('aria-expanded', String(ipState.editing === it.id));
  pencil.title = 'Edit this, or ask the AI to change it';
  pencil.appendChild(ipIcon('edit'));
  pencil.addEventListener('click', () => { ipState.editing = ipState.editing === it.id ? null : it.id; ipRenderMain(); });
  nameRow.append(el('h3', it.name), pencil);
  if (total > 1 || !it.meal) nameRow.appendChild(ipGrip(doc, dayIndex, it, pos, total));
  card.append(when, nameRow);
  const meta = [it.area, it.hours ? `about ${it.hours} h` : '', ITIN_REAL(it) ? (IP_KIND[it.kind] || '') : ''].filter(Boolean).join(' · ');
  if (meta) card.appendChild(ipNode('p', 'ip-meta', meta));
  if (it.note) card.appendChild(ipNode('p', 'ip-note', it.note));
  const town = itinTown(doc.days[dayIndex].stop);
  if (ITIN_REAL(it)) {
    const links = ipNode('p', 'ip-links');
    links.appendChild(ipLinkOut('Maps', itinMapsLink(it, town)));
    if (ITIN_TICKET_KINDS.includes(it.kind)) links.appendChild(ipLinkOut('Tickets', itinTicketsLink(it, town), 'A web search. Detour does not sell tickets yet.'));
    card.appendChild(links);
  }
  if (ipState.editing === it.id) card.appendChild(ipItemEditor(doc, dayIndex, it));
  if (ipState.edit) card.appendChild(ipTools(doc, dayIndex, it, pos, total));
  li.appendChild(card);
  if (typeof ipPeekWire === 'function') ipPeekWire(li, it, town, true);          // pointing at it, or pressing it, shows its pictures at the side
  return li;
}

// The pencil: change what is written about one place by hand, or hand it to the AI
function ipItemEditor(doc, dayIndex, it) {
  const form = ipNode('form', 'ip-form ip-itemedit');
  const field = (label, control) => {
    const wrap = ipNode('label');
    wrap.append(ipNode('span', '', label), control);
    form.appendChild(wrap);
    return control;
  };
  const input = (value, max, attrs = {}) => Object.assign(el('input'), { type: 'text', maxLength: max, value: value || '' }, attrs);
  const name = field('Name', input(it.name, 80, { name: 'name' }));
  const when = el('select');
  when.name = 'when';
  ITIN_WHENS.forEach((w) => { const o = el('option', w); o.value = w; o.selected = w === it.when; when.appendChild(o); });
  field('Part of the day', when);
  const area = field('Area', input(it.area, 60, { name: 'area' }));
  const hours = field('Hours', Object.assign(el('input'), { type: 'number', min: 0, max: 12, step: 1, value: String(it.hours || 0), name: 'hours' }));
  const time = field('Exact time (optional)', Object.assign(el('input'), { type: 'time', value: it.time || '', name: 'time' }));
  when.addEventListener('change', () => { if (time.value && itinPartOfTime(time.value) !== when.value) time.value = ''; });
  time.addEventListener('change', () => { if (time.value) when.value = itinPartOfTime(time.value); });
  const note = field('Note', input(it.note, 240, { name: 'note' }));
  note.parentNode.classList.add('is-wide');
  const link = field('Google Maps link (optional)', input(it.url, 300, { name: 'url', placeholder: 'https://maps.app.goo.gl/…' }));
  link.parentNode.classList.add('is-wide');
  const problem = ipNode('p', 'ip-problem');
  problem.hidden = true;
  const save = ipNode('button', 'ip-primary is-small', 'Save');
  save.type = 'submit';
  const cancel = ipNode('button', 'ip-ghost', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => { ipState.editing = null; ipRenderMain(); });
  const ask = ipNode('button', 'ip-ghost ip-askai');
  ask.type = 'button';
  ask.append(ipIcon('spark'), document.createTextNode('Ask the AI instead'));
  ask.addEventListener('click', () => { ipState.editing = null; ipRenderMain(); ipAskAi(`About "${it.name}": `); });
  const row = ipNode('div', 'ip-itemedit-actions');
  row.append(save, cancel, ask);
  form.append(problem, row);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (link.value.trim() && !itinCleanUrl(link.value)) {
      problem.textContent = 'That is not a Google Maps link. Copy it from Google Maps (Share, then Copy link), or leave it empty.';
      problem.hidden = false;
      link.focus();
      return;
    }
    const next = itinEditItem(doc, dayIndex, it.id, { name: name.value, when: when.value, area: area.value, hours: hours.value, note: note.value, time: time.value, url: link.value });
    if (!next) { name.focus(); return; }
    ipState.editing = null;
    ipChange(next, `Changed ${itinPlain(name.value, 80)}.`, doc);
  });
  return form;
}


function ipTools(doc, dayIndex, it, pos, total) {
  const tools = ipNode('div', 'ip-tools');
  const small = (label, text, onClick, disabled = false) => {
    const b = ipNode('button', '', text);
    b.type = 'button';
    b.dataset.act = label.toLowerCase().replace(/\s+/g, '-');
    b.setAttribute('aria-label', `${label}: ${it.name}`);
    b.disabled = disabled;
    b.addEventListener('click', onClick);
    return b;
  };
  tools.append(
    small('Move up', '↑', () => ipChange(itinMoveItem(doc, dayIndex, it.id, -1)), pos === 0),
    small('Move down', '↓', () => ipChange(itinMoveItem(doc, dayIndex, it.id, 1)), pos === total - 1),
  );
  const when = el('select');
  when.setAttribute('aria-label', `Part of the day: ${it.name}`);
  ITIN_WHENS.forEach((w) => { const o = el('option', w); o.value = w; o.selected = w === it.when; when.appendChild(o); });
  when.addEventListener('change', () => ipChange(itinSetWhen(doc, dayIndex, it.id, when.value)));
  tools.appendChild(when);
  if (doc.days.length > 1) {
    const move = el('select');
    move.setAttribute('aria-label', `Move to another day: ${it.name}`);
    const first = el('option', 'Move to…');
    first.value = '';
    move.appendChild(first);
    doc.days.forEach((d, n) => {
      if (n === dayIndex) return;
      const o = el('option', `Day ${n + 1}${ipDateText(doc, n) ? ` · ${ipDateText(doc, n)}` : ''}`);
      o.value = String(n);
      o.disabled = d.items.length >= ITIN_MAX_ITEMS;
      move.appendChild(o);
    });
    move.addEventListener('change', () => {
      if (move.value === '') return;
      ipChange(itinMoveToDay(doc, dayIndex, it.id, Number(move.value)), `Moved ${it.name} to day ${Number(move.value) + 1}.`, doc);
    });
    tools.appendChild(move);
  }
  const remove = small('Remove', 'Remove', () => ipChange(itinRemoveItem(doc, dayIndex, it.id), `Removed ${it.name}.`, doc));
  remove.classList.add('is-remove');
  tools.appendChild(remove);
  return tools;
}

function ipAddPanel(doc, dayIndex) {
  const day = doc.days[dayIndex];
  const panel = ipNode('div', 'ip-add');
  if (day.items.length >= ITIN_MAX_ITEMS) {
    panel.appendChild(el('p', `This day already has ${ITIN_MAX_ITEMS} things. Remove one or move it to another day first.`));
    return panel;
  }
  const aiStop = (doc.guide.ai || []).includes(day.stop);
  const ideas = itinIdeas(doc, day.stop);
  if (ideas.length) {
    panel.appendChild(el('h4', `From the guide for ${itinTown(day.stop)}`));
    const chips = ipNode('div', 'ip-ideas');
    ideas.slice(0, 10).forEach((p) => {
      const b = ipNode('button', `ip-idea ws-k-${p.kind}`);
      b.type = 'button';
      b.append(ipNode('strong', '', p.name), ipNode('small', '', [p.area, IP_KIND[p.kind] || ''].filter(Boolean).join(' · ')));
      b.addEventListener('click', () => ipChange(itinAddItem(doc, dayIndex, { ...p, source: 'guide', ai: aiStop }), `Added ${p.name}.`, doc));
      chips.appendChild(b);
    });
    panel.appendChild(chips);
  }
  const tell = ipNode('div', 'ip-add-ai');
  const tellButton = ipNode('button', 'ip-ghost ip-askai');
  tellButton.type = 'button';
  tellButton.append(ipIcon('spark'), document.createTextNode('Tell the AI what you feel like'));
  tellButton.addEventListener('click', ipAskAi);
  tell.append(el('h4', 'Not sure what to add?'), tellButton);
  panel.appendChild(tell);
  panel.appendChild(el('h4', 'Or add your own'));
  const form = ipNode('form', 'ip-form');
  const name = el('input');
  name.type = 'text';
  name.maxLength = 80;
  name.placeholder = 'A place, a plan, a reservation…';
  name.setAttribute('aria-label', 'What to add');
  const kind = el('select');
  kind.setAttribute('aria-label', 'What kind of thing');
  ['sight', 'museum', 'walk', 'view', 'market', 'food', 'trip', 'relax', 'note'].forEach((k) => { const o = el('option', IP_KIND[k]); o.value = k; kind.appendChild(o); });
  const when = el('select');
  when.setAttribute('aria-label', 'Part of the day');
  ITIN_WHENS.forEach((w) => { const o = el('option', w); o.value = w; when.appendChild(o); });
  when.value = itinDefaultWhen(kind.value);
  kind.addEventListener('change', () => { when.value = itinDefaultWhen(kind.value); });
  const exact = el('input');
  exact.type = 'time';
  exact.setAttribute('aria-label', 'Exact time (optional), for a reservation');
  exact.title = 'Exact time (optional), for a reservation';
  exact.addEventListener('change', () => { if (exact.value) when.value = itinPartOfTime(exact.value); });
  when.addEventListener('change', () => { if (exact.value && itinPartOfTime(exact.value) !== when.value) exact.value = ''; });
  const submit = ipNode('button', 'ip-primary is-small', 'Add');
  submit.type = 'submit';
  form.append(name, kind, when, exact, submit);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = name.value.trim();
    if (!text) { name.focus(); return; }
    ipChange(itinAddItem(doc, dayIndex, { name: text, kind: kind.value, when: when.value, time: exact.value, source: 'manual', ai: false }), `Added ${text}.`, doc);
  });
  panel.appendChild(form);
  return panel;
}

/* ---------- the way there and back ---------- */

// "+ Add transport" on the first and last day, like the meals: it opens the transport form right there, on that day's date
function ipTransportSlot(doc, dayIndex, label) {
  const open = !!ipState.transportForm && ipState.transportForm.day === dayIndex;
  const li = ipNode('li', `ip-mealslot ip-legslot${open ? ' is-open' : ''}`);
  const dot = ipNode('span', 'ip-dot is-meal');
  dot.appendChild(ipIcon('plane'));
  const body = ipNode('div', 'ip-slot');
  const b = ipNode('button', 'ip-meal');
  b.type = 'button';
  b.setAttribute('aria-expanded', String(open));
  b.append(document.createTextNode(`${open ? '−' : '+'} ${label}`));
  b.addEventListener('click', () => {
    Object.assign(ipState, { transportForm: open ? false : { day: dayIndex }, transportError: '', transportWho: [], addMeal: null, adding: null });
    ipRenderMain();
  });
  body.appendChild(b);
  if (open) body.appendChild(ipTransportForm(doc, dayIndex));
  li.append(dot, body);
  return li;
}

/* ---------- breakfast, lunch and dinner ---------- */

// "+ Add lunch": search real restaurants near the day's places, ask the AI, or type the place (and a Google Maps link, if there is one)
// An empty meal in the timeline: a full-width "+ Add lunch" where the meal would go, which opens its panel right there
function ipMealSlot(doc, dayIndex, meal) {
  const open = !!ipState.addMeal && ipState.addMeal.day === dayIndex && ipState.addMeal.meal === meal;
  const li = ipNode('li', `ip-mealslot${open ? ' is-open' : ''}`);
  li.dataset.meal = meal;
  const dot = ipNode('span', 'ip-dot is-meal');
  dot.appendChild(ipIcon('fork'));
  const body = ipNode('div', 'ip-slot');
  const b = ipNode('button', 'ip-meal');
  b.type = 'button';
  b.dataset.meal = meal;
  b.setAttribute('aria-expanded', String(open));
  b.append(document.createTextNode(`${open ? '−' : '+'} Add ${meal}`));
  b.addEventListener('click', () => { ipState.addMeal = open ? null : { day: dayIndex, meal }; ipState.adding = null; if (ipState.transportForm && ipState.transportForm.day !== undefined) ipState.transportForm = false; ipRenderMain(); });
  body.appendChild(b);
  if (open) body.appendChild(ipMealPanel(doc, dayIndex, meal));
  li.append(dot, body);
  return li;
}

function ipMealPanel(doc, dayIndex, meal) {
  const day = doc.days[dayIndex];
  const label = meal.charAt(0).toUpperCase() + meal.slice(1);
  const panel = ipNode('div', 'ip-add ip-mealpanel');
  panel.appendChild(el('h4', `${label} on day ${dayIndex + 1}`));
  if (day.items.length >= ITIN_MAX_ITEMS) {
    panel.appendChild(el('p', `This day already has ${ITIN_MAX_ITEMS} things. Remove one or move it to another day first.`));
    return panel;
  }
  const row = ipNode('div', 'ip-actions');
  const search = ipNode('button', 'ip-primary is-small', 'Search restaurants nearby');
  search.type = 'button';
  search.addEventListener('click', () => ipFinderOpen(dayIndex, meal, ''));
  const ask = ipNode('button', 'ip-ghost ip-askai');
  ask.type = 'button';
  ask.append(ipIcon('spark'), document.createTextNode('Ask the AI for ideas'));
  ask.addEventListener('click', () => ipAskAi(`${label} on day ${dayIndex + 1}: `));
  row.append(search, ask);
  panel.appendChild(row);
  panel.appendChild(el('h4', 'Or add the place yourself'));
  const form = ipNode('form', 'ip-form ip-mealform');
  const name = el('input');
  name.type = 'text';
  name.maxLength = 80;
  name.placeholder = `Where for ${meal}?`;
  name.setAttribute('aria-label', `Name of the place for ${meal}`);
  const link = el('input');
  link.type = 'text';
  link.maxLength = 300;
  link.placeholder = 'Google Maps link (optional)';
  link.setAttribute('aria-label', 'Google Maps link (optional)');
  const at = el('input');
  at.type = 'time';
  at.setAttribute('aria-label', 'Exact time (optional), for a reservation');
  at.title = 'Exact time (optional), for a reservation';
  const add = ipNode('button', 'ip-primary is-small', 'Add');
  add.type = 'submit';
  const problem = ipNode('p', 'ip-problem');
  problem.hidden = true;
  form.append(name, link, at, add, problem);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = name.value.trim();
    const url = link.value.trim();
    problem.hidden = true;
    if (!text) { name.focus(); return; }
    if (url && !itinCleanUrl(url)) {
      problem.textContent = 'That is not a Google Maps link. Copy it from Google Maps (Share, then Copy link), or leave it empty and Detour finds the place by its name.';
      problem.hidden = false;
      link.focus();
      return;
    }
    const point = url ? itinLinkPoint(url) : null;
    const next = itinAddItem(doc, dayIndex, { name: text, kind: 'food', meal, when: ITIN_MEAL_WHEN[meal], time: at.value, url, ...(point || {}), source: 'manual', ai: false });
    if (!next) { problem.textContent = 'That did not fit. Check the day.'; problem.hidden = false; return; }
    ipState.addMeal = null;
    ipChange(next, `Added ${text} for ${meal}.`, doc);
  });
  panel.appendChild(form);
  panel.appendChild(ipNode('p', 'ip-sub', 'To get the link: open the place in Google Maps, press Share, then Copy link. With the link Detour opens that exact place, and puts it on the map when the link includes its position. Without it Detour finds the place by its name.'));
  return panel;
}

/* ---------- dragging a place up or down ---------- */

// Which position a dragged row is over: `mids` are the middles of all the rows (page coordinates), `from` the row dragged and `centre`
// the middle of the dragged row now. The other rows above that point stay above it.
function ipDragTarget(mids, from, centre) {
  let to = 0;
  mids.forEach((m, k) => { if (k !== from && m < centre) to += 1; });
  return to;
}

function ipGrip(doc, dayIndex, it, pos, total) {
  const grip = ipNode('button', 'ip-grip');
  grip.type = 'button';
  grip.setAttribute('aria-label', `Move ${it.name}: drag it, or press the up and down arrow keys`);
  grip.title = 'Drag to move up or down';
  grip.appendChild(ipIcon('grip'));
  grip.addEventListener('pointerdown', (event) => ipDragStart(event, grip.closest('li'), dayIndex, it));
  grip.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const now = itinGet(ipItem.id);
    const at = now.days[dayIndex].items.findIndex((i) => i.id === it.id);
    const result = itinReorder(now, dayIndex, it.id, at + (event.key === 'ArrowUp' ? -1 : 1));
    if (!result) return;
    ipChange(result.doc, ipMovedText(it, result), now);
    const again = ipUi.main.querySelector(`[data-id="${it.id}"] .ip-grip`);
    if (again) again.focus();
  });
  return grip;
}

const ipMovedText = (it, result) => (result.cleared ? `Moved ${it.name}. Its time (${result.cleared}) was removed because it no longer fits the order.` : `Moved ${it.name}.`);

function ipDragStart(event, li, dayIndex, it) {
  if (!li || (event.button !== undefined && event.button !== 0)) return;
  const line = li.parentNode;
  const rows = [...line.children].filter((r) => r.dataset && r.dataset.id);
  const from = rows.indexOf(li);
  if (from < 0) return;
  event.preventDefault();
  const scroll0 = window.scrollY || 0;
  const mids = rows.map((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2 + scroll0; });
  const height = li.getBoundingClientRect().height;
  const startY = event.clientY + scroll0;
  let to = from;
  // Lunch and dinner (their "+ Add" slots, or the meals already planned) divide the day: a place dropped above lunch goes to the
  // morning, between lunch and dinner to the afternoon, below dinner to the evening
  const before = itinGet(ipItem.id);
  const dayItems = (before && before.days[dayIndex] && before.days[dayIndex].items) || [];
  const mealOf = (r) => r.dataset.meal || (r.dataset.id ? ((dayItems.find((i) => i.id === r.dataset.id) || {}).meal || '') : '');
  const marks = it.meal ? [] : [...line.children].filter((r) => r !== li && mealOf(r))
    .map((r) => { const b = r.getBoundingClientRect(); return { meal: mealOf(r), y: b.top + b.height / 2 + scroll0 }; });
  const breakfast = marks.find((m) => m.meal === 'breakfast');
  const lunch = marks.find((m) => m.meal === 'lunch');
  const dinner = marks.find((m) => m.meal === 'dinner');
  const regionAt = (y) => {
    if (lunch && y < lunch.y) return 'morning';
    if (dinner && y > dinner.y) return 'evening';
    if (lunch && y > lunch.y) return 'afternoon';
    return null;
  };
  // what the tag says while dragging: the part of the day, and which meals it sits between
  const labelAt = (y) => {
    const r = regionAt(y);
    if (!r) return '';
    if (r === 'morning') return breakfast ? (y < breakfast.y ? 'Morning · before breakfast' : 'Morning · after breakfast') : 'Morning';
    if (r === 'afternoon') return dinner ? 'Afternoon · after lunch' : 'Afternoon';
    return dinner ? 'Evening · after dinner' : 'Evening';
  };
  let region = null;
  li.classList.add('is-dragging');
  line.classList.add('is-sorting');
  const place = (clientY) => {
    const pageY = clientY + (window.scrollY || 0);
    li.style.transform = `translateY(${pageY - startY}px)`;
    to = ipDragTarget(mids, from, mids[from] + (pageY - startY));
    region = regionAt(mids[from] + (pageY - startY));
    li.dataset.band = labelAt(mids[from] + (pageY - startY));
    rows.forEach((r, k) => {
      if (r === li) return;
      const shift = from < to && k > from && k <= to ? -height : from > to && k >= to && k < from ? height : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const move = (e) => {
    if (e.clientY < 70) window.scrollBy(0, -16);
    else if (e.clientY > window.innerHeight - 130) window.scrollBy(0, 16);
    place(e.clientY);
  };
  const finish = (commit) => {
    ['pointermove', 'pointerup', 'pointercancel'].forEach((name) => document.removeEventListener(name, { pointermove: move, pointerup: up, pointercancel: cancel }[name]));
    document.removeEventListener('keydown', key, true);
    rows.forEach((r) => { r.style.transform = ''; });
    li.classList.remove('is-dragging');
    line.classList.remove('is-sorting');
    delete li.dataset.band;
    if (!commit || (to === from && !region)) return;
    const now = itinGet(ipItem.id);
    const result = now && itinReorder(now, dayIndex, it.id, to, region);
    if (result) ipChange(result.doc, ipMovedText(it, result), now);
  };
  const up = () => finish(true);
  const cancel = () => finish(false);
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(false); } };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', cancel);
  document.addEventListener('keydown', key, true);
}
