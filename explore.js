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
const EXPLORE_BLUE = '#3b82f6';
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
  // a month the AI bar set: "Next month", or the month's name
  const m = exploreState.monthRange;
  if (m && r.from === m.from && r.to === m.to && !(exploreState.dyn && exploreState.dyn.on)) return m.label;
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
  // countries the AI bar suggested are blue, over any layer
  if (exploreState.suggest && exploreState.suggest.countries.has(outlineName(name))) {
    return { ...base, fillColor: EXPLORE_BLUE, fillOpacity: 1, color: '#1f1f1d', weight: 1.2 };
  }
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
// The legend, with a chip for the countries the AI bar marked in blue (its cross puts them away)
function exploreLegend() {
  exploreLegendLayer();
  const box = $('visa-legend');
  box.classList.toggle('has-suggest', !!exploreState.suggest);
  if (!exploreState.suggest) return;
  const chip = el('span');
  chip.className = 'legend-suggest';
  const dot = el('i');
  dot.style.background = EXPLORE_BLUE;
  const clear = el('button', '×');
  clear.type = 'button';
  clear.setAttribute('aria-label', 'Clear the suggestions');
  clear.addEventListener('click', exploreClearSuggest);
  chip.append(dot, el('span', 'Suggested'), clear);
  box.prepend(chip);
}

