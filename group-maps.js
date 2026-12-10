/* Map pages: the Visa map and Meet half way. Each has one passenger picker (the same rows as Plan my trip).
   Every passenger with an origin shows on the map as a dot with a bubble and a cross to remove them.
   Visa rules are in visa.js. Flight prices are placeholder fares, kept for the session. */

// Outline names that differ from the names in the country list.
const OUTLINE_ALIAS = {
  'The Bahamas': 'Bahamas',
  'Ivory Coast': "Côte d'Ivoire",
  'Democratic Republic of the Congo': 'Congo (DRC)',
  'Republic of the Congo': 'Congo (Republic)',
  'Czech Republic': 'Czechia',
  'Guinea Bissau': 'Guinea-Bissau',
  Macedonia: 'North Macedonia',
  'Republic of Serbia': 'Serbia',
  Swaziland: 'Eswatini',
  'East Timor': 'Timor-Leste',
  'United Republic of Tanzania': 'Tanzania',
  'United States of America': 'United States',
  'West Bank': 'Palestine',
};

const VISA_COLOURS = { free: '#1f9e83', electronic: '#8cc98a', visa: '#c62839', banned: '#6d6c66' };
const VISA_BASE = '#d9d8d2';
const LEGEND_ITEMS = [
  ['free', 'Visa free for everyone'],
  ['electronic', 'e-Visa or ETA'],
  ['visa', 'Visa needed'],
  ['banned', 'Not allowed for someone'],
];

function newPassenger(n) {
  return { name: `Passenger ${n}`, origin: null, nationalities: [] };
}

function outlineName(name) {
  return OUTLINE_ALIAS[name] || name;
}

function outlineCode(name) {
  return codeOfCountry(outlineName(name));
}

// Fares from one origin to every city. They come from the server (api.js, ensureFares) when a passenger is added.
// If the server was not reachable, placeholder fares are used instead. Kept for the session, so a price does not
// change each time a card opens.
const fareCache = new Map();
function faresFrom(origin) {
  const fromServer = apiFareCache.get(origin.name);
  if (fromServer) return fromServer.fares;
  if (!fareCache.has(origin.name)) fareCache.set(origin.name, randomFares(origin, CITIES));
  return fareCache.get(origin.name);
}

// The average cost of flying the whole group to the cities of one country, and its cheapest city.
function countryPrice(countryName, travellers) {
  const cities = destinationPool().filter((c) => c.country === countryName);
  const people = travellers.filter((t) => t.origin);
  if (!cities.length || !people.length) return null;
  const totals = cities.map((city) => {
    const flights = people.map((t) => {
      if (city.name === t.origin.name) return 0;
      const fare = faresFrom(t.origin).get(city.name);
      return fare ? fare.flight : null;
    });
    if (flights.some((f) => f === null)) return null;
    return { city, total: flights.reduce((a, b) => a + b, 0) };
  }).filter(Boolean);
  if (!totals.length) return null;
  const cheapest = totals.reduce((best, item) => (item.total < best.total ? item : best), totals[0]);
  const average = totals.reduce((sum, item) => sum + item.total, 0) / totals.length;
  return { cheapest: cheapest.city, total: average, perPerson: average / people.length, count: people.length, cheapestTotal: cheapest.total, cheapestPerPerson: cheapest.total / people.length };
}

function priceText(price, travellers) {
  if (!price) {
    return travellers.some((t) => t.origin)
      ? 'No flight prices for this country yet.'
      : 'Add where people fly from to see prices.';
  }
  const people = price.count === 1 ? '1 person' : `${price.count} people`;
  return `Average ${euro(price.perPerson)} per person · ${euro(price.total)} for ${people}`;
}

// Opens Book flights with the first passenger's city and the cheapest city in the country.
function bookFlight(price, travellers) {
  const first = travellers.find((t) => t.origin);
  if (!price || !first) return;
  openBookFlights({ travellers, to: price.cheapest.name });
}

function nationalityText(traveller) {
  return traveller.nationalities.length
    ? traveller.nationalities.map((c) => c.name).join(', ')
    : 'No passport yet';
}

// A dot where each passenger with an origin is. A bubble shows their name and nationality, with a cross to remove them.
// A dot where each passenger with an origin is. Their bubble, with name, nationality and a cross, sits below the dot.
function drawPassengerPins(layer, remove, travellers, red) {
  layer.clearLayers();
  travellers.forEach((traveller) => {
    if (!traveller.origin) return;
    const pin = el('div');
    pin.className = red ? 'pax-pin is-meet' : 'pax-pin';
    const dot = el('span');
    dot.className = 'pax-dot';
    const bubble = el('div');
    bubble.className = 'pax-bubble';
    const cross = el('button', '×');
    cross.type = 'button';
    cross.className = 'pax-remove';
    cross.setAttribute('aria-label', `Remove ${traveller.name}`);
    cross.addEventListener('click', () => remove(traveller));
    bubble.append(el('strong', traveller.name), el('span', nationalityText(traveller)), cross);
    pin.append(dot, bubble);
    L.DomEvent.disableClickPropagation(pin);
    L.marker([traveller.origin.lat, traveller.origin.lon], {
      keyboard: false,
      icon: L.divIcon({ className: 'pax-marker', html: pin, iconSize: [0, 0], iconAnchor: [0, 0] }),
    }).addTo(layer);
  });
}

