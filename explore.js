/* Explore the map: the world map with two layers (Visa requirements and Price sensitivity), one bar for passengers, destination and
   dates, and a hover card for each country with its cities and typical weather. The map itself is the Visa map of group-maps.js. */

const exploreState = {
  layer: 'none',            // 'none' (the default) | 'visa' | 'price'
  dest: null,               // { kind: 'region' | 'country' | 'city', name, countries: Set of outline names, place }
  range: { from: '', to: '' },
  travs: null,              // the passengers picker
  version: 0,               // goes up when the passengers change, so prices are worked out again
  prices: null,
  facts: new Map(),         // country -> what /api/explore/country said
  marker: null,
};

const PRICE_GREEN = '#0f7a45';
const exploreRegions = () => Object.keys(typeof REGION_COUNTRIES === 'undefined' ? {} : REGION_COUNTRIES);

/* ---------- the bar ---------- */

function explorePeople() {
  const t = exploreState.travs;
  const origins = t.origins();
  const nats = t.list();
  return t.names().map((name, i) => ({
    name: name || `Passenger ${i + 1}`,
    origin: origins[i] || null,
    nationalities: nats[i] ? [nats[i]] : [],
  }));
}

// The passengers of the bar become the passengers of the map (prices need each one's fares first)
async function syncExplorePassengers() {
  const people = explorePeople();
  await Promise.all([loadPool(), ...people.filter((p) => p.origin).map((p) => ensureFares(p.origin))]);
  visaState.travellers.length = 0;
  people.filter((p) => p.origin || p.nationalities.length).forEach((p) => visaState.travellers.push(p));
  exploreState.version += 1;
  refreshVisa();
}

// A pin's cross takes that passenger off the bar too
function exploreRemove(traveller) {
  const people = explorePeople();
  const at = people.findIndex((p) => p.name === traveller.name && p.origin === traveller.origin);
  if (at < 0) return;
  const keep = people.filter((_, i) => i !== at);
  exploreState.travs.set({ names: keep.map((p) => p.name), countries: keep.map((p) => p.nationalities[0] || null), origins: keep.map((p) => p.origin) });
  syncExplorePassengers();
}

function exploreDatesText() {
  const r = exploreState.range;
  if (exploreState.dyn && exploreState.dyn.on) return r.from && r.to ? dynWindowText(r, formatDate) : 'Any day';
  if (!r.from) return 'Any dates';
  if (!r.to) return `${formatDate(r.from)} · one way`;
  return datesLabel(r);
}

function buildExplore() {
  const bar = $('explore-bar');
  exploreState.travs = setupTravellers($('explore-pax'), { allowEmpty: true, onChange: () => { if (exploreState.travs) syncExplorePassengers(); } });
  exploreState.travs.seedYou();

  const places = exploreRegions().map((name) => ({ name, kind: 'region', country: 'Region' })).concat(PLACES);
  const combo = setupPlaceCombo($('explore-to-wrap'), $('explore-to'), $('explore-to-list'), places, (picked) => setExploreDestination(picked));
  $('explore-to').addEventListener('input', () => { if (!$('explore-to').value.trim()) setExploreDestination(null); });
  $('explore-to').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); const hit = combo.resolve(); if (hit) setExploreDestination(hit); }
  });

  const btn = $('explore-dates-btn');
  const pop = $('explore-dates-pop');
  const label = () => { $('explore-dates-summary').textContent = exploreDatesText(); };
  const open = makePopover($('explore-dates-wrap'), btn, pop, label);
  exploreState.dyn = { on: false, minNights: null, minNightsSet: false, out: dynNewLeg(), back: dynNewLeg() };
  const picker = dynPicker({ pop, calBox: $('explore-cal'), range: exploreState.range, state: exploreState.dyn, wrap: $('explore-dates-wrap'), onChange: label, close: () => open(false) });
  const cal = makeRangeCalendar($('explore-cal'), exploreState.range, () => {
    label();
    if (!exploreState.dyn.on && exploreState.range.from && exploreState.range.to) open(false);
  });
  btn.addEventListener('click', () => {
    if (pop.hidden) return;
    cal.show(exploreState.range.from ? parseIso(exploreState.range.from) : new Date());
    setTimeout(picker.fit, 0);
  });

  buildLayerSwitch();
  syncExplorePassengers();
  return bar;
}