function exploreLegendLayer() {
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
  if (price) return price.cheapest;
  const facts = exploreState.facts.get(country);
  const named = facts && facts.best_place ? facts.best_place.name : '';
  const pool = destinationPool().filter((c) => c.country === country);
  // the best destination the server named, else a hand-written city, else the best-connected airport city (Moscow, not Archangelsk)
  return pool.find((c) => c.name === named) || CITIES.find((c) => c.country === country)
    || pool.slice().sort((a, b) => (b.reach || 0) - (a.reach || 0))[0] || null;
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

// A city's name without an old airport code ("Beijing (PKX)" is Beijing)
function exploreCityName(name) { return String(name || '').replace(/\s*\([A-Z]{3}\)\s*$/, '').trim(); }

// The flight to one city, per person, for everyone who has an origin: the average of their fares, or null when one is missing
function exploreFareTo(cityName) {
  const people = visaState.travellers.filter((t) => t.origin);
  if (!people.length || !cityName) return null;
  const flights = people.map((t) => (t.origin.name === cityName ? 0 : (faresFrom(t.origin).get(cityName) || {}).flight));
  if (flights.some((f) => typeof f !== 'number')) return null;
  return flights.reduce((a, b) => a + b, 0) / flights.length;
}

const EXPLORE_SAFETY = ['is-safe', 'is-caution', 'is-unsafe'];

// What the card says besides the visa answer: a line that sells the trip, two prices (the cheapest flight, and the flight to the best
// destination), a safety chip, the best time to go and the weather, the country's facts, the daily costs and other cities.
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
    const curated = facts && facts.places && facts.places.length ? facts.places[0] : null;
    const bestName = facts && facts.best_place ? facts.best_place.name : (curated ? curated.name : (where ? where.name : ''));
    const spot = curated && curated.highlights.length ? curated : (CITIES.find((c) => c.name === bestName) || where);
    if (facts && facts.safety) {
      const chip = el('a', facts.safety.label);
      chip.className = `explore-safety ${EXPLORE_SAFETY[facts.safety.level] || ''}`;
      chip.href = facts.safety.advice_url;
      chip.target = '_blank';
      chip.rel = 'noopener';
      chip.title = 'A general guide only. Press for official travel advice, and check your own government\'s advice before booking.';
      box.appendChild(chip);
    }
    const sell = explorePunchline(spot);
    if (sell) {
      const p = el('p', sell);
      p.className = 'explore-punch';
      box.appendChild(p);
    }
    const stats = [];
    if (price) stats.push([`Cheapest flight · ${exploreCityName(price.cheapest.name)}`, euro(price.cheapestPerPerson)]);
    const bestFare = exploreFareTo(bestName);
    if (bestName && (!price || exploreCityName(price.cheapest.name) !== exploreCityName(bestName))) {
      if (bestFare !== null || price) stats.push([`Best destination · ${exploreCityName(bestName)}`, bestFare !== null ? euro(bestFare) : 'No price yet']);
      else box.appendChild(line('Best destination:', exploreCityName(bestName)));
    } else if (bestName && price) {
      stats[0][0] = `Cheapest and best · ${exploreCityName(bestName)}`;
    }
    if (stats.length) {
      const row = el('div');
      row.className = 'pop-stats';
      stats.forEach(([label, value]) => row.appendChild(statBox(label, value)));
      box.appendChild(row);
    }
    if (price && price.count > 1) box.appendChild(line(`Group of ${price.count}:`, `${euro(price.cheapestTotal)} in all for the cheapest flight`));
    const c = facts && facts.climate;
    if (c && c.best_months && c.best_months.length) box.appendChild(line('Best time to visit:', `${c.best_months.join(', ')}${c.rough ? ' (a rough guess)' : ''}`));
    if (c && c.month) {
      box.appendChild(line(`${c.month.name}:`, `${deg(dayAvg(c.month))} on an average day, about ${c.month.rain_mm} mm of rain in ${exploreCityName(c.place)}`));
    } else if (c && c.months && month) {
      const m = c.months[month - 1];
      box.appendChild(line(`${MONTH_NAMES_FULL[month - 1]}:`, `${deg(dayAvg(m))} on an average day in ${exploreCityName(c.place)}`));
    }
    if (c && c.months) box.appendChild(exploreWeatherStrip(c.months, month));
    if (spot) {
      const things = (spot.highlights || []).slice(0, 3);
      if (things.length >= 2) box.appendChild(line(`${things.length}-day sample:`, things.join(' → ')));
    }
    if (facts && facts.facts) {
      const f = facts.facts;
      box.appendChild(line('Capital:', f.capital));
      box.appendChild(line('Money and language:', `${f.currency} · ${f.languages}`));
      box.appendChild(line('Plugs:', `type ${f.plugs} · drives on the ${f.drives}`));
    }
    if (facts && facts.costs) {
      const k = facts.costs;
      box.appendChild(line('A day there:', `about ${euro(k.stay + k.food + k.transport)} per person (${euro(k.stay)} a bed, ${euro(k.food)} food, ${euro(k.transport)} getting around)`));
    }
    const others = facts && facts.dots ? facts.dots.map((d) => exploreCityName(d.name)).filter((n) => n !== exploreCityName(bestName)).slice(0, 4) : [];
    if (others.length) box.appendChild(line('Also try:', others.join(', ')));
    if (c) box.appendChild(el('small', c.rough ? 'Best months are a rough guess from the latitude' : 'Typical weather, not a forecast'));
    if (facts && facts.safety) box.appendChild(el('small', 'Safety is a general guide, not official advice'));
  };
  if (exploreState.facts.has(country)) {
    draw(exploreState.facts.get(country) || null);
  } else {
    // everything shows together: a spinner first, and the card's buttons wait (visaMapCard marks the card)
    box.dataset.loading = '1';
    box.appendChild(infoSpinner('Getting what we know about this country'));
    const done = (facts) => {
      if (!box.dataset.loading) return;
      delete box.dataset.loading;
      draw(facts);
      const card = box.closest('.is-loading-info');
      if (card) card.classList.remove('is-loading-info');
    };
    exploreFacts(country).then(done, () => done(null));
    setTimeout(() => done(exploreState.facts.get(country) || null), 6000);
  }
  return box;
}

// Twelve small bars, one per month: the height is the average daily temperature, the chosen month is darker
function exploreWeatherStrip(months, month) {
  const strip = el('div');
  strip.className = 'explore-weather';
  strip.setAttribute('aria-label', 'Average daily temperature month by month');
  const highs = months.map((m) => dayAvg(m));
  const lo = Math.min(...highs);
  const hi = Math.max(...highs);
  months.forEach((m, i) => {
    const col = el('span');
    col.className = 'explore-weather-month' + (month === i + 1 ? ' is-on' : '');
    col.title = `${m.name}: ${deg(dayAvg(m))} on an average day, ${m.rain_mm} mm of rain`;
    const bar = el('i');
    bar.style.height = `${8 + Math.round(((dayAvg(m) - lo) / Math.max(1, hi - lo)) * 22)}px`;
    col.append(el('b', deg(dayAvg(m), true)), bar, el('em', m.name.slice(0, 1)));
    strip.appendChild(col);
  });
  return strip;
}

const MONTH_NAMES_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Under a pinned card: find a layover on the way, or a second destination after this one
// The trip a card on the map stands for: the place, four nights, the travellers and dates picked on the map
function exploreTripOf(stops, nights = 4) {
  const range = exploreState.range || {};
  return { stops, nights, travellers: visaState.travellers.filter((t) => t.origin), dates: range.from ? { from: range.from, to: range.to || '' } : null };
}