function legendRow() {
  return LEGEND_ITEMS.map(([group, label]) => {
    const item = el('span');
    const swatch = el('i');
    swatch.style.background = VISA_COLOURS[group];
    item.append(swatch, el('span', label));
    return item;
  });
}

/* ---------- Visa map ---------- */

// Takes a passenger off the list and renumbers the default names
function removePassenger(list, traveller) {
  const at = list.indexOf(traveller);
  if (at >= 0) list.splice(at, 1);
  list.forEach((t, i) => {
    if (/^Passenger \d+$/.test(t.name)) t.name = `Passenger ${i + 1}`;
  });
}

// One passenger form: name, passports and flies from. Add puts the passenger on the map and resets the form for the next one.
// The form can fold into a single button (compact). It opens again when the button is pressed,
// or, with autoCollapse, folds away when the pointer moves off it onto the map or elsewhere.
function passengerBuilder({ travellers, max, onChange, compactLabel, autoCollapse = false, extraSummary = () => [], addOutside = false }) {
  const root = el('div');
  root.className = 'pax-builder';
  // Folded, the form is a thin see-through strip with the key facts: Dates | Josemaría | Passenger from Ecuador
  const compact = el('button');
  compact.type = 'button';
  compact.className = 'pax-strip';
  compact.setAttribute('aria-label', compactLabel);
  const MAX_NAMED = 4;
  function passengerLabel(t) {
    if (t.name && !/^Passenger \d+$/.test(t.name)) return t.name;
    if (t.nationalities.length) return `Passenger from ${t.nationalities[0].name}`;
    if (t.origin) return `Passenger in ${t.origin.name}`;
    return t.name;
  }
  function drawStrip() {
    const parts = [...extraSummary()];
    if (!travellers.length) parts.push('Add passengers');
    else if (travellers.length > MAX_NAMED) parts.push(`${travellers.length} passengers`);
    else travellers.forEach((t) => parts.push(passengerLabel(t)));
    compact.replaceChildren(...parts.map((text) => el('span', text)));
  }
  const form = el('div');
  form.className = 'pax-form';
  const draftBox = el('div');
  const note = el('p');
  note.className = 'map-note';
  const add = el('button', 'Add passenger');
  add.type = 'button';
  add.className = 'pill solid';
  const actions = el('div');
  actions.className = 'map-actions';
  // addOutside: the caller puts the Add passenger button in a row of its own (Meet half way: beside the dates)
  if (addOutside) actions.append(note);
  else actions.append(note, add);
  form.append(draftBox, actions);
  root.append(compact, form);

  let draft = newPassenger(travellers.length + 1);

  function refreshAdd() {
    const full = travellers.length >= max;
    add.disabled = full || !draft.origin;
    if (full) note.textContent = `You can add up to ${max} passengers.`;
    else note.textContent = '';
  }

  function resetDraft() {
    dropPopsWithin(draftBox);
    draft = newPassenger(travellers.length + 1);
    draftBox.replaceChildren(paxRow(draft, true, resetDraft, [draft], refreshAdd, 'auto'));
    refreshAdd();
  }

  add.addEventListener('click', async () => {
    if (add.disabled) return;
    add.disabled = true; // no second click while the prices load
    const passenger = draft;
    await ensureFares(passenger.origin);
    travellers.push(passenger);
    resetDraft();
    onChange();
    drawStrip();
  });

  compact.addEventListener('click', () => root.classList.remove('is-collapsed'));

  if (autoCollapse) {
    // Stays open while a pop-up of this form is open or a field has focus
    const busy = () => [...pops.values()].some((entry) => root.contains(entry.anchor));
    let foldTimer = null;
    document.addEventListener('pointermove', (event) => {
      if (!root.isConnected) return;
      let inside = root.contains(event.target);
      pops.forEach((entry, node) => {
        if (root.contains(entry.anchor) && node.contains(event.target)) inside = true;
      });
      if (inside) {
        // The pointer is back on the form: keep it open
        clearTimeout(foldTimer);
        foldTimer = null;
        root.classList.remove('is-collapsed');
      } else if (!foldTimer && !root.classList.contains('is-collapsed')) {
        // The pointer has left the form: fold it away three seconds later, unless it comes back first
        foldTimer = setTimeout(() => {
          foldTimer = null;
          if (!busy()) {
            if (root.contains(document.activeElement)) document.activeElement.blur();
            drawStrip();
            root.classList.add('is-collapsed');
          }
        }, 3000);
      }
    });
  }

  resetDraft();
  drawStrip();
  return {
    node: root,
    addButton: add,
    collapse() {
      drawStrip();
      root.classList.add('is-collapsed');
    },
    refresh: drawStrip,
  };
}

