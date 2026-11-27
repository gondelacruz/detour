/* Detour: finding real restaurants and hotels from the itinerary page (the server side is server/places.py).
   Names, ratings and prices are Google's, shown as it gave them with the day they were looked up. Nothing here is written by an AI
   model. A search uses one of the site's monthly searches unless the same one was made lately; the page says when it was kept.
   Restaurants open in a window (map on the left with the day's places and the places found, the list on the right); the bar at the
   bottom of the page changes the search there. The same window finds hotels (pictures, reviews, prices) for a city's stay. */

const ipFindLink = (r, town) => (/^https:\/\/www\.google\.com\/maps\//.test(r.maps_url || '') ? r.maps_url : itinMapsLink({ name: r.name, area: r.address || '' }, town));

// "Looked up 27 Nov 2026 on Google." and, when the month's searches are nearly used up, how many are left
function ipFindMeta(data) {
  const bits = [`Looked up ${itinWhen(data.fetched_at)} on Google${data.cached ? ', an earlier search that was kept, so it cost nothing' : ''}.`];
  if (Number.isFinite(data.searches_left) && data.searches_left <= 20) bits.push(`${data.searches_left} searches left this month.`);
  return ipNode('p', 'ip-sub ip-findmeta', bits.join(' '));
}

/* ---------- the window with the map (restaurants and hotels) ---------- */

const IP_LETTERS = 'ABCDEFGHIJKLMNOPQRST';
let ipFinder = null;          // the window that is open: { kind: 'food' | 'hotel', trip, day | stop, meal, q, busy, error, data, added, selected, run, map, layer, ... }

const ipCap = (word) => word.charAt(0).toUpperCase() + word.slice(1);
const ipEscape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The middle of the places (of one day, or of all the days in a city) that are on the map, else null (the city's centre is used)
function ipFinderCentre(doc, dayIndexes) {
  const there = [];
  dayIndexes.forEach((d) => doc.days[d].items.forEach((i) => { if (!ITIN_NO_PIN.includes(i.kind) && Number.isFinite(i.lat) && Number.isFinite(i.lon)) there.push(i); }));
  if (!there.length) return null;
  return { lat: there.reduce((n, i) => n + i.lat, 0) / there.length, lon: there.reduce((n, i) => n + i.lon, 0) / there.length };
}

// What is sent to Google Maps: the meal and what the person typed ("dinner rooftop overlooking the Nile")
function ipFinderQuery(meal, words) {
  const w = String(words || '').replace(/\s+/g, ' ').trim();
  if (!meal) return w.slice(0, 80);
  return (new RegExp(`\\b${meal}\\b`, 'i').test(w) ? w : `${meal} ${w}`.trim()).slice(0, 80);
}

// The days of a trip that are in this city
const ipHotelDays = (doc, stopName) => doc.days.map((d, i) => (d.stop === stopName ? i : -1)).filter((i) => i >= 0);

// The days whose places are shown on the window's map: the one day, or every day in the city
const ipFinderDays = (doc, st) => (st.kind === 'hotel' ? ipHotelDays(doc, st.stop.name) : [st.day]);

/* The bar at the bottom also finds restaurants and hotels (it is not the AI that does it). A message that asks to find somewhere to
   eat or stay, such as "find a dinner place overlooking the Nile on day 2" or "hotels near the old town in Prague", opens the
   window; while the window is open, whatever is typed in the bar is the new search. Returns null when the text is not a search. */
function ipFinderWanted(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const asks = /^(?:please |can you |could you |i(?:'d| would) like (?:you to )?)?(?:find|search(?: for)?|look(?: for| up)?|show(?: me)?|recommend|suggest|get me|where (?:can|should) (?:i|we) (?:eat|get|have|find|stay))\b/i;
  const stay = /\b(hotels?|hostels?|guest ?houses?|apartments?|where (?:can|should) (?:i|we) stay|where to stay|places? to stay|somewhere to stay|accommodation|lodging)\b/i;
  const food = /\b(restaurants?|cafes?|cafés?|breakfast|brunch|lunch|dinner|supper|place to eat|places to eat|somewhere to eat|food|eat)\b/i;
  if (!asks.test(t) || !(stay.test(t) || food.test(t))) return null;
  const dayAt = t.match(/\bday (\d{1,2})\b/i);
  const day = dayAt ? Number(dayAt[1]) - 1 : null;
  const rest = t.replace(asks, '').replace(/\b(?:for|on|in|at)? ?day \d{1,2}\b/i, '').replace(/^\s*(?:me |us )?(?:an? |some |the )?/i, '');
  if (stay.test(t)) {
    const doc = ipItem && itinGet(ipItem.id);
    const town = doc && doc.stops.map((s) => itinTown(s.name)).find((n) => new RegExp(`\\b${ipEscape(n)}\\b`, 'i').test(t));
    const gone = town ? new RegExp(`\\b(?:in |near |at )?${ipEscape(town)}\\b`, 'i') : /$^/;
    const words = rest.replace(stay, '').replace(gone, '').replace(/^\s*(?:with |near |in |a |an |some |the |for )+/i, '').replace(/\s+/g, ' ').trim();
    return { kind: 'hotel', day, town: town || null, words };
  }
  const meal = /\b(?:breakfast|brunch)\b/i.test(t) ? 'breakfast' : /\blunch\b/i.test(t) ? 'lunch' : /\b(?:dinner|supper)\b/i.test(t) ? 'dinner' : null;
  return { kind: 'food', day, meal, words: rest.replace(/\s+/g, ' ').trim() };
}

// The bar answers itself (in the chat panel) when it cannot tell which day or city is meant
function ipFinderAsk(text, question) {
  if (ipChatBusy) return false;
  const state = ipChatState();
  ipChatPush(ipItem.id, state, { role: 'user', text: String(text).replace(/\s+/g, ' ').trim().slice(0, 600) });
  ipChatPush(ipItem.id, state, { role: 'assistant', text: question });
  state.open = true;
  ipChatRender();
  return true;
}

// Called by the bar (workspace-chat.js helperTakeover): null when the text is not for these searches, true when taken, false to wait
function ipFinderTakeover(text) {
  if (ipFinder) {
    if (ipFinder.busy) return false;
    ipFinderSearch(text);
    return true;
  }
  const wanted = ipFinderWanted(text);
  if (!wanted || !ipItem) return null;
  const doc = itinGet(ipItem.id);
  if (!doc) return null;
  const openDay = typeof ipState.day === 'number' && doc.days[ipState.day] ? ipState.day : null;
  if (wanted.kind === 'hotel') {
    const sleeps = itinStayDates(doc).filter((s) => s.nights > 0 || doc.stops.length === 1);
    const byDay = wanted.day !== null ? (doc.days[wanted.day] || {}).stop : null;
    const byTown = wanted.town ? (doc.stops.find((s) => itinTown(s.name) === wanted.town) || {}).name : null;
    const stop = byTown || byDay || (openDay !== null ? doc.days[openDay].stop : null) || (sleeps.length === 1 ? sleeps[0].name : null);
    if (!stop) return ipFinderAsk(text, wanted.day !== null && !doc.days[wanted.day] ? `This trip has no day ${wanted.day + 1}. Which city is it for?` : 'Which city is it for? Say for example "find hotels in Prague".');
    ipHotelOpen(stop, wanted.words);
    return true;
  }
  const day = wanted.day !== null ? wanted.day : openDay;
  if (day === null || !doc.days[day]) return ipFinderAsk(text, wanted.day !== null ? `This trip has no day ${wanted.day + 1}. Which day is it for?` : 'Which day is it for? Open a day first, or say for example "find dinner on day 2".');
  ipFinderOpen(day, wanted.meal, wanted.words);
  return true;
}

function ipFinderOpen(dayIndex, meal, words) {
  const doc = itinGet(ipItem.id);
  if (!doc || !doc.days[dayIndex]) return;
  ipFinderBegin({ kind: 'food', day: dayIndex, meal: ITIN_MEALS.includes(meal) ? meal : null }, words);
}

function ipHotelOpen(stopName, words) {
  const doc = itinGet(ipItem.id);
  const stop = doc && itinStayDates(doc).find((s) => s.name === stopName);
  if (!stop) return;
  ipFinderBegin({ kind: 'hotel', stop, meal: null }, words);
}

function ipFinderBegin(init, words) {
  const doc = itinGet(ipItem.id);
  ipFinderClose(false);
  const hotel = init.kind === 'hotel';
  const st = { trip: ipItem.id, q: '', busy: false, error: '', data: null, added: {}, selected: -1, run: 0, photos: {},
    map: null, layer: null, opener: document.activeElement, placeholder: null, ui: {}, ...init };
  ipFinder = st;
  const overlay = ipNode('div', 'ip-finder-overlay');
  const box = ipNode('section', `ip-finder${hotel ? ' is-hotel' : ''}`);
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', hotel ? 'Find a hotel' : 'Find a place to eat');
  const head = ipNode('header', 'ip-finder-head');
  const titles = ipNode('div');
  st.ui.sub = ipNode('p');
  titles.append(el('h2', hotel ? 'Find a hotel' : 'Find a place to eat'), st.ui.sub);
  st.ui.tabs = ipNode('div', 'ip-finder-meals');
  st.ui.tabs.setAttribute('role', 'group');
  st.ui.tabs.setAttribute('aria-label', 'Which meal');
  st.ui.tabs.hidden = hotel;
  ITIN_MEALS.forEach((m) => {
    const b = ipNode('button', '', ipCap(m));
    b.type = 'button';
    b.dataset.meal = m;
    b.addEventListener('click', () => { st.meal = st.meal === m ? null : m; ipFinderPaint(); });
    st.ui.tabs.appendChild(b);
  });
  const close = ipNode('button', 'ip-round');
  close.type = 'button';
  close.setAttribute('aria-label', hotel ? 'Close the hotel search' : 'Close the restaurant search');
  close.appendChild(ipIcon('close'));
  close.addEventListener('click', () => ipFinderClose());
  head.append(titles, st.ui.tabs, close);
  const body = ipNode('div', 'ip-finder-body');
  st.ui.mapBox = ipNode('div', 'ip-finder-map');
  const side = ipNode('div', 'ip-finder-side');
  st.ui.status = ipNode('p', 'ip-finder-status');
  st.ui.status.setAttribute('aria-live', 'polite');
  st.ui.list = ipNode('ul', 'ip-results ip-finder-list');
  st.ui.foot = ipNode('div', 'ip-finder-foot');
  side.append(st.ui.status, st.ui.list, st.ui.foot);
  body.append(st.ui.mapBox, side);
  box.append(head, body);
  overlay.appendChild(box);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) ipFinderClose(); });
  st.onKey = (event) => { if (event.key === 'Escape') { event.stopPropagation(); ipFinderClose(); } };
  document.addEventListener('keydown', st.onKey, true);
  document.body.appendChild(overlay);
  document.body.classList.add('has-finder');
  st.overlay = overlay;
  const input = ipChatInput();
  if (input) { st.placeholder = input.placeholder; input.placeholder = hotel ? 'Change the search: near the old town, with a pool…' : 'Change the search: rooftop, cheap, vegetarian…'; }
  if (typeof L !== 'undefined') {
    const map = L.map(st.ui.mapBox, { zoomControl: false, minZoom: 3 }).setView([30, 31], 11);
    ipTiles().then((tiles) => { if (ipFinder === st) L.tileLayer(tiles.url, { maxZoom: tiles.max_zoom, attribution: tiles.attribution }).addTo(map); });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    st.map = map;
    st.layer = L.layerGroup().addTo(map);
  } else {
    st.ui.mapBox.appendChild(ipNode('p', 'ip-finder-nomap', 'The map could not be loaded. The list still works.'));
  }
  ipFinderPaint();
  setTimeout(() => { if (ipFinder === st && st.map) { st.map.invalidateSize(); ipFinderDrawPins(true); } }, 30);
  // the places of the day (or of the city) that have no position yet are looked up for the map, as on the page's own map
  itinPlaceAll(st.trip, ipFinderDays(doc, st), { centre: ipCentre, found: () => { if (ipFinder === st) ipFinderDrawPins(false); }, progress: () => {}, stopped: () => {} });
  ipFinderSearch(words || '');
}

function ipFinderClose(restoreFocus = true) {
  const st = ipFinder;
  if (!st) return;
  ipFinder = null;
  document.removeEventListener('keydown', st.onKey, true);
  if (st.map) { try { st.map.remove(); } catch (error) { /* already gone */ } }
  st.overlay.remove();
  document.body.classList.remove('has-finder');
  const input = ipChatInput();
  if (input && st.placeholder !== null) input.placeholder = st.placeholder;
  if (ipItem && ipItem.id === st.trip && ipState.map) ipStartPlacing();
  if (restoreFocus && st.opener && st.opener.isConnected) st.opener.focus();
}

async function ipFinderSearch(text) {
  const st = ipFinder;
  if (!st) return;
  const doc = itinGet(st.trip);
  if (!doc || (st.kind === 'food' && !doc.days[st.day])) return;
  const hotel = st.kind === 'hotel';
  Object.assign(st, { q: String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80), error: '', data: null, added: {}, selected: -1, photos: {} });
  if (hotel && !st.stop.checkin) {                      // hotel prices are for dates: with none there is nothing to ask
    st.busy = false;
    ipFinderPaint();
    ipFinderDrawPins(true);
    return;
  }
  const run = ++st.run;
  st.busy = true;
  ipFinderPaint();
  const stopName = hotel ? st.stop.name : doc.days[st.day].stop;
  try {
    const centre = ipFinderCentre(doc, ipFinderDays(doc, st)) || await ipCentre(stopName);
    if (!centre) throw new Error('Detour does not know where this city is yet, so it cannot search around it.');
    const data = hotel
      ? await itinFind('hotels', { city: itinTown(stopName), lat: centre.lat, lon: centre.lon, checkin: st.stop.checkin, checkout: st.stop.checkout,
        adults: String(ipFindAdults()), q: st.q, currency: currency.code })
      : await itinFind('restaurants', { city: itinTown(stopName), lat: centre.lat, lon: centre.lon, q: ipFinderQuery(st.meal, st.q) });
    if (ipFinder !== st || run !== st.run) return;
    st.data = data;
  } catch (error) {
    if (ipFinder !== st || run !== st.run) return;
    st.error = error.message;
  }
  st.busy = false;
  ipFinderPaint();
  ipFinderDrawPins(true);
}