function exploreButtons(feature, price) {
  const country = outlineName(feature.properties.name);
  const first = visaState.travellers.find((t) => t.origin);
  // the country's best destination (Madrid for Spain, not the cheapest small airport), else the cheapest city
  const where = exploreWhere(country, null) || (price ? price.cheapest : null);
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
  make('Edit with AI', () => editTripWithAi(exploreTripOf([where])));
  const ai = row.lastChild;
  ai.classList.add('pill-ai');
  ai.innerHTML = `${SPARKS_ICON}<span>Edit with AI</span>`;
  make('Find a second destination', () => {
    DEST_FIRST_STOP = where;
    bookBarFill({ travellers: visaState.travellers, to: '', range: exploreState.range });
    bookToDestinations(first.origin.name, exploreState.range);
  });
  return row;
}

/* ---------- A country up close: zoom in, a white dot on each city worth flying to, a card for each city ---------- */

const exploreDots = { layer: null, country: '' };

function exploreClearDots() {
  if (exploreDots.layer) exploreDots.layer.remove();
  exploreDots.layer = null;
  exploreDots.country = '';
}

// Zooms into a pressed country (to its cities, so Russia or the United States do not zoom out over the date line) and puts the dots on
async function exploreZoomTo(feature, layer) {
  const map = visaState.map;
  if (!map) return;
  const country = outlineName(feature.properties.name);
  exploreClearDots();
  exploreDots.country = country;
  exploreDots.outline = feature.properties.name;
  const facts = await exploreFacts(country);
  if (exploreDots.country !== country) return;    // another country was pressed meanwhile
  const dots = facts && Array.isArray(facts.dots) ? facts.dots.filter((d) => typeof d.lat === 'number' && typeof d.lon === 'number') : [];
  // the best-known cities first: they keep their dot and name when the map is crowded
  if (typeof cityFame === 'function') {
    const fame = (d) => { const own = CITIES.find((c) => c.name === exploreCityName(d.name)); return cityFame(own || { name: exploreCityName(d.name), reach: d.reach, wiki: d.wiki }); };
    dots.forEach((d, i) => { d.order = i; });
    dots.sort((a, b) => (fame(b) - fame(a)) || (a.order - b.order));
  }
  // the pinned card covers the right of the map: keep the country clear of it
  // (Explore country closes the card first, so the whole map is free)
  const pad = { paddingTopLeft: [40, 90], paddingBottomRight: [40, 70], maxZoom: 6 };
  if (dots.length > 1) map.flyToBounds(dots.map((d) => [d.lat, d.lon]), { ...pad, duration: 0.6 });
  else if (dots.length === 1) map.flyTo([dots[0].lat, dots[0].lon], 5, { duration: 0.6 });
  else if (layer && layer.getBounds) map.flyToBounds(layer.getBounds(), { ...pad, maxZoom: 5, duration: 0.6 });
  if (!map.getPane('exploreDots')) {
    map.createPane('exploreDots');
    map.getPane('exploreDots').style.zIndex = 450;
  }
  const group = L.layerGroup();
  dots.forEach((d, i) => {
    const dot = L.circleMarker([d.lat, d.lon], {
      pane: 'exploreDots', radius: i === 0 ? 7 : 5, color: '#1f1f1d', weight: 1.5, fillColor: '#ffffff', fillOpacity: 1, className: 'explore-dot',
    });
    dot.bindTooltip(exploreCityName(d.name), { permanent: true, direction: 'right', offset: [5, 0], className: 'explore-dot-tip' });
    dot.on('click', (event) => {
      L.DomEvent.stopPropagation(event);
      exploreCityCard(d, event.originalEvent);
    });
    // the city's name opens its card too
    dot.on('tooltipopen', (e) => {
      const tip = e.tooltip.getElement();
      if (!tip || tip.dataset.tap) return;
      tip.dataset.tap = '1';
      tip.style.pointerEvents = 'auto';
      tip.style.cursor = 'pointer';
      L.DomEvent.on(tip, 'click', (ev) => { L.DomEvent.stop(ev); exploreCityCard(d, ev); });
    });
    group.addLayer(dot);
  });
  group.addTo(map);
  exploreDots.layer = group;
  // a city shows with its name, or not at all: where two would sit on top of each other the better known keeps its place,
  // and zooming in makes room for the other
  const all = group.getLayers();
  const declutter = () => {
    if (!map.hasLayer(group)) { map.off('zoomend moveend', declutter); return; }
    const kept = [];
    const hit = (q) => kept.some((k) => q.l < k.r + 2 && q.r > k.l - 2 && q.t < k.b + 2 && q.b > k.t - 2);
    all.forEach((dot) => {
      if (!group.hasLayer(dot)) group.addLayer(dot);
      const tooltip = dot.getTooltip();
      const tip = tooltip && tooltip.getElement();
      if (!tip) return;
      const w = tip.offsetWidth || 60;
      const h = tip.offsetHeight || 18;
      const c = map.latLngToContainerPoint(dot.getLatLng());
      const d = { l: c.x - 8, r: c.x + 8, t: c.y - 8, b: c.y + 8 };
      // the name right of the dot, or left of it when the right is taken
      const sides = [['right', { l: c.x + 9, r: c.x + 9 + w, t: c.y - h / 2, b: c.y + h / 2 }], ['left', { l: c.x - 9 - w, r: c.x - 9, t: c.y - h / 2, b: c.y + h / 2 }]];
      const free = !hit(d) && sides.find(([, q]) => !hit(q));
      if (!free) { group.removeLayer(dot); return; }
      const [side, q] = free;
      if (tooltip.options.direction !== side) {
        tooltip.options.direction = side;
        tooltip.options.offset = side === 'left' ? [-5, 0] : [5, 0];
        tooltip.update();
      }
      kept.push(d, q);
    });
  };
  map.on('zoomend moveend', declutter);
  exploreDots.declutter = declutter;
  exploreDots.all = all;
  setTimeout(declutter, 700);
}