const visaState = {
  map: null,
  layer: null,
  pins: null,
  checks: new Map(),
  builder: null,
  travellers: [],
};

// Works out every country's answer for the group, once per change.
function refreshVisaChecks() {
  visaState.checks = new Map();
  VISA_ORDER.forEach((code) => visaState.checks.set(code, groupCheck(visaState.travellers, code)));
}

// The country whose card is open is filled in blue
let pickedCountry = null;
function pickCountry(name) {
  const before = pickedCountry;
  pickedCountry = name || null;
  if (!visaState.layer) return;
  visaState.layer.eachLayer((l) => {
    const n = l.feature.properties.name;
    if (n === before || n === pickedCountry) visaState.layer.resetStyle(l);
  });
}

function visaStyle(feature) {
  const style = visaBaseStyle(feature);
  return feature.properties.name === pickedCountry ? { ...style, fillColor: '#8cbbe8', fillOpacity: 1, color: '#1f1f1d', weight: 1.6 } : style;
}

function visaBaseStyle(feature) {
  if (typeof exploreStyle === 'function') return exploreStyle(feature);
  const code = outlineCode(feature.properties.name);
  const check = code ? visaState.checks.get(code) : null;
  const group = check ? check.group : null;
  return {
    color: '#f7f6f2',
    weight: 0.8,
    fillOpacity: 1,
    fillColor: group ? VISA_COLOURS[group] : VISA_BASE,
  };
}

// The details for one country: what the group needs, each passenger's answer and the price.
function visaBody(feature) {
  const name = feature.properties.name;
  const box = el('div');
  box.className = 'map-tip-body';
  box.appendChild(el('strong', name));
  const code = outlineCode(name);
  const check = code ? visaState.checks.get(code) : null;
  if (!check) {
    box.appendChild(el('p', 'No visa data for this country.'));
  } else if (!check.group) {
    box.appendChild(el('p', 'Add passports above to see the rules.'));
  } else {
    box.appendChild(el('p', GROUP_TEXT[check.group]));
    check.results.forEach(({ traveller, check: answer }) => {
      box.appendChild(el('p', `${traveller.name}: ${checkText(answer, traveller)}`));
    });
  }
  box.appendChild(el('p', priceText(countryPrice(outlineName(name), visaState.travellers), visaState.travellers)));
  return box;
}

