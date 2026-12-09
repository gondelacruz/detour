/* Detour: the itinerary page on a phone, in tabs.

   Under the photo a row of tabs splits the trip: Schedule (the days), Stay (where they sleep, one small card a city), Transport
   (journeys, documents and codes), What to do (where to eat, sights, coffee) and Tips. The photo changes city with a swipe, and the
   page has no stage bar and no AI buttons of its own: the AI bar is always at the bottom.

   It reuses the page's own parts (workspace-*.js) and only arranges them; on a laptop nothing changes. */

const IT_PHONE = window.matchMedia('(max-width: 760px)');
const IT_TABS = [['schedule', 'Schedule'], ['stay', 'Stay'], ['transport', 'Transport'], ['todo', 'What to do'], ['tips', 'Tips']];
const IT_ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
const IT_NOT_THINGS = new Set(['food', 'market', 'travel', 'free', 'stay', 'flight', 'note', 'relax']);
const IT_COFFEE = /caf[eé]|coffee|bakery|pastel|pastry|patisserie|confeitaria|kaffee|espresso|tea ?house|brunch/i;

function itOn() { return IT_PHONE.matches; }

/* ---------- the tabs ---------- */

function itTabBar() {
  const bar = ipNode('nav', 'it-tabs');
  bar.setAttribute('aria-label', 'Parts of the trip');
  IT_TABS.forEach(([key, label]) => {
    const b = ipNode('button', 'it-tab', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String((ipState.tab || 'schedule') === key));
    b.addEventListener('click', () => {
      if ((ipState.tab || 'schedule') === key) return;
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
  const tab = ipState.tab || 'schedule';
  const panel = ipNode('div', `it-panel it-p-${tab}`);
  main.appendChild(panel);                    // in the page first: the documents section draws itself only once it is shown
  if (tab === 'schedule') itSchedule(panel, doc);
  else if (tab === 'stay') itStay(panel, doc);
  else if (tab === 'transport') itTransport(panel, doc);
  else if (tab === 'todo') itTodo(panel, doc);
  else itTips(panel, doc);
};

/* ---------- Schedule: the days, with the share button beside the heading ---------- */

function itSchedule(panel, doc) {
  const bar = ipToolbar(doc);
  bar.classList.add('it-dayhead');
  bar.querySelectorAll('.ip-actions > :not(.ip-share)').forEach((n) => n.remove());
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
  // the photo keeps only the title and the facts line: no "Itinerary" over it, no small city name
  const small = ipUi.cap.querySelector('small');
  if (small) small.remove();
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