// What the window shows now: the title line, the meal that is chosen, the status line, the list and the foot
function ipFinderPaint() {
  const st = ipFinder;
  if (!st) return;
  const doc = itinGet(st.trip);
  const hotel = st.kind === 'hotel';
  const day = doc && !hotel && doc.days[st.day];
  if (!doc || (!hotel && !day)) { ipFinderClose(false); return; }
  if (hotel) {
    const short = (iso) => parseIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const adults = ipFindAdults();
    st.ui.sub.textContent = [itinTown(st.stop.name), st.stop.checkin ? `${short(st.stop.checkin)} – ${short(st.stop.checkout)}` : '', `${st.stop.nights} ${st.stop.nights === 1 ? 'night' : 'nights'}`, `${adults} ${adults === 1 ? 'adult' : 'adults'}`].filter(Boolean).join(' · ');
  } else {
    const date = ipDateText(doc, st.day);
    st.ui.sub.textContent = `Day ${st.day + 1} · ${itinTown(day.stop)}${date ? ` · ${date}` : ''}`;
    [...st.ui.tabs.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.meal === st.meal)));
  }
  const status = st.ui.status;
  status.replaceChildren();
  const what = hotel ? 'hotels' : 'places';
  if (hotel && !st.stop.checkin) status.textContent = 'Hotel prices need dates. Give the trip a start date first, then search here.';
  else if (st.busy) status.textContent = `Searching Google ${hotel ? 'Hotels' : 'Maps'}${st.q ? ` for “${st.q}”` : ''}…`;
  else if (st.error) status.textContent = st.error;
  else if (st.data && !st.data.results.length) status.textContent = hotel ? `Google found no hotels for those dates near ${itinTown(st.stop.name)}. Type other words in the bar below.` : `Google found nothing for that near the day's places. Type other words in the bar below.`;
  else if (st.data) status.textContent = `${st.data.results.length} ${what}${st.q ? ` for “${st.q}”` : ''}. Type in the bar below to change the search.`;
  status.classList.toggle('is-problem', !!st.error);
  st.ui.list.replaceChildren();
  if (st.data) st.data.results.forEach((r, k) => st.ui.list.appendChild(hotel ? ipHotelRow(doc, st, r, k) : ipFinderRow(doc, st, r, k)));
  st.ui.foot.replaceChildren();
  if (st.data && st.data.results.length) st.ui.foot.appendChild(ipFindMeta(st.data));
  if (hotel) {
    if (st.data && st.data.results.length) {
      const note = ipNode('p', 'ip-sub', 'Prices and pictures are Google\'s, for these dates. Check the price on the booking site before you pay.');
      if (st.data.google_url) note.append(document.createTextNode(' '), ipLinkOut('See them on Google Hotels', st.data.google_url));
      st.ui.foot.appendChild(note);
    }
    return;
  }
  const ask = ipNode('button', 'ip-ghost ip-askai');
  ask.type = 'button';
  ask.append(ipIcon('spark'), document.createTextNode('Ask the AI for ideas instead'));
  ask.addEventListener('click', () => { const meal = st.meal; const dayNo = st.day + 1; ipFinderClose(false); ipAskAi(`${meal ? ipCap(meal) : 'Food'} on day ${dayNo}: `); });
  st.ui.foot.appendChild(ask);
}