// A country as a map card, like the ones on Find destinations: picture, then the visa answer, then prices
function visaMapCard(feature, withBook, inList = false) {
  const name = feature.properties.name;
  const code = outlineCode(name);
  const check = code ? visaState.checks.get(code) : null;

  const visa = el('div');
  visa.className = 'visa-card-visa';
  if (!check) {
    visa.appendChild(el('p', 'No visa data for this country.'));
  } else if (!check.group) {
    visa.appendChild(el('p', 'Add passports to see the rules.'));
  } else {
    const pill = el('span', GROUP_TEXT[check.group]);
    pill.className = 'visa-pill';
    pill.style.setProperty('--tone', VISA_COLOURS[check.group]);
    visa.appendChild(pill);
    check.results.forEach(({ traveller, check: answer }) => {
      const row = el('p');
      row.append(el('strong', traveller.name), ` ${checkText(answer, traveller)}`);
      visa.appendChild(row);
    });
  }

  const price = countryPrice(outlineName(name), visaState.travellers);
  const explore = typeof exploreFactsBox === 'function';
  const prices = el('div');
  prices.className = 'visa-card-prices';
  if (price && !explore) {
    const stats = el('div');
    stats.className = 'pop-stats';
    stats.append(statBox('Flights, per person', euro(price.perPerson)), statBox(`Group of ${price.count}`, euro(price.total)));
    prices.appendChild(stats);
  } else if (!price) {
    const note = el('p', priceText(null, visaState.travellers));
    note.className = 'pop-note';
    prices.appendChild(note);
  }

  const extra = explore ? [exploreFactsBox(feature, price), visa, prices] : [visa, prices];
  const where = explore ? exploreWhere(outlineName(name), price) : (price ? price.cheapest : CITIES.find((c) => c.country === outlineName(name)));
  if (withBook && explore) {
    // Explore the map: a country has two ways on, its itinerary and a closer look at its cities
    const row = el('div');
    row.className = 'explore-actions explore-country-actions';
    if (where) row.appendChild(itineraryButton({ stops: [where], nights: 4, travellers: visaState.travellers }));
    const zoom = el('button');
    zoom.type = 'button';
    zoom.className = 'itin-btn is-solid explore-zoom';
    zoom.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5M11 8.5v5M8.5 11h5"/></svg>';
    zoom.appendChild(el('span', 'Explore country'));
    zoom.addEventListener('click', (event) => {
      event.stopPropagation();
      const layer = countryCard.layer;
      closeCountryCard();
      if (typeof exploreZoomTo === 'function') exploreZoomTo(feature, layer);
    });
    row.appendChild(zoom);
    // the whole country, planned with the AI: the route, nights in each city, trains between them, then the days and the flights
    if (typeof planCountryWithAi === 'function') {
      const plan = el('button');
      plan.type = 'button';
      plan.className = 'itin-btn explore-plan-ai';
      plan.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l1.6 4.4 4.4 1.6-4.4 1.6L12 15.5l-1.6-4.4L6 9.5l4.4-1.6z"/><path d="M18.5 15l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>';
      plan.appendChild(el('span', `Plan a ${outlineName(name)} trip with AI`));
      plan.addEventListener('click', (event) => {
        event.stopPropagation();
        closeCountryCard();
        planCountryWithAi(outlineName(name));
      });
      row.appendChild(plan);
    }
    extra.push(row);
  }
  if (withBook && !explore && where) extra.push(itineraryButton({ stops: [where], nights: 4, travellers: visaState.travellers }));
  if (withBook && !explore) {
    // Book, with the bookmark beside it as a black round button
    const bookRow = el('div');
    bookRow.className = 'map-book-row';
    const book = el('button', 'Book');
    book.type = 'button';
    book.className = 'pill solid map-book';
    book.disabled = !price;
    book.addEventListener('click', () => {
      closeCountryCard();
      bookFlight(price, visaState.travellers);
    });
    bookRow.appendChild(book);
    if (where) {
      const keep = saveButton({ stops: [where], nights: 4, travellers: visaState.travellers }, null);
      keep.classList.add('is-dark');
      bookRow.appendChild(keep);
    }
    extra.push(bookRow);
  }
  // the picture is the city's (the country's own page would show its flag)
  const picture = where ? (where.wiki || String(where.name).replace(/\s*\(.*?\)\s*/g, ' ').trim()) : outlineName(name);
  const card = makeCard({
    wiki: picture,
    title: name,
    subtitle: where ? `${String(where.name).replace(/\s*\([A-Z]{3}\)\s*$/, "")}${price ? ` · from ${euro(price.cheapestPerPerson)}` : ''}` : null,
    extra,
    onClose: withBook && !inList ? closeCountryCard : null,
  });
  // the country's details are still on their way: its buttons wait with them
  if (card.querySelector('.explore-facts[data-loading]')) card.classList.add('is-loading-info');
  return card;
}

// The country card opens in the top right of the map. It is lifted above the page, so no panel covers it.
const countryCard = { node: null, event: null };

// The bubble opens under the search bar (and the list/map toggle), never over them
function cornerCardTop(mapBox) {
  let top = Math.max(mapBox.top, 90) + 66;
  document.querySelectorAll('.map-controls .sbar, .explore-float .sbar, .explore-float, .mv-toggle').forEach((node) => {
    const r = node.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.bottom > mapBox.top && r.top < mapBox.top + 260) top = Math.max(top, r.bottom + 12);
  });
  return top;
}

function closeCountryCard() {
  if (countryCard.node) countryCard.node.remove();
  countryCard.node = null;
  countryCard.event = null;
  countryCard.layer = null;
  pickCountry(null);
}

// A pinned card ends above the AI bar, never over it
function cornerCardMax(top) {
  // the bar of the map's own panel (.ai-dock) or the floating one, whichever is on screen
  let limit = window.innerHeight - 24;
  document.querySelectorAll('.helper-float, [data-tool-panel]:not([hidden]) .ai-dock').forEach((bar) => {
    const r = bar.getBoundingClientRect();
    if (r.height > 0 && r.width > 0 && r.top > top) limit = Math.min(limit, r.top);
  });
  return Math.max(160, limit - 14 - top);
}

// Keeps a pinned corner card above the AI bar when the window or the bar changes size (an answer opening above the bar)
function refitCornerCard() {
  const card = countryCard.node;
  if (!card || !card.isConnected) return;
  card.style.maxHeight = `${cornerCardMax(parseFloat(card.style.top) || 0)}px`;
}
window.addEventListener('resize', refitCornerCard);
if (typeof ResizeObserver === 'function') {
  const dockWatch = new ResizeObserver(refitCornerCard);
  document.querySelectorAll('.ai-dock').forEach((dock) => dockWatch.observe(dock));
}