// The card for one city: its picture, the flight there, safety, the best months and weather, what to do and a day's costs
function exploreCityCard(dot, domEvent) {
  const name = exploreCityName(dot.name);
  const own = CITIES.find((c) => c.name === name) || destinationPool().find((c) => exploreCityName(c.name) === name) || null;
  const month = exploreState.range.from ? Number(exploreState.range.from.slice(5, 7)) : null;
  const body = el('div');
  body.className = 'explore-facts';
  body.appendChild(infoSpinner('Getting what we know about this city'));
  const fare = exploreFareTo(dot.name);
  // A city has three ways on: a layover on the way there, a second city to pair it with, and its itinerary
  const actions = el('div');
  actions.className = 'explore-actions explore-city-actions';
  const first = visaState.travellers.find((t) => t.origin);
  const target = own || { name, country: exploreDots.country, lat: dot.lat, lon: dot.lon };
  const needFrom = () => {
    // no one to fly from yet: the card makes way for the bar's "Where from?"
    closeCountryCard();
    const from = document.querySelector('#explore-pax [data-role="trigger"]');
    if (from) setTimeout(() => from.click(), 0);
  };
  const make = (label, icon, run) => {
    const b = el('button');
    b.type = 'button';
    b.className = 'pill explore-city-btn';
    b.innerHTML = icon;
    b.appendChild(el('span', label));
    b.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!first) { needFrom(); return; }
      closeCountryCard();
      // the searches look places up by name: a place found by search, or a city of the map, is made known first
      [first.origin, target].forEach((p) => {
        if (p && p.name && Number.isFinite(Number(p.lat)) && !PLACES.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) PLACES.push(p);
      });
      // on the map, the results open on the map too
      const visaTool = document.querySelector('[data-tool-panel="visa"]');
      const onMap = visaTool.dataset.mv !== 'list';
      const wasFull = visaTool.classList.contains('is-fullscreen');
      if (typeof window.mvSetMode === 'function') window.mvSetMode(onMap ? 'map' : 'list');
      run();
      // a full-screen map leads to a full-screen map (after the page change has closed the old one)
      if (wasFull && onMap && typeof window.setToolFullscreen === 'function') {
        setTimeout(() => {
          const next = document.querySelector('[data-tool-panel="layover"]:not([hidden]), [data-tool-panel="destinations"]:not([hidden])');
          if (next) window.setToolFullscreen(next, true);
          // it was full screen already: closing the trip keeps it so
          if (typeof destWentFull !== 'undefined') destWentFull = false;
        }, 350);
      }
    });
    actions.appendChild(b);
  };
  make('Find me a layover', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="17" r="2"/><circle cx="19" cy="7" r="2"/><circle cx="12" cy="12" r="1.6"/><path d="M6.6 15.6l3.9-2.6M13.6 11l3.8-2.6"/></svg>', () => {
    bookBarFill({ travellers: visaState.travellers, to: target.name, range: exploreState.range });
    bookLayoverBox.checked = true;
    bookLayoverBox.dispatchEvent(new Event('change'));
    if (!bookToLayover(first.origin.name, target.name, exploreState.range)) location.hash = '#plan/layover';
  });
  make('Combine with another city', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="7" cy="12" r="3"/><circle cx="17" cy="12" r="3"/><path d="M10 12h4"/></svg>', () => {
    DEST_FIRST_STOP = target;
    bookBarFill({ travellers: visaState.travellers, to: '', range: exploreState.range });
    bookToDestinations(first.origin.name, exploreState.range);
    if (!/^#plan\/destinations/.test(location.hash)) location.hash = '#plan/destinations';
  });
  const extra = [body, actions];
  extra.push(itineraryButton(() => { const t = exploreTripOf([target]); return { stops: [target], nights: 4, from: t.dates && t.dates.from, travellers: t.travellers }; }));
  const card = makeCard({
    wiki: (own && own.wiki) || dot.wiki || name,
    title: name,
    subtitle: `${exploreDots.country}${fare !== null ? ` · from ${euro(fare)}` : ''}`,
    extra,
    onClose: closeCountryCard,
  });
  // the card shows whole: the buttons wait for the city's details (a spinner shows meanwhile)
  card.classList.add('is-loading-info');
  const reveal = () => card.classList.remove('is-loading-info');
  setTimeout(reveal, 6000);
  openCornerCard(card, 'visa-map', domEvent);
  if (exploreDots.outline && typeof pickCountry === 'function') pickCountry(exploreDots.outline);   // the country stays marked
  const line = (label, text) => {
    const p = el('p');
    p.append(el('strong', label), ` ${text}`);
    return p;
  };
  fetch(`/api/explore/city?${new URLSearchParams({ name: dot.name, ...(month ? { month } : {}) })}`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((info) => {
      body.replaceChildren();
      reveal();
      if (!info) { body.appendChild(el('small', 'No more details for this city right now.')); return; }
      if (info.safety) {
        const chip = el('span', info.safety.label);
        chip.className = `explore-safety ${EXPLORE_SAFETY[info.safety.level] || ''}`;
        body.appendChild(chip);
      }
      const highlights = info.highlights.length ? info.highlights : ((own && own.highlights) || []);
      const sell = explorePunchline({ name, highlights });
      if (sell) { const p = el('p', sell); p.className = 'explore-punch'; body.appendChild(p); }
      if (fare !== null) {
        const row = el('div');
        row.className = 'pop-stats';
        row.appendChild(statBox('Flight, per person', euro(fare)));
        body.appendChild(row);
      }
      if (info.airports.length > 1) body.appendChild(line('Airports:', info.airports.join(', ')));
      const c = info.climate;
      if (c && c.best_months.length) body.appendChild(line('Best time to visit:', `${c.best_months.join(', ')}${c.rough ? ' (a rough guess)' : ''}`));
      if (c && c.month) body.appendChild(line(`${c.month.name}:`, `${deg(dayAvg(c.month))} on an average day, about ${c.month.rain_mm} mm of rain`));
      if (c && c.months) body.appendChild(exploreWeatherStrip(c.months, month));
      if (info.costs) {
        const k = info.costs;
        body.appendChild(line('A day there:', `about ${euro(k.stay + k.food + k.transport)} per person`));
      }
      // close by on the ground: day trips and the next stop by train or bus
      if (info.nearby_ground && info.nearby_ground.length && typeof groundNearbyList === 'function') {
        const near = el('div');
        near.className = 'ground-near';
        near.append(el('strong', 'Close by, by train or bus'), groundNearbyList(info.nearby_ground), el('small', 'Times and prices are estimates.'));
        body.appendChild(near);
      }
      if (c) body.appendChild(el('small', c.rough ? 'Best months are a rough guess from the latitude' : 'Typical weather, not a forecast'));
    });
}