function ipFinderRow(doc, st, r, k) {
  const li = el('li');
  li.dataset.index = String(k);
  if (st.selected === k) li.classList.add('is-on');
  const letter = ipNode('span', 'ip-letter', IP_LETTERS[k] || '');
  const text = ipNode('div', 'ip-result-text');
  if (itinCleanPhoto(r.photo)) {
    const pic = ipNode('span', 'ip-result-photo');
    pic.style.backgroundImage = `url("${itinCleanPhoto(r.photo)}")`;
    pic.setAttribute('aria-hidden', 'true');
    text.appendChild(pic);
  }
  text.appendChild(ipLinkOut(r.name, ipFindLink(r, itinTown(doc.days[st.day].stop))));
  const line = itinFoundLine(r);
  if (line) text.appendChild(ipNode('small', '', line));
  if (r.address) text.appendChild(ipNode('small', '', r.address));
  if (r.snippet) text.appendChild(ipNode('small', 'ip-snippet', r.snippet));
  const side = ipNode('div', 'ip-result-side');
  if (st.added[k]) {
    side.appendChild(ipNode('span', 'ip-added', st.added[k]));
  } else {
    const add = ipNode('button', 'ip-primary is-small', st.meal ? `Add as ${st.meal}` : `Add to day ${st.day + 1}`);
    add.type = 'button';
    add.setAttribute('aria-label', `Add ${r.name} to day ${st.day + 1}${st.meal ? ` as ${st.meal}` : ''}`);
    add.addEventListener('click', (e) => { e.stopPropagation(); ipFinderAdd(r, k); });
    const keep = ipNode('button', 'ip-textbtn', 'Keep on list');
    keep.type = 'button';
    keep.setAttribute('aria-label', `Keep ${r.name} on the food list`);
    keep.addEventListener('click', (e) => { e.stopPropagation(); ipFinderKeep(r, k); });
    side.append(add, keep);
  }
  li.append(letter, text, side);
  li.addEventListener('click', (e) => { if (!e.target.closest('a, button')) ipFinderSelect(k); });
  return li;
}