function openCountryCard(feature, domEvent) {
  closeCountryCard();
  hideHoverCard();
  const card = el('div');
  card.className = 'float-card is-corner is-pinned';
  card.style.zIndex = POP_Z;
  card.appendChild(visaMapCard(feature, true));
  document.body.appendChild(card);
  // Top right of the map, below the page heading and clear of the zoom buttons
  const mapBox = $('visa-map').getBoundingClientRect();
  const top = cornerCardTop(mapBox);   // below the map and list toggle and below the search bar
  Object.assign(card.style, {
    position: 'fixed',
    width: '320px',
    right: `${Math.max(16, window.innerWidth - Math.min(mapBox.right, window.innerWidth) + 20)}px`,
    top: `${top}px`,
    left: 'auto',
    bottom: 'auto',
    maxHeight: `${cornerCardMax(top)}px`,
  });
  countryCard.node = card;
  countryCard.event = domEvent;
  pickCountry(feature.properties.name);
}

// A click anywhere else closes the card. The click that opened it is ignored.
document.addEventListener('click', (event) => {
  const card = countryCard.node;
  if (!card || event === countryCard.event || card.contains(event.target)) return;
  // the AI button and the AI bar leave the card open (the card makes room for the bar)
  if (event.target.closest && event.target.closest('.pn-tabs, .ai-dock, .helper-float, .ai-reply, .pn-ai-sheet')) return;
  closeCountryCard();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeCountryCard();
});

// Hovering a country shows the same details in the bottom left corner, above the map's panels.
// A card pinned by a click stays until another click or a move of the map.
const hoverCard = { node: null };

function hideHoverCard() {
  if (hoverCard.node) hoverCard.node.remove();
  hoverCard.node = null;
}

function showHoverCard(feature, event) {
  hideHoverCard();
  if (!canHover()) return;
  if (countryCard.node) return;
  const card = el('div');
  card.className = 'float-card is-hover';   // a short preview: the click opens the whole card
  card.style.zIndex = POP_Z;
  card.style.position = 'fixed';
  card.appendChild(visaMapCard(feature, false));
  document.body.appendChild(card);
  hoverCard.node = card;
  if (event) moveHoverCard(event);
}

// Any map card as a hover card that follows the pointer
function showMapHover(node, event) {
  hideHoverCard();
  if (!canHover()) return;
  if (countryCard.node) return;
  const card = el('div');
  card.className = 'float-card';
  card.style.zIndex = POP_Z;
  card.style.position = 'fixed';
  card.appendChild(node);
  document.body.appendChild(card);
  hoverCard.node = card;
  if (event) moveHoverCard(event);
}

// Any map card pinned in the top right corner of a map, with its picture on top
function openCornerCard(node, mapId, domEvent) {
  closeCountryCard();
  hideHoverCard();
  const card = el('div');
  card.className = 'float-card is-corner is-pinned';
  card.style.zIndex = POP_Z;
  card.appendChild(node);
  document.body.appendChild(card);
  const mapBox = $(mapId).getBoundingClientRect();
  const top = cornerCardTop(mapBox);   // below the map and list toggle and below the search bar
  Object.assign(card.style, {
    position: 'fixed',
    width: '320px',
    right: `${Math.max(16, window.innerWidth - Math.min(mapBox.right, window.innerWidth) + 20)}px`,
    top: `${top}px`,
    left: 'auto',
    bottom: 'auto',
    maxHeight: `${cornerCardMax(top)}px`,
  });
  countryCard.node = card;
  countryCard.event = domEvent;
}

// The hover card follows the pointer, a little below and to the right (to the left near the edge)
function moveHoverCard(event) {
  const card = hoverCard.node;
  if (!card || !event) return;
  const w = card.offsetWidth || 300;
  const h = card.offsetHeight || 200;
  const x = event.clientX + 18 + w > window.innerWidth - 12 ? event.clientX - 18 - w : event.clientX + 18;
  const y = Math.min(event.clientY + 18, window.innerHeight - h - 12);
  card.style.left = `${Math.max(12, x)}px`;
  card.style.top = `${Math.max(12, y)}px`;
}

function removeVisa(traveller) {
  if (typeof exploreRemove === 'function' && exploreState.travs) { exploreRemove(traveller); return; }
  removePassenger(visaState.travellers, traveller);
  refreshVisa();
}

function refreshVisa() {
  if (visaState.builder) visaState.builder.refresh();
  refreshVisaChecks();
  if (visaState.layer) visaState.layer.setStyle(visaStyle);
  drawPassengerPins(visaState.pins, removeVisa, visaState.travellers, false);
  if (typeof exploreLegend === 'function' && exploreState.travs) exploreLegend();
}