/* ---------- layers: two squares in the bottom right corner, and what each layer paints ----------
   The two squares sit one behind the other, very close. The front one is coloured like the layer on show (a mix of the colours when
   there is none). Pressing it opens a small pop-up above it: Nothing (the default), Visa requirements or Prices. */

const EXPLORE_LAYERS = [
  ['none', 'Nothing', 'Default'],
  ['visa', 'Visa requirements', ''],
  ['price', 'Prices', ''],
];

function buildLayerSwitch() {
  const box = $('explore-layers');
  box.replaceChildren();
  const back = el('i');
  back.className = 'layer-back';
  const front = el('button');
  front.type = 'button';
  front.className = 'layer-front';
  front.setAttribute('aria-haspopup', 'menu');
  front.setAttribute('aria-expanded', 'false');
  front.setAttribute('aria-label', 'Map layers');
  const thumb = el('i');
  thumb.className = 'layer-thumb is-none';
  front.appendChild(thumb);
  const menu = el('div');
  menu.className = 'layer-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  EXPLORE_LAYERS.forEach(([key, label, note]) => {
    const item = el('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitemradio');
    item.dataset.layer = key;
    item.setAttribute('aria-checked', String(exploreState.layer === key));
    const dot = el('i');
    dot.className = `layer-thumb is-${key}`;
    item.append(dot, el('span', label));
    if (note) item.appendChild(el('small', note));
    item.addEventListener('click', () => { setExploreLayer(key); menu.hidden = true; front.setAttribute('aria-expanded', 'false'); });
    menu.appendChild(item);
  });
  front.addEventListener('click', (event) => {
    event.stopPropagation();
    menu.hidden = !menu.hidden;
    front.setAttribute('aria-expanded', String(!menu.hidden));
  });
  document.addEventListener('click', (event) => {
    if (menu.hidden || box.contains(event.target)) return;
    menu.hidden = true;
    front.setAttribute('aria-expanded', 'false');
  });
  box.append(menu, back, front);
  box.dataset.layer = exploreState.layer;
}