// A hotel: its pictures (press the arrows to see the others), what Google says about it, the price, and Choose
function ipHotelRow(doc, st, r, k) {
  const li = el('li');
  li.className = 'ip-hotelrow';
  li.dataset.index = String(k);
  if (st.selected === k) li.classList.add('is-on');
  const pictures = (r.images || []).map(itinCleanPhoto).filter(Boolean);
  const shown = (st.photos[k] || 0) % Math.max(1, pictures.length);
  const photo = ipNode('div', 'ip-hphoto');
  if (pictures.length) {
    const img = el('img');
    img.src = pictures[shown];
    img.alt = `${r.name}, picture ${shown + 1} of ${pictures.length}`;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => { photo.classList.add('is-broken'); img.remove(); });
    photo.appendChild(img);
    if (pictures.length > 1) {
      [['Previous picture', 'left', -1], ['Next picture', 'right', 1]].forEach(([label, icon, step]) => {
        const b = ipNode('button', `ip-hphoto-step is-${icon}`);
        b.type = 'button';
        b.setAttribute('aria-label', `${label} of ${r.name}`);
        b.appendChild(ipIcon(icon));
        b.addEventListener('click', (e) => { e.stopPropagation(); st.photos[k] = (shown + step + pictures.length) % pictures.length; ipFinderPaint(); });
        photo.appendChild(b);
      });
      photo.appendChild(ipNode('span', 'ip-hphoto-count', `${shown + 1}/${pictures.length}`));
    }
  } else {
    photo.classList.add('is-broken');
  }
  photo.appendChild(ipNode('span', 'ip-letter is-on-photo', IP_LETTERS[k] || ''));
  const text = ipNode('div', 'ip-result-text');
  text.appendChild(ipLinkOut(r.name, ipFindLink(r, itinTown(st.stop.name))));
  const bits = [r.stars ? `${r.stars}-star` : '', r.type || ''].filter(Boolean);
  if (bits.length) text.appendChild(ipNode('small', '', bits.join(' · ')));
  const rate = [r.rating ? `★ ${r.rating}${r.reviews ? ` (${r.reviews.toLocaleString('en')} reviews)` : ''}` : '', r.location_rating ? `Location ${r.location_rating}/5` : ''].filter(Boolean);
  if (rate.length) text.appendChild(ipNode('small', 'ip-rate', rate.join(' · ')));
  if ((r.aspects || []).length) {
    const chips = ipNode('div', 'ip-aspects');
    r.aspects.forEach((a) => {
      const chip = ipNode('span', `ip-aspect${a.good >= 75 ? ' is-good' : a.good < 50 ? ' is-bad' : ''}`, `${a.name} ${a.good}% good`);
      chip.title = `${a.mentioned} guests mentioned it in their reviews (Google's summary).`;
      chips.appendChild(chip);
    });
    text.appendChild(chips);
  }
  if ((r.nearby || []).length) text.appendChild(ipNode('small', '', `Near: ${r.nearby.map((n) => (n.trip ? `${n.name} (${n.trip})` : n.name)).join(' · ')}`));
  if ((r.amenities || []).length) text.appendChild(ipNode('small', 'ip-snippet', r.amenities.join(' · ')));
  const links = ipNode('div', 'ip-hotellinks');
  links.appendChild(ipLinkOut('Reviews on Google Maps', ipFindLink(r, itinTown(st.stop.name))));
  if (r.website) links.appendChild(ipLinkOut('Hotel website', r.website));
  text.appendChild(links);
  const side = ipNode('div', 'ip-result-side');
  const price = ipNode('div', 'ip-price');
  if (r.per_night) {
    price.append(ipNode('strong', '', itinMoney(r.per_night, r.currency)), ipNode('small', '', 'a night'));
    if (r.total) price.appendChild(ipNode('small', '', `${itinMoney(r.total, r.currency)} for ${st.stop.nights} ${st.stop.nights === 1 ? 'night' : 'nights'}`));
  } else {
    price.appendChild(ipNode('small', '', 'No price for these dates'));
  }
  side.appendChild(price);
  const chosen = (itinHotel(doc, st.stop.name) || {}).name === r.name;
  if (st.added[k] || chosen) {
    side.appendChild(ipNode('span', 'ip-added', st.added[k] || `Your hotel in ${itinTown(st.stop.name)}`));
  } else {
    const choose = ipNode('button', 'ip-primary is-small', 'Choose');
    choose.type = 'button';
    choose.setAttribute('aria-label', `Choose ${r.name} for ${itinTown(st.stop.name)}`);
    choose.addEventListener('click', (e) => { e.stopPropagation(); ipHotelChoose(r, k); });
    side.appendChild(choose);
  }
  const body = ipNode('div', 'ip-hotelbody');
  body.append(text, side);
  li.append(photo, body);
  li.addEventListener('click', (e) => { if (!e.target.closest('a, button')) ipFinderSelect(k); });
  return li;
}