function buildVisaPanel() {
  buildExplore();
  if (typeof exploreLegend === 'function') exploreLegend();
}

/* The countries' names, small, on the Explore map: the big ones from the world view, more as it zooms in, never two on top of
   each other; hidden while a country's cities are shown, so the city names have the room */
const EXPLORE_SHORT_NAMES = {
  'Democratic Republic of the Congo': 'DR Congo', 'Republic of the Congo': 'Congo', 'Central African Republic': 'C. African Rep.',
  'United States of America': 'United States', 'Bosnia and Herzegovina': 'Bosnia', 'United Republic of Tanzania': 'Tanzania',
  'Dominican Republic': 'Dominican Rep.', 'Papua New Guinea': 'Papua N. Guinea', 'United Arab Emirates': 'UAE', 'Equatorial Guinea': 'Eq. Guinea',
  'North Macedonia': 'N. Macedonia', 'Republic of Serbia': 'Serbia', 'Czech Republic': 'Czechia', 'Western Sahara': 'W. Sahara', 'South Sudan': 'S. Sudan',
};

function exploreCountryNames(data) {
  const map = visaState.map;
  if (!map || typeof labelAnchor !== 'function') return;
  map.createPane('exploreNames').style.zIndex = '450';
  map.getPane('exploreNames').style.pointerEvents = 'none';
  const group = L.layerGroup().addTo(map);
  const all = data.features.map((feature) => {
    const anchor = labelAnchor(feature.geometry);
    const name = EXPLORE_SHORT_NAMES[feature.properties.name] || feature.properties.name;
    const marker = L.marker([anchor.lat, anchor.lon], {
      pane: 'exploreNames', interactive: false, keyboard: false,
      icon: L.divIcon({ className: 'country-name explore-cname', html: `<span>${name.replace(/[<>&]/g, '')}</span>`, iconSize: null }),
    });
    // big countries first, from one zoom earlier than the trip map shows them
    const minZoom = anchor.area > 120 ? 2 : anchor.area > 25 ? 3 : anchor.area > 4 ? 4 : 5;
    return { marker, minZoom, area: anchor.area, name, latlng: L.latLng(anchor.lat, anchor.lon) };
  }).sort((a, b) => b.area - a.area);
  const paint = () => {
    const zoom = map.getZoom();
    const cities = typeof exploreDots !== 'undefined' && exploreDots.layer && exploreDots.layer.getLayers().length;
    const kept = [];
    all.forEach((c) => {
      let show = !cities && zoom >= c.minZoom;
      if (show) {
        // a box for the name, about 5.6px a letter at 10px: dropped when it would cover a bigger country's name
        const pt = map.latLngToContainerPoint(c.latlng);
        const w = c.name.length * 5.6 + 6;
        const box = [pt.x - w / 2, pt.y - 7, pt.x + w / 2, pt.y + 7];
        show = !kept.some((k) => box[0] < k[2] && box[2] > k[0] && box[1] < k[3] && box[3] > k[1]);
        if (show) kept.push(box);
      }
      if (show && !group.hasLayer(c.marker)) group.addLayer(c.marker);
      if (!show && group.hasLayer(c.marker)) group.removeLayer(c.marker);
    });
  };
  map.on('zoomend moveend resize', paint);
  map.on('layeradd layerremove', () => { clearTimeout(paint.t); paint.t = setTimeout(paint, 30); });
  paint();
}

function ensureVisaMap(fresh = false) {
  if (!visaState.map) {
    visaState.map = L.map('visa-map', {
      zoomControl: false,
      attributionControl: false,
      minZoom: 2,
      maxBounds: [[-85, -200], [85, 200]],
    }).setView([25, 10], 2);
    visaState.pins = L.layerGroup().addTo(visaState.map);
    // The pinned card stays while the map is zoomed or moved; a click elsewhere or its cross closes it
    visaState.map.on('movestart', () => {
      hideHoverCard();
    });
    visaState.map.on('zoomend', () => {
      if (visaState.map.getZoom() < 3 && typeof exploreClearDots === 'function') exploreClearDots();
    });
    buildVisaPanel();
    loadOutlines().then((data) => {
      visaState.layer = L.geoJSON(data, {
        style: visaStyle,
        onEachFeature: (feature, layer) => {
          layer.on('click', (event) => {
            openCountryCard(feature, event.originalEvent);
            countryCard.layer = layer;   // Explore country zooms in from the card
          });
          layer.on('mouseover', (event) => {
            if (!canHover()) return;
            layer.setStyle({ color: '#1f1f1d', weight: 1.2 });
            showHoverCard(feature, event.originalEvent);
          });
          layer.on('mousemove', (event) => moveHoverCard(event.originalEvent));
          layer.on('mouseout', () => {
            visaState.layer.resetStyle(layer);
            hideHoverCard();
          });
        },
      }).addTo(visaState.map);
      refreshVisa();
      exploreCountryNames(data);
      if (typeof exploreOutlinesReady === 'function') exploreOutlinesReady();
    });
  }
  else if (fresh) {
    // opening Explore again starts from the whole world, not the country left zoomed last time
    if (typeof closeCountryCard === 'function') closeCountryCard();
    if (typeof exploreClearDots === 'function') exploreClearDots();
    pickCountry(null);
    visaState.map.setView([25, 10], 2, { animate: false });
  }
  setTimeout(() => visaState.map.invalidateSize(), 0);
}