function setExploreLayer(key) {
  exploreState.layer = key;
  const box = $('explore-layers');
  box.dataset.layer = key;
  box.querySelectorAll('[role="menuitemradio"]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.layer === key)));
  const thumb = box.querySelector('.layer-front .layer-thumb');
  if (thumb) thumb.className = `layer-thumb is-${key}`;
  refreshVisa();
}

// What the group pays on average to fly to each country, and where each country stands (0 = cheapest, 1 = dearest)
function explorePrices() {
  const cached = exploreState.prices;
  if (cached && cached.version === exploreState.version && cached.size === (visaState.layer ? visaState.layer.getLayers().length : 0)) return cached;
  const table = { version: exploreState.version, size: 0, price: new Map(), place: new Map(), min: 0, max: 0 };
  if (visaState.layer && visaState.travellers.some((t) => t.origin)) {
    const layers = visaState.layer.getLayers();
    table.size = layers.length;
    layers.forEach((l) => {
      const name = l.feature.properties.name;
      const got = countryPrice(outlineName(name), visaState.travellers);
      if (got) table.price.set(name, got.perPerson);
    });
    const sorted = [...table.price.values()].sort((a, b) => a - b);
    if (sorted.length) {
      table.min = sorted[0];
      table.max = sorted[sorted.length - 1];
      table.price.forEach((p, name) => table.place.set(name, sorted.length > 1 ? sorted.indexOf(p) / (sorted.length - 1) : 0));
    }
  } else {
    table.size = visaState.layer ? visaState.layer.getLayers().length : 0;
  }
  exploreState.prices = table;
  return table;
}

function exploreInDestination(name) {
  const d = exploreState.dest;
  return !!d && d.countries.has(name);
}

// The colour of a country on the layer that is showing (visaStyle in group-maps.js asks for it)
function exploreStyle(feature) {
  const name = feature.properties.name;
  const mark = exploreInDestination(name);
  const base = { color: mark ? '#1f1f1d' : '#f7f6f2', weight: mark ? 2 : 0.8, fillOpacity: 1 };
  if (exploreState.layer === 'none') return { ...base, fillColor: VISA_BASE };
  if (exploreState.layer === 'price') {
    const table = explorePrices();
    const t = table.place.get(name);
    if (t === undefined) return { ...base, fillColor: VISA_BASE };
    return { ...base, fillColor: PRICE_GREEN, fillOpacity: 1 - 0.88 * t };
  }
  const code = outlineCode(name);
  const check = code ? visaState.checks.get(code) : null;
  const group = check ? check.group : null;
  return { ...base, fillColor: group ? VISA_COLOURS[group] : VISA_BASE };
}

// The legend that goes with the layer: small, above the squares. Prices show only the two ends of the scale.
function exploreLegend() {
  const box = $('visa-legend');
  box.dataset.layer = exploreState.layer;
  if (exploreState.layer === 'none') { box.replaceChildren(); return; }
  if (exploreState.layer === 'visa') { box.replaceChildren(...legendRow()); return; }
  const table = explorePrices();
  if (!visaState.travellers.some((t) => t.origin) || !table.price.size) { box.replaceChildren(); return; }
  const bar = el('i');
  bar.className = 'legend-scale';
  bar.style.background = `linear-gradient(90deg, ${PRICE_GREEN}, rgba(15, 122, 69, .12))`;
  box.replaceChildren(el('span', euro(table.min)), bar, el('span', euro(table.max)));
}

/* ---------- the destination ---------- */

function setExploreDestination(place) {
  exploreState.dest = null;
  if (exploreState.marker) { exploreState.marker.remove(); exploreState.marker = null; }
  if (!place) { refreshVisa(); if (visaState.map) visaState.map.setView([25, 10], 2); return; }
  let countries = new Set();
  if (place.kind === 'region') {
    countries = new Set(countriesIn(place.name).map((c) => c));
  } else if (place.kind === 'country' || !place.country) {
    countries.add(place.name);
  } else {
    countries.add(place.country);
  }
  // the outlines use their own spellings, so the names are matched through outlineName
  const matched = new Set();
  if (visaState.layer) visaState.layer.getLayers().forEach((l) => {
    const n = l.feature.properties.name;
    if ([...countries].some((c) => outlineName(n) === c || n === c)) matched.add(n);
  });
  exploreState.dest = { kind: place.kind === 'region' ? 'region' : (place.kind === 'country' || !place.country) ? 'country' : 'city', name: place.name, countries: matched, place };
  refreshVisa();
  exploreFitDestination();
}

const REGION_VIEWS = {
  Europe: [[35, -11], [62, 32]],
  'Middle East': [[12, 25], [42, 62]],
  Asia: [[-8, 60], [50, 145]],
  Africa: [[-35, -18], [37, 52]],
};

function exploreFitDestination() {
  const d = exploreState.dest;
  if (!d || !visaState.map) return;
  if (d.kind === 'city' && d.place.lat !== undefined) {
    visaState.map.setView([d.place.lat, d.place.lon], 5);
    exploreState.marker = L.circleMarker([d.place.lat, d.place.lon], { radius: 7, color: '#1f1f1d', weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(visaState.map);
    return;
  }
  if (d.kind === 'region' && REGION_VIEWS[d.name]) {
    visaState.map.fitBounds(REGION_VIEWS[d.name], { padding: [40, 40] });
    return;
  }
  let bounds = null;
  visaState.layer.getLayers().forEach((l) => {
    if (!d.countries.has(l.feature.properties.name)) return;
    const b = l.getBounds();
    bounds = bounds ? bounds.extend(b) : L.latLngBounds(b.getSouthWest(), b.getNorthEast());
  });
  if (bounds) visaState.map.fitBounds(bounds, { padding: [60, 60], maxZoom: d.kind === 'country' ? 5 : 4 });
}

// After the outlines are drawn
function exploreOutlinesReady() {
  if (exploreState.dest) setExploreDestination(exploreState.dest.place);
}

/* ---------- what a country's card says: cities, typical weather and the buttons ---------- */

async function exploreFacts(country) {
  if (exploreState.facts.has(country)) return exploreState.facts.get(country);
  let got = null;
  try {
    const month = exploreState.range.from ? Number(exploreState.range.from.slice(5, 7)) : null;
    const response = await fetch(`/api/explore/country?${new URLSearchParams({ name: country, ...(month ? { month } : {}) })}`);
    if (response.ok) got = await response.json();
  } catch (error) {
    got = null;
  }
  exploreState.facts.set(country, got);
  return got;
}

// The one place of a country the card talks about: the cheapest city to fly to, or the hand-written city of that country
function exploreWhere(country, price) {
  return price ? price.cheapest : (CITIES.find((c) => c.country === country) || destinationPool().find((c) => c.country === country) || null);
}

// A line to sell the trip: what there is to do in the city, in one breath
function explorePunchline(city) {
  const h = city && Array.isArray(city.highlights) ? city.highlights : [];
  if (h.length >= 3) return `${h[0]}, ${h[1]} and ${h[2]} in ${city.name}`;
  if (h.length === 2) return `${h[0]} and ${h[1]} in ${city.name}`;
  if (h.length === 1) return `${h[0]} in ${city.name}`;
  return '';
}

function exploreMonths(climate) {
  return climate && climate.best_months && climate.best_months.length ? climate.best_months.map((m) => m.slice(0, 3)).join(', ') : '';
}

// What the card says besides the visa answer: the line that sells the trip, the cheapest flight, the best months, the best place to go,
// a sample itinerary in one line, other cities and the typical weather. The picture is the city's, not the country's flag.
function exploreFactsBox(feature, price) {
  const country = outlineName(feature.properties.name);
  const box = el('div');
  box.className = 'explore-facts';
  const month = exploreState.range.from ? Number(exploreState.range.from.slice(5, 7)) : null;
  const where = exploreWhere(country, price);
  const line = (label, text) => {
    const p = el('p');
    p.append(el('strong', label), ` ${text}`);
    return p;
  };
  const draw = (facts) => {
    box.replaceChildren();
    const best = facts && facts.places && facts.places.length ? facts.places[0] : null;
    const spot = best && best.highlights.length ? best : where;
    const sell = explorePunchline(spot);
    if (sell) {
      const p = el('p', sell);
      p.className = 'explore-punch';
      box.appendChild(p);
    }
    const stats = [];
    if (price) stats.push([`Cheapest flight (${price.cheapest.name})`, euro(price.cheapestPerPerson)]);
    const c = facts && facts.climate;
    if (c && c.best_months.length) stats.push(['Best months', exploreMonths(c)]);
    if (price && price.count > 1) stats.push([`Group of ${price.count}`, euro(price.cheapestTotal)]);
    if (stats.length) {
      const row = el('div');
      row.className = 'pop-stats';
      stats.forEach(([label, value]) => row.appendChild(statBox(label, value)));
      box.appendChild(row);
    }
    if (spot) {
      const things = (spot.highlights || []).slice(0, 3);
      box.appendChild(line('Best place to visit', things.length ? `${spot.name}: ${things.join(' · ')}` : spot.name));
      if (things.length >= 2) box.appendChild(line(`${things.length}-day sample:`, things.join(' → ')));
    }
    if (facts && facts.cities.length > 1) box.appendChild(line('Also try', facts.cities.filter((n) => !spot || n !== spot.name).join(', ')));
    if (c) {
      if (month && c.month && c.month.name === MONTH_NAMES_FULL[month - 1]) {
        box.appendChild(line(`${c.month.name}:`, `${c.month.high}° by day, ${c.month.low}° at night, about ${c.month.rain_mm} mm of rain in ${c.place}`));
      }
      box.appendChild(el('small', 'Typical weather, not a forecast'));
    }
  };
  draw(exploreState.facts.get(country) || null);
  if (!exploreState.facts.has(country)) exploreFacts(country).then((facts) => { if (box.isConnected || facts) draw(facts); });
  return box;
}

const MONTH_NAMES_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Under a pinned card: find a layover on the way, or a second destination after this one
function exploreButtons(feature, price) {
  const country = outlineName(feature.properties.name);
  const first = visaState.travellers.find((t) => t.origin);
  const where = price ? price.cheapest : destinationPool().find((c) => c.country === country);
  const row = el('div');
  row.className = 'explore-actions';
  const make = (label, run) => {
    const b = el('button', label);
    b.type = 'button';
    b.className = 'pill';
    b.disabled = !first || !where;
    b.addEventListener('click', () => { closeCountryCard(); run(); });
    row.appendChild(b);
  };
  make('Find me a layover', () => {
    bookBarFill({ travellers: visaState.travellers, to: where.name, range: exploreState.range });
    bookLayoverBox.checked = true;
    bookLayoverBox.dispatchEvent(new Event('change'));
    if (!bookToLayover(first.origin.name, where.name, exploreState.range)) {
      location.hash = '#plan/layover';
    }
  });
  make('Find a second destination', () => {
    DEST_FIRST_STOP = where;
    bookBarFill({ travellers: visaState.travellers, to: '', range: exploreState.range });
    bookToDestinations(first.origin.name, exploreState.range);
  });
  return row;
}