function ipHotelChoose(r, k) {
  const st = ipFinder;
  const doc = st && itinGet(st.trip);
  if (!doc || !st.data) return;
  ipState.hotelEdit = null;
  st.added[k] = `Your hotel in ${itinTown(st.stop.name)}`;
  ipChange(itinSetHotel(doc, st.stop.name, itinHotelFromResult(r, st.data)), `Chose ${r.name}.`, doc);
  ipFinderPaint();
}

// Puts the restaurant into the day as an ordinary place of kind food, with the position and link Google gave
function ipFinderAdd(r, k) {
  const st = ipFinder;
  const doc = st && itinGet(st.trip);
  if (!doc || !st.data) return;
  const fields = itinFoodFromResult(r, st.data);
  const next = itinAddItem(doc, st.day, { kind: 'food', ...fields, meal: st.meal || undefined, when: st.meal ? ITIN_MEAL_WHEN[st.meal] : undefined, url: r.maps_url, source: 'manual' });
  if (!next) { st.error = `Day ${st.day + 1} is full. Remove something from it first.`; ipFinderPaint(); return; }
  st.error = '';
  st.added[k] = st.meal ? `Added as ${st.meal}` : `Added to day ${st.day + 1}`;
  ipChange(next, `Added ${r.name}.`, doc);
  ipFinderPaint();
  ipFinderDrawPins(false);
}