/* ---------- Meet half way ---------- */

const meetState = {
  map: null,
  pins: null,
  results: null,
  range: { from: '', to: '' },
  travellers: [],
  builder: null,
  note: null,
  fitFor: 0,        // the number of passengers the map was last zoomed for
};

function removeMeet(traveller) {
  removePassenger(meetState.travellers, traveller);
  refreshMeet();
}

// Changing the passengers puts the old results away, and the middle is found again at once.
function refreshMeet() {
  if (meetState.builder) meetState.builder.refresh();
  drawPassengerPins(meetState.pins, removeMeet, meetState.travellers, true);
  meetState.note.textContent = '';
  findMiddle();
}

function buildMeetPanel() {
  const panel = $('meet-float');

  // Dates first: a calendar in a popover, like the one on Book flights.
  // A start and an end close it by themselves; one date and a click outside means no return date.
  const dates = el('div');
  dates.className = 'meet-dates';
  const trigger = el('button');
  trigger.type = 'button';
  trigger.className = 'pill meet-dates-btn';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v14H4zM4 10h16M9 3v4M15 3v4"/></svg>';
  const triggerText = el('span');
  trigger.appendChild(triggerText);
  const pop = el('div');
  pop.className = 'pop pop-cal align-left';
  pop.setAttribute('role', 'dialog');
  pop.hidden = true;
  const calBox = el('div');
  pop.appendChild(calBox);
  dates.append(trigger, pop);
  const label = () => {
    const { from, to } = meetState.range;
    triggerText.textContent = from && to ? `${shortDate(from)} – ${shortDate(to)}` : from ? `From ${shortDate(from)}` : 'Pick dates';
  };
  const setDatesOpen = makePopover(dates, trigger, pop, label);
  makeRangeCalendar(calBox, meetState.range, () => {
    label();
    if (meetState.range.from && meetState.range.to) setDatesOpen(false);
  });
  label();

  // Then one passenger form, with as many passengers as you add. The middle is found by itself.
  meetState.builder = passengerBuilder({
    travellers: meetState.travellers,
    max: 6,
    onChange: refreshMeet,
    compactLabel: 'Show the passengers',
    autoCollapse: true,
    addOutside: true,
    // The dates lead the folded strip: 1–5 Dec
    extraSummary: () => {
      const { from, to } = meetState.range;
      if (from && to) return [`${shortDate(from)} – ${shortDate(to)}`];
      if (from) return [`From ${shortDate(from)}`];
      return ['Any dates'];
    },
  });

  meetState.note = el('p');
  meetState.note.className = 'map-note';

  // One row on top: the dates button takes the width, Add passenger sits at its right
  const top = el('div');
  top.className = 'map-actions meet-top';
  top.append(dates, meetState.builder.addButton);
  const bottom = el('div');
  bottom.className = 'map-actions';
  bottom.appendChild(meetState.note);
  panel.replaceChildren(top, meetState.builder.node, bottom);
}

function ensureMeetMap() {
  if (!meetState.map) {
    meetState.map = L.map('meet-map', { zoomControl: false, attributionControl: false, minZoom: 2 }).setView([30, 30], 3);
    loadOutlines().then((data) => {
      L.geoJSON(data, {
        interactive: false,
        style: { color: '#f7f6f2', weight: 0.8, fillColor: '#cfcec8', fillOpacity: 1 },
      }).addTo(meetState.map);
    });
    meetState.results = L.layerGroup().addTo(meetState.map);
    meetState.map.on('movestart', () => {
      hideHoverCard();
    });
    meetState.pins = L.layerGroup().addTo(meetState.map);
    buildMeetPanel();
  }
  setTimeout(() => meetState.map.invalidateSize(), 0);
}