/* ---------- The AI bar: "best countries in January", "a beach holiday" ---------- */

// Sets the bar's dates to a whole month (the next one with that number): shown as "Next month" when it is next month
function exploreSetMonth(month) {
  const today = new Date();
  let year = today.getFullYear();
  if (month < today.getMonth() + 1) year += 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  let from = `${year}-${pad(month)}-01`;
  const todayIso = today.toISOString().slice(0, 10);
  if (from < todayIso) from = todayIso;                    // this month: from today
  const to = `${year}-${pad(month)}-${pad(last)}`;
  const next = (today.getMonth() + 1) % 12 + 1;
  const label = month === next ? 'Next month' : (month === today.getMonth() + 1 ? 'This month' : `${MONTH_NAMES_FULL[month - 1]} ${year}`);
  exploreState.range.from = from;
  exploreState.range.to = to;
  exploreState.monthRange = { from, to, label };
  exploreState.facts = new Map();                          // the weather on the cards is for the new month
  $('explore-dates-summary').textContent = exploreDatesText();
}

function exploreClearSuggest() {
  exploreState.suggest = null;
  if (visaState.layer) visaState.layer.setStyle(visaStyle);
  exploreLegend();
}

// Asks the server which countries answer the question, marks them in blue, fits the map to them and sets the month. Resolves to the
// sentence to show, or null when the answer names no countries (the usual helper then answers).
async function exploreAsk(text) {
  const origins = visaState.travellers.filter((t) => t.origin).map((t) => t.origin.name);
  const month = exploreState.range.from ? Number(exploreState.range.from.slice(5, 7)) : null;
  let got = null;
  try {
    const response = await fetch('/api/explore/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, origins, ...(month ? { month } : {}) }),
    });
    if (response.ok) got = await response.json();
  } catch (error) {
    got = null;
  }
  if (!got || !Array.isArray(got.countries) || !got.countries.length) return null;
  exploreState.suggest = { countries: new Set(got.countries), list: got.countries, question: text };
  if (got.month) exploreSetMonth(got.month);
  if (visaState.layer) {
    visaState.layer.setStyle(visaStyle);
    const bounds = [];
    visaState.layer.eachLayer((l) => {
      if (!exploreState.suggest.countries.has(outlineName(l.feature.properties.name))) return;
      // the middle of the country, not its bounds: a country over the date line would stretch the view round the world
      const c = l.getBounds().getCenter();
      bounds.push([c.lat, c.lng]);
    });
    if (bounds.length > 1) visaState.map.flyToBounds(bounds, { paddingTopLeft: [80, 160], paddingBottomRight: [80, 120], maxZoom: 4, duration: 0.6 });
  }
  exploreClearDots();
  exploreLegend();
  return got.say || `Marked in blue: ${got.countries.slice(0, 5).join(', ')}.`;
}