function ipFinderKeep(r, k) {
  const st = ipFinder;
  const doc = st && itinGet(st.trip);
  if (!doc || !st.data) return;
  const fields = itinFoodFromResult(r, st.data);
  const next = itinAddFood(doc, doc.days[st.day].stop, fields.name, 'food', fields);
  if (!next) { st.error = `${r.name} is already planned or on the list.`; ipFinderPaint(); return; }
  st.error = '';
  st.added[k] = 'Kept on the list';
  ipChange(next);
  ipFinderPaint();
}

function ipFinderSelect(k) {
  const st = ipFinder;
  if (!st) return;
  st.selected = st.selected === k ? -1 : k;
  [...st.ui.list.children].forEach((li) => li.classList.toggle('is-on', Number(li.dataset.index) === st.selected));
  const row = st.ui.list.children[k];
  if (row && st.selected === k && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  ipFinderDrawPins(false);
}

// The places of the day (numbered, dark; for a hotel search every day in the city, numbered by day in that day's colour) and the
// places Google found (lettered, orange, the chosen one bigger)
function ipFinderDrawPins(fit) {
  const st = ipFinder;
  if (!st || !st.map) return;
  const doc = itinGet(st.trip);
  if (!doc) return;
  st.layer.clearLayers();
  const points = [];
  const hotel = st.kind === 'hotel';
  ipFinderDays(doc, st).forEach((d) => {
    let number = 0;
    doc.days[d].items.forEach((it) => {
      if (ITIN_NO_PIN.includes(it.kind)) return;
      number += 1;
      if (!Number.isFinite(it.lat) || !Number.isFinite(it.lon)) return;
      const icon = hotel ? ipPinIcon(d + 1, IP_DAY_COLOURS[d % IP_DAY_COLOURS.length]) : ipPinIcon(number, '#1c2630');
      const marker = L.marker([it.lat, it.lon], { icon, keyboard: false, title: it.name });
      const tip = document.createElement('span');
      tip.textContent = hotel ? `Day ${d + 1}: ${it.name}` : it.name;
      marker.bindTooltip(tip, { direction: 'top', offset: [0, -14] });
      marker.addTo(st.layer);
      points.push([it.lat, it.lon]);
    });
  });
  if (st.data) st.data.results.forEach((r, k) => {
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) return;
    const chosen = st.selected === k;
    const marker = L.marker([r.lat, r.lon], { icon: ipPinIcon(IP_LETTERS[k] || '', '#b4532a', chosen ? 'is-selected' : ''), keyboard: true, title: r.name, zIndexOffset: chosen ? 1000 : 500 });
    const tip = document.createElement('span');
    tip.textContent = hotel && r.per_night ? `${r.name} · ${itinMoney(r.per_night, r.currency)} a night` : r.name;
    marker.bindTooltip(tip, { direction: 'top', offset: [0, -14] });
    marker.on('click', () => ipFinderSelect(k));
    marker.addTo(st.layer);
    points.push([r.lat, r.lon]);
  });
  if (fit && points.length) st.map.fitBounds(L.latLngBounds(points), { padding: [50, 50], maxZoom: 16 });
}