// One dot for a meeting city, with the cost of flying everyone there. The cheapest is filled in.
function drawMeetDot({ city, parts, total }, best) {
  const pin = el('div');
  pin.className = best ? 'meet-pin is-best' : 'meet-pin';
  const dot = el('span');
  dot.className = 'meet-dot';
  const label = el('span', `${city.name} ${euro(total)}`);
  label.className = 'meet-label';
  pin.append(dot, label);
  const marker = L.marker([city.lat, city.lon], {
    keyboard: false,
    icon: L.divIcon({ className: 'meet-marker', html: pin, iconSize: [0, 0], iconAnchor: [0, 0] }),
  }).addTo(meetState.results);
  const item = { city, parts, total };
  marker.on('mouseover', (event) => showMapHover(meetCityCard(item, false), event.originalEvent));
  marker.on('mousemove', (event) => moveHoverCard(event.originalEvent));
  marker.on('mouseout', hideHoverCard);
  marker.on('click', (event) => {
    if (event.originalEvent) event.originalEvent.stopPropagation();
    openCornerCard(meetCityCard(item, true), 'meet-map', event.originalEvent);
  });
}

// A meeting city as a map card: picture, what the group pays, the visas, each flight and the highlights
function meetCityCard({ city, parts, total }, pinned) {
  const travellers = parts.map((p) => p.traveller);
  const people = travellers.length;

  const visa = el('div');
  visa.className = 'visa-card-visa';
  const code = codeOfCountry(city.country);
  const withPassports = travellers.filter((t) => t.nationalities.length);
  if (!code) {
    visa.appendChild(el('p', 'No visa data for this country.'));
  } else if (!withPassports.length) {
    visa.appendChild(el('p', 'Add passports to see the visas.'));
  } else {
    const { results, group } = groupCheck(withPassports, code);
    if (group) {
      const pill = el('span', GROUP_TEXT[group]);
      pill.className = 'visa-pill';
      pill.style.setProperty('--tone', VISA_COLOURS[group]);
      visa.appendChild(pill);
    }
    results.forEach(({ traveller, check }) => {
      const row = el('p');
      row.append(el('strong', traveller.name), ` ${checkText(check, traveller)}`);
      visa.appendChild(row);
    });
  }

  const flights = el('div');
  flights.className = 'meet-card-flights';
  parts.forEach((part) => {
    const row = el('p');
    const from = part.traveller.origin ? ` from ${part.traveller.origin.name}` : '';
    row.append(el('span', `${part.traveller.name}${from}`), el('strong', part.flight ? euro(part.flight) : 'already there'));
    flights.appendChild(row);
  });

  const extra = [visa, flights];
  if (pinned) extra.push(tripButtons({ stops: [city], nights: meetState.range.from && meetState.range.to ? nightsBetween(meetState.range.from, meetState.range.to) || 3 : 3, from: meetState.range.from || null, to: meetState.range.to || null, travellers: meetState.travellers }));
  return makeCard({
    wiki: city.wiki,
    title: city.name,
    subtitle: city.country,
    stats: [['Per person, avg', euro(total / Math.max(1, people))], [`Group of ${people}`, euro(total)]],
    chips: city.highlights || [],
    extra,
    onClose: pinned ? closeCountryCard : null,
  });
}

// Ranks the cities by what the group pays to fly there from each passenger's origin.
// Finds the cheapest meeting cities by itself, as soon as there are two passengers with their starting cities
function findMiddle() {
  meetState.results.clearLayers();
  if (meetState.travellers.length < 2) return;
  if (meetState.travellers.some((t) => !t.origin)) return;

  const fares = meetState.travellers.map((traveller) => ({ traveller, map: faresFrom(traveller.origin) }));
  const ranked = [];
  CITIES.forEach((city) => {
    const parts = fares.map(({ traveller, map }) => {
      if (traveller.origin.name === city.name) return { traveller, flight: 0 };
      const fare = map.get(city.name);
      return fare ? { traveller, flight: fare.flight } : null;
    });
    if (parts.some((part) => !part)) return;
    ranked.push({ city, parts, total: parts.reduce((sum, part) => sum + part.flight, 0) });
  });
  ranked.sort((a, b) => a.total - b.total);

  const best = ranked.slice(0, 8);
  if (!best.length) {
    meetState.note.textContent = 'No meeting city works for these flights.';
    return;
  }
  best.forEach((item, i) => drawMeetDot(item, i === 0));

  // Zoom to the dots only when the number of passengers changes, so typing a name does not move the map
  if (meetState.fitFor !== meetState.travellers.length) {
    meetState.fitFor = meetState.travellers.length;
    meetState.map.fitBounds(best.map((item) => [item.city.lat, item.city.lon]), { padding: [80, 80], maxZoom: 5 });
  }
}

// Map cards belong to their page: changing page puts them away
window.addEventListener('hashchange', () => {
  closeCountryCard();
  hideHoverCard();
});
