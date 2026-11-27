/* Detour: the itinerary page, one day opened (see workspace.js). A timeline of numbered places that match the pins on the map;
   "Edit day" shows the tools for moving and removing, and the + button adds a place from the city's guide or one typed in. */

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

  const flights = itinFlightsOn(doc, index);
  if (flights.length) {
    const box = ipNode('div', 'ip-flightday');
    flights.forEach((f) => box.appendChild(ipFlightLine(f)));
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
  let number = 0;
  day.items.forEach((it, pos) => {
    if (!ITIN_NO_PIN.includes(it.kind)) number += 1;
    line.appendChild(ipItemRow(doc, index, it, pos, day.items.length, ITIN_NO_PIN.includes(it.kind) ? 0 : number));
  });
  if (index < doc.days.length - 1) line.appendChild(ipNightRow(doc, day.stop));
  wrap.appendChild(line);

  const add = ipNode('button', 'ip-plus');
  add.type = 'button';
  add.setAttribute('aria-expanded', String(ipState.adding === index));
  add.append(ipNode('b', '', ipState.adding === index ? '−' : '+'), el('span', ipState.adding === index ? 'Close' : 'Add something to this day'));
  add.addEventListener('click', () => { ipState.adding = ipState.adding === index ? null : index; ipRenderMain(); });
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
    card.appendChild(el('h3', hotel.name));
    if (hotel.address) card.appendChild(ipNode('p', 'ip-meta', hotel.address));
    card.appendChild(ipLinkOut('Maps', itinMapsLink({ name: hotel.name, area: hotel.address }, itinTown(stopName))));
  } else {
    card.appendChild(ipNode('p', 'ip-note', 'No hotel added yet. Add yours here, or look at the areas to stay on the overview.'));
  }
  const toggle = ipNode('button', 'ip-textbtn', hotel ? 'Change' : 'Add your hotel');
  toggle.type = 'button';
  toggle.addEventListener('click', () => { ipState.hotelEdit = ipState.hotelEdit === stopName ? null : stopName; ipRenderMain(); });
  card.appendChild(toggle);
  if (ipState.hotelEdit === stopName) card.appendChild(ipHotelForm(doc, stopName));
  li.appendChild(card);
  return li;
}

function ipItemRow(doc, dayIndex, it, pos, total, number) {
  const li = ipNode('li', `ip-it ws-k-${it.kind}${ITIN_REAL(it) ? '' : ' is-quiet'}`);
  li.dataset.id = it.id;
  const dot = ipNode('span', 'ip-dot', number ? String(number) : '');
  li.appendChild(dot);
  const card = ipNode('div', 'ip-card');
  const when = ipNode('p', 'ip-when', it.when);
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
  const note = field('Note', input(it.note, 240, { name: 'note' }));
  note.parentNode.classList.add('is-wide');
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
  form.appendChild(row);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const next = itinEditItem(doc, dayIndex, it.id, { name: name.value, when: when.value, area: area.value, hours: hours.value, note: note.value });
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
  const submit = ipNode('button', 'ip-primary is-small', 'Add');
  submit.type = 'submit';
  form.append(name, kind, when, submit);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = name.value.trim();
    if (!text) { name.focus(); return; }
    ipChange(itinAddItem(doc, dayIndex, { name: text, kind: kind.value, when: when.value, source: 'manual', ai: false }), `Added ${text}.`, doc);
  });
  panel.appendChild(form);
  return panel;
}