/* ---------- restaurants: the form on the overview ---------- */

function ipFindFood(doc) {
  const box = ipNode('div', 'ip-find');
  box.appendChild(el('h3', 'Find a place to eat'));
  const form = ipNode('form', 'ip-form ip-findform');
  const pick = el('select');
  pick.setAttribute('aria-label', 'Which day');
  doc.days.forEach((d, i) => {
    const date = ipDateText(doc, i);
    const o = el('option', `Day ${i + 1} · ${itinTown(d.stop)}${date ? ` · ${date}` : ''}`);
    o.value = String(i);
    pick.appendChild(o);
  });
  if (ipState.findDay !== undefined && doc.days[ipState.findDay]) pick.value = String(ipState.findDay);
  const q = el('input');
  q.type = 'text';
  q.maxLength = 80;
  q.placeholder = 'Rooftop dinner, cheap falafel…';
  q.setAttribute('aria-label', 'What kind of place');
  const field = (caption, control, cls) => {
    const label = ipNode('label', cls);
    label.append(el('span', caption), control);
    return label;
  };
  const go = ipNode('button', 'ip-primary is-small', 'Find restaurants');
  go.type = 'submit';
  form.append(field('Day', pick, 'ip-findday'), field('What are you after?', q, 'ip-findwords'), go);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    ipState.findDay = Number(pick.value);
    ipFinderOpen(Number(pick.value), null, q.value.trim());
  });
  box.append(form, ipNode('p', 'ip-sub', 'Opens a window with the places on a map next to your day. Real places from Google Maps with their own ratings: Detour never makes a restaurant up. You can also type "find dinner on day 2" in the bar at the bottom.'));
  return box;
}

/* ---------- hotels: the button on each city's stay card ---------- */

// One room's worth of people: Google prices a room for the adults in it, and a group books several
const ipFindAdults = () => Math.max(1, Math.min(2, (ipItem && ipItem.people) || 1));

function ipFindHotels(doc, stop) {
  const box = ipNode('div', 'ip-find ip-findhotels');
  if (!stop.checkin) {
    box.appendChild(ipNode('p', 'ip-sub', 'Hotel prices need dates. Give the trip a start date first, then search here.'));
    return box;
  }
  const open = ipNode('button', 'ip-primary is-small', 'Find hotels with prices');
  open.type = 'button';
  open.addEventListener('click', () => ipHotelOpen(stop.name, ''));
  box.append(open, ipNode('p', 'ip-sub', `Opens a window with pictures, reviews and prices next to a map of your days. You can also type "find hotels in ${itinTown(stop.name)}" in the bar at the bottom.`));
  return box;
}
