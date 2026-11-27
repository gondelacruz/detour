/* Detour: finding real restaurants and hotels from the itinerary page (the server side is server/places.py).
   Names, ratings and prices are Google's, shown as it gave them with the day they were looked up. Nothing here is written by an AI
   model. A search uses one of the site's monthly searches unless the same one was made lately; the page says when it was kept. */

function ipFindState() {
  if (!ipState.find) ipState.find = { food: null, hotels: {} };
  return ipState.find;
}

// The page is still showing this itinerary (a search can finish after the person has gone elsewhere)
const ipFindHere = (trip) => !!ipItem && ipItem.id === trip && !!ipUi.main && ipUi.main.isConnected;

const ipFindLink = (r, town) => (/^https:\/\/www\.google\.com\/maps\//.test(r.maps_url || '') ? r.maps_url : itinMapsLink({ name: r.name, area: r.address || '' }, town));

// "Looked up 27 Nov 2026 on Google." and, when the month's searches are nearly used up, how many are left
function ipFindMeta(data) {
  const bits = [`Looked up ${itinWhen(data.fetched_at)} on Google${data.cached ? ', an earlier search that was kept, so it cost nothing' : ''}.`];
  if (Number.isFinite(data.searches_left) && data.searches_left <= 20) bits.push(`${data.searches_left} searches left this month.`);
  return ipNode('p', 'ip-sub ip-findmeta', bits.join(' '));
}

/* ---------- restaurants ---------- */

function ipFindFood(doc) {
  const find = ipFindState();
  const st = find.food || (find.food = { stop: '', q: '', busy: false, error: '', data: null, added: {} });
  const box = ipNode('div', 'ip-find');
  box.appendChild(el('h3', 'Find a place to eat'));
  const form = ipNode('form', 'ip-form ip-findform');
  const pick = ipStopPicker(doc);
  if (st.stop && [...pick.options].some((o) => o.value === st.stop)) pick.value = st.stop;
  const q = el('input');
  q.type = 'text';
  q.maxLength = 80;
  q.value = st.q;
  q.placeholder = 'What are you after? Rooftop dinner, cheap falafel…';
  q.setAttribute('aria-label', 'What kind of place');
  const go = ipNode('button', 'ip-primary is-small', st.busy ? 'Searching…' : 'Find restaurants');
  go.type = 'submit';
  go.disabled = st.busy;
  form.append(pick, q, go);
  form.addEventListener('submit', (e) => { e.preventDefault(); ipFindFoodRun(pick.value, q.value.trim()); });
  box.append(form, ipNode('p', 'ip-sub', 'Real places from Google Maps with their own ratings. Detour never makes a restaurant up.'), ipFindFoodResults(doc, st));
  return box;
}

async function ipFindFoodRun(stop, query) {
  const st = ipFindState().food;
  const trip = ipItem.id;
  Object.assign(st, { stop, q: query, busy: true, error: '', data: null, added: {} });
  ipRenderMain();
  try {
    const centre = await ipCentre(stop);
    if (!centre) throw new Error('Detour does not know where this city is yet, so it cannot search around it.');
    st.data = await itinFind('restaurants', { city: itinTown(stop), lat: centre.lat, lon: centre.lon, q: query });
  } catch (error) {
    st.error = error.message;
  }
  st.busy = false;
  if (ipFindHere(trip)) ipRenderMain();
}

function ipFindFoodResults(doc, st) {
  const out = ipNode('div', 'ip-found');
  out.setAttribute('aria-live', 'polite');
  if (st.busy) out.appendChild(ipNode('p', 'ip-sub', 'Searching Google Maps…'));
  if (st.error) out.appendChild(ipNode('p', 'ip-problem', st.error));
  if (!st.data) return out;
  if (!st.data.results.length) {
    out.appendChild(ipNode('p', 'ip-nothing', `Google found nothing for that near ${itinTown(st.stop)}. Try other words.`));
    return out;
  }
  out.appendChild(ipFindMeta(st.data));
  const list = ipNode('ul', 'ip-results');
  st.data.results.forEach((r, index) => list.appendChild(ipFindFoodRow(doc, st, r, index)));
  out.appendChild(list);
  return out;
}

function ipFindFoodRow(doc, st, r, index) {
  const li = el('li');
  const text = ipNode('div', 'ip-result-text');
  text.appendChild(ipLinkOut(r.name, ipFindLink(r, itinTown(st.stop))));
  const line = itinFoundLine(r);
  if (line) text.appendChild(ipNode('small', '', line));
  if (r.address) text.appendChild(ipNode('small', '', r.address));
  if (r.snippet) text.appendChild(ipNode('small', 'ip-snippet', r.snippet));
  const side = ipNode('div', 'ip-result-side');
  if (st.added[index]) {
    side.appendChild(ipNode('span', 'ip-added', st.added[index]));
  } else {
    const days = doc.days.map((d, i) => ({ d, i })).filter((x) => x.d.stop === st.stop);
    if (days.length) {
      const pick = el('select');
      pick.setAttribute('aria-label', `Which day for ${r.name}`);
      days.forEach(({ i }) => {
        const date = itinDayDate(doc, i);
        const o = el('option', `Day ${i + 1}${date ? ` · ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}`);
        o.value = String(i);
        pick.appendChild(o);
      });
      const add = ipNode('button', 'ip-primary is-small', 'Add to day');
      add.type = 'button';
      add.setAttribute('aria-label', `Add ${r.name} to the chosen day`);
      add.addEventListener('click', () => ipFindFoodAdd(st, r, index, Number(pick.value)));
      side.append(pick, add);
    }
    const keep = ipNode('button', 'ip-textbtn', 'Keep on list');
    keep.type = 'button';
    keep.setAttribute('aria-label', `Keep ${r.name} on the food list`);
    keep.addEventListener('click', () => ipFindFoodKeep(st, r, index));
    side.appendChild(keep);
  }
  li.append(text, side);
  return li;
}

// Puts the restaurant into a day as an ordinary place (with the position Google gave, so it is on the map at once)
function ipFindFoodAdd(st, r, index, dayIndex) {
  const doc = itinGet(ipItem.id);
  if (!doc || !st.data) return;
  const next = itinAddItem(doc, dayIndex, { kind: 'food', ...itinFoodFromResult(r, st.data), source: 'manual' });
  if (!next) {
    st.error = `Day ${dayIndex + 1} is full. Pick another day.`;
    ipRenderMain();
    return;
  }
  st.error = '';
  st.added[index] = `Added to day ${dayIndex + 1}`;
  ipChange(next);
}

function ipFindFoodKeep(st, r, index) {
  const doc = itinGet(ipItem.id);
  if (!doc || !st.data) return;
  const fields = itinFoodFromResult(r, st.data);
  const next = itinAddFood(doc, st.stop, fields.name, 'food', fields);
  if (!next) {
    st.error = `${r.name} is already planned or on the list.`;
    ipRenderMain();
    return;
  }
  st.error = '';
  st.added[index] = 'Kept on the list';
  ipChange(next);
}

/* ---------- hotels ---------- */

// One room's worth of people: Google prices a room for the adults in it, and a group books several
const ipFindAdults = () => Math.max(1, Math.min(2, (ipItem && ipItem.people) || 1));

function ipFindHotels(doc, stop) {
  const find = ipFindState();
  const st = find.hotels[stop.name] || (find.hotels[stop.name] = { open: false, q: '', busy: false, error: '', data: null });
  const box = ipNode('div', 'ip-find ip-findhotels');
  if (!st.open) {
    const open = ipNode('button', 'ip-textbtn', 'Find hotels with prices');
    open.type = 'button';
    open.addEventListener('click', () => { st.open = true; ipRenderMain(); });
    box.appendChild(open);
    return box;
  }
  const close = ipNode('button', 'ip-textbtn', 'Close');
  close.type = 'button';
  close.addEventListener('click', () => { st.open = false; ipRenderMain(); });
  if (!stop.checkin) {
    box.append(ipNode('p', 'ip-sub', 'Hotel prices need dates. Give the trip a start date first, then search here.'), close);
    return box;
  }
  const short = (iso) => parseIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const adults = ipFindAdults();
  const form = ipNode('form', 'ip-form ip-findform');
  const q = el('input');
  q.type = 'text';
  q.maxLength = 80;
  q.value = st.q;
  q.placeholder = 'Anything in particular? Near the old town, with a pool…';
  q.setAttribute('aria-label', `What kind of hotel in ${itinTown(stop.name)}`);
  const go = ipNode('button', 'ip-primary is-small', st.busy ? 'Searching…' : 'Search hotels');
  go.type = 'submit';
  go.disabled = st.busy;
  form.append(q, go, close);
  form.addEventListener('submit', (e) => { e.preventDefault(); ipFindHotelsRun(stop, q.value.trim()); });
  box.append(form, ipNode('p', 'ip-sub', `Real hotels from Google Hotels for ${short(stop.checkin)} – ${short(stop.checkout)}, priced for ${adults} ${adults === 1 ? 'adult' : 'adults'} in one room.`));
  const out = ipNode('div', 'ip-found');
  out.setAttribute('aria-live', 'polite');
  if (st.busy) out.appendChild(ipNode('p', 'ip-sub', 'Searching Google Hotels…'));
  if (st.error) out.appendChild(ipNode('p', 'ip-problem', st.error));
  if (st.data && !st.data.results.length) out.appendChild(ipNode('p', 'ip-nothing', `Google found no hotels for those dates near ${itinTown(stop.name)}. Try other words.`));
  if (st.data && st.data.results.length) {
    out.appendChild(ipFindMeta(st.data));
    const list = ipNode('ul', 'ip-results');
    st.data.results.forEach((r) => list.appendChild(ipFindHotelRow(stop, st, r)));
    out.appendChild(list);
    const foot = ipNode('p', 'ip-sub', 'Prices are Google\'s estimates for these dates. Check the price on the booking site before you pay.');
    if (st.data.google_url) foot.append(document.createTextNode(' '), ipLinkOut('See them on Google Hotels', st.data.google_url));
    out.appendChild(foot);
  }
  box.appendChild(out);
  return box;
}

async function ipFindHotelsRun(stop, query) {
  const st = ipFindState().hotels[stop.name];
  const trip = ipItem.id;
  Object.assign(st, { q: query, busy: true, error: '', data: null });
  ipRenderMain();
  try {
    const centre = await ipCentre(stop.name);
    if (!centre) throw new Error('Detour does not know where this city is yet, so it cannot search around it.');
    st.data = await itinFind('hotels', {
      city: itinTown(stop.name), lat: centre.lat, lon: centre.lon, checkin: stop.checkin, checkout: stop.checkout,
      adults: String(ipFindAdults()), q: query, currency: currency.code,
    });
  } catch (error) {
    st.error = error.message;
  }
  st.busy = false;
  if (ipFindHere(trip)) ipRenderMain();
}

function ipFindHotelRow(stop, st, r) {
  const li = el('li');
  const text = ipNode('div', 'ip-result-text');
  text.appendChild(ipLinkOut(r.name, ipFindLink(r, itinTown(stop.name))));
  const bits = [r.stars ? `${r.stars}-star` : '', r.rating ? `★ ${r.rating}${r.reviews ? ` (${r.reviews.toLocaleString('en')})` : ''}` : '', r.type || ''].filter(Boolean);
  if (bits.length) text.appendChild(ipNode('small', '', bits.join(' · ')));
  const side = ipNode('div', 'ip-result-side');
  const price = ipNode('div', 'ip-price');
  if (r.per_night) {
    price.append(ipNode('strong', '', itinMoney(r.per_night, r.currency)), ipNode('small', '', 'a night'));
    if (r.total) price.appendChild(ipNode('small', '', `${itinMoney(r.total, r.currency)} for ${stop.nights} ${stop.nights === 1 ? 'night' : 'nights'}`));
  } else {
    price.appendChild(ipNode('small', '', 'No price for these dates'));
  }
  const choose = ipNode('button', 'ip-primary is-small', 'Choose');
  choose.type = 'button';
  choose.setAttribute('aria-label', `Choose ${r.name} for ${itinTown(stop.name)}`);
  choose.addEventListener('click', () => {
    const doc = itinGet(ipItem.id);
    if (!doc) return;
    ipState.hotelEdit = null;
    st.open = false;
    ipChange(itinSetHotel(doc, stop.name, itinHotelFromResult(r, st.data)));
  });
  side.append(price, choose);
  li.append(text, side);
  return li;
}