/* ---------- Explore the map on a phone: a full-screen button, the layer square small in the map's corner, a repaint on show ---------- */
(function exploreMapExtras() {
  const tool = document.querySelector('[data-tool-panel="visa"]');
  const stage = tool && tool.querySelector('.dest-stage');
  const layers = $('explore-layers');
  if (!tool || !stage) return;

  // The same expand button as Book flights, top right of the map
  const full = el('button');
  full.className = 'map-full';
  full.id = 'visa-full';
  full.type = 'button';
  full.setAttribute('aria-pressed', 'false');
  full.setAttribute('aria-label', 'Full screen');
  full.title = 'Full screen';
  full.innerHTML = '<svg class="ic-expand" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>'
    + '<svg class="ic-shrink" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';
  stage.appendChild(full);
  const repaint = () => {
    if (!visaState.map) return;
    visaState.map.invalidateSize();
    if (visaState.layer) visaState.layer.setStyle(visaStyle);
  };
  setupFullscreen(tool, full, () => { setTimeout(repaint, 60); setTimeout(repaint, 350); });

  // On a phone the layer square lives inside the map, in its bottom-right corner; on a laptop it goes back where it was
  const home = layers ? { parent: layers.parentNode, next: layers.nextSibling } : null;
  const phone = window.matchMedia('(max-width: 760px)');
  const place = () => {
    if (!layers) return;
    if (phone.matches && layers.parentNode !== stage) stage.appendChild(layers);
    else if (!phone.matches && layers.parentNode === stage) home.parent.insertBefore(layers, home.next);
  };
  place();
  if (phone.addEventListener) phone.addEventListener('change', place);

  // A map shown after being hidden (the list was showing) is measured and painted again, so the layer's colours show
  new MutationObserver(() => {
    if (tool.dataset.mv !== 'list' && !tool.hidden) { setTimeout(repaint, 80); setTimeout(repaint, 400); }
  }).observe(tool, { attributes: true, attributeFilter: ['data-mv', 'hidden'] });
})();
