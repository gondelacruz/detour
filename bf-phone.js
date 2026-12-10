/* Book flights on a phone: what shows under the bar before anything is searched.
   "Previous searches" replays a search from this device; "Highlighted destination" changes once a day. */

const BF_PHONE = matchMedia('(max-width: 760px)');
const BF_SEARCHES = 'detour.searches';

function bfReadSearches() {
  try { return JSON.parse(localStorage.getItem(BF_SEARCHES) || '[]') || []; } catch (e) { return []; }
}

// Every search on the bar is kept (the last five, newest first, one per destination and dates)
function bfRecordSearch() {
  const to = (document.getElementById('to-input').value || '').trim();
  let group = null;
  try { group = { names: flightTravellers.names(), countries: flightTravellers.list(), origins: flightTravellers.origins() }; } catch (e) { return; }
  const stops = typeof multiNames === 'function' ? multiNames() : [];
  const entry = { to, stops: stops.length > 1 ? stops : [], range: { from: FLIGHT.range.from || '', to: FLIGHT.range.to || '' }, group, at: Date.now() };
  const key = (e) => [e.to, (e.stops || []).join('+'), e.range.from, e.range.to].join('|');
  const list = [entry].concat(bfReadSearches().filter((e) => key(e) !== key(entry))).slice(0, 5);
  try { localStorage.setItem(BF_SEARCHES, JSON.stringify(list)); } catch (e) { /* private mode: nothing kept */ }
}

function bfShortDate(iso) {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function bfSearchLabel(e) {
  const where = e.stops && e.stops.length > 1 ? e.stops.join(', ') : (e.to || 'Anywhere');
  const dates = e.range.from ? [bfShortDate(e.range.from), bfShortDate(e.range.to)].filter(Boolean).join(' – ') : 'Any dates';
  const n = e.group && e.group.names ? Math.max(1, e.group.names.length) : 1;
  return { where, meta: `${dates} · ${n} ${n === 1 ? 'passenger' : 'passengers'}` };
}

function bfReplay(e) {
  if (e.group && e.group.names && e.group.names.length) flightTravellers.set(e.group);
  openBookFlights({ to: e.to, stops: e.stops || [], range: e.range, search: true });
}

function bfDayPick() {
  const pool = CITIES.filter((c) => c.wiki && c.highlights && c.highlights.length);
  const start = new Date(new Date().getFullYear(), 0, 0);
  const day = Math.floor((Date.now() - start) / 86400000);
  return pool[(day * 7) % pool.length];
}

function bfIdleCards() {
  const box = document.createElement('div');
  box.className = 'bf-idle';

  const past = document.createElement('section');
  past.className = 'bf-card bf-past';
  const head = document.createElement('h3');
  head.textContent = 'Previous searches';
  past.append(head);
  const list = bfReadSearches().slice(0, 3);
  if (!list.length) {
    const none = document.createElement('p');
    none.className = 'bf-none';
    none.textContent = 'Your searches show up here, ready to run again.';
    past.append(none);
  }
  list.forEach((e) => {
    const { where, meta } = bfSearchLabel(e);
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'bf-past-row';
    row.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 7v5l3 2"/></svg><span class="bf-past-text"><b></b><small></small></span><svg class="bf-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
    row.querySelector('b').textContent = where;
    row.querySelector('small').textContent = meta;
    row.addEventListener('click', () => bfReplay(e));
    past.append(row);
  });

  const city = bfDayPick();
  const hi = document.createElement('section');
  hi.className = 'bf-card bf-highlight';
  if (city) {
    loadPhoto(city.wiki).then((url) => { if (url) hi.style.backgroundImage = `url("${url}")`; });
    const cap = document.createElement('div');
    cap.className = 'bf-hi-cap';
    const tag = document.createElement('span');
    tag.className = 'bf-hi-tag';
    tag.textContent = 'Highlighted destination · today';
    const name = document.createElement('h3');
    name.textContent = city.name;
    const sub = document.createElement('p');
    sub.textContent = `${city.country} · ${city.highlights.slice(0, 2).join(', ')}`;
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'bf-hi-go';
    go.textContent = 'See flights';
    go.addEventListener('click', (ev) => { ev.stopPropagation(); openBookFlights({ to: city.name, search: true }); });
    cap.append(tag, name, sub, go);
    hi.append(cap);
    hi.addEventListener('click', () => openBookFlights({ to: city.name, search: true }));
  }
  box.append(past, hi);
  return box;
}

function bfDrawIdle() {
  const tool = document.querySelector('[data-tool-panel="flights"]');
  if (!tool) return;
  const old = tool.querySelector('.bf-idle');
  if (old) old.remove();
  if (!BF_PHONE.matches) return;
  const art = document.getElementById('flight-art');
  (art || document.getElementById('flight-result')).after(bfIdleCards());
}

(function bfSetup() {
  const form = document.getElementById('flight-form');
  if (form) form.addEventListener('submit', bfRecordSearch, true);
  bfDrawIdle();
  window.addEventListener('hashchange', () => { if (location.hash.startsWith('#plan/flights')) bfDrawIdle(); });
  BF_PHONE.addEventListener('change', bfDrawIdle);
})();

/* ---------- a city tapped on the Book flights map: the card is the whole page between the green header and the tabs,
   with what Explore knows about the place (safety, the best months, the weather, a day's costs) ---------- */
const bfCityInfo = new Map();
function bfLoadCity(name, month) {
  const key = `${name}|${month || ''}`;
  if (!bfCityInfo.has(key)) {
    bfCityInfo.set(key, fetch(`/api/explore/city?${new URLSearchParams({ name, ...(month ? { month } : {}) })}`)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return bfCityInfo.get(key);
}

function bfCityFacts(city, month, opts = {}) {
  const box = document.createElement('div');
  box.className = 'bf-city-facts explore-facts';
  const own = CITIES.find((c) => c.name === city.name);
  const line = (label, text) => { const p = document.createElement('p'); const b = document.createElement('strong'); b.textContent = label; p.append(b, ` ${text}`); return p; };
  // a spinner until the details are here; the card's buttons wait with it, so everything shows together
  box.appendChild(infoSpinner(`Getting what we know about ${city.name}`));
  const done = () => { const card = box.closest('.dest-summary'); if (card) card.classList.remove('is-loading-info'); if (opts.onReady) opts.onReady(); };
  bfLoadCity(city.name, month).then((info) => {
    box.replaceChildren();
    done();
    if (!info) { box.remove(); return; }
    if (info.safety && typeof EXPLORE_SAFETY !== 'undefined') {
      const chip = document.createElement('span');
      chip.className = `explore-safety ${EXPLORE_SAFETY[info.safety.level] || ''}`;
      chip.textContent = info.safety.label;
      box.append(chip);
    }
    const highlights = (info.highlights && info.highlights.length ? info.highlights : (own && own.highlights) || []);
    if (opts.punch !== false && typeof explorePunchline === 'function') {
      const sell = explorePunchline({ name: city.name, highlights });
      if (sell) { const p = document.createElement('p'); p.className = 'explore-punch'; p.textContent = sell; box.append(p); }
    }
    const c = info.climate;
    if (c && c.best_months && c.best_months.length) box.append(line('Best time to visit:', `${c.best_months.join(', ')}${c.rough ? ' (a rough guess)' : ''}`));
    if (c && c.month) box.append(line(`${c.month.name}:`, `${deg(dayAvg(c.month))} on an average day, about ${c.month.rain_mm} mm of rain`));
    if (c && c.months && typeof exploreWeatherStrip === 'function') box.append(exploreWeatherStrip(c.months, month));
    if (info.costs) { const k = info.costs; box.append(line('A day there:', `about ${euro(k.stay + k.food + k.transport)} per person`)); }
    if (info.airports && info.airports.length > 1) box.append(line('Airports:', info.airports.join(', ')));
    if (info.nearby_ground && info.nearby_ground.length && typeof groundNearbyList === 'function') {
      const near = document.createElement('div');
      near.className = 'ground-near';
      const t = document.createElement('strong'); t.textContent = 'Close by, by train or bus';
      near.append(t, groundNearbyList(info.nearby_ground));
      box.append(near);
    }
    const notes = [c && (c.rough ? 'Best months are a rough guess' : 'Typical weather, not a forecast'), info.safety && 'safety is a general guide, not official advice'].filter(Boolean);
    if (notes.length) { const s = document.createElement('small'); s.textContent = notes.join('; '); box.append(s); }
  });
  return box;
}

(function bfCityPage() {
  if (typeof renderDestSummary !== 'function') return;
  const base = renderDestSummary;
  renderDestSummary = function () {
    base.apply(this, arguments);
    const card = document.getElementById('dest-summary');
    if (!BF_PHONE.matches || !card || card.hidden || !DEST.chosen.length) return;
    const last = DEST.chosen[DEST.chosen.length - 1];
    const month = DEST.dated && DEST.range.from ? Number(DEST.range.from.slice(5, 7)) : null;
    const facts = bfCityFacts(last, month);
    if (!card.classList.contains('is-picking')) {
      card.classList.add('is-loading-info');
      setTimeout(() => card.classList.remove('is-loading-info'), 6000);
    }
    const spot = card.querySelector(':scope > .sum-combine') || card.querySelector(':scope > .sum-actions');
    if (spot) card.insertBefore(facts, spot); else card.append(facts);
  };
})();

// A tab tapped while an itinerary idea or a trip drawer is open leaves it
window.addEventListener('hashchange', () => {
  if (!BF_PHONE.matches) return;
  if (document.querySelector('.itin-overlay') && typeof closeItinerary === 'function') closeItinerary();
});

/* The Book tab pressed again while Book flights is showing: back to the start of Book flights, the search bar and the idea
   cards, with the last results and destination cleared (the travellers stay) */
function bfBackToStart() {
  const box = document.getElementById('flight-result');
  if (box) { box.replaceChildren(); box.hidden = true; box.classList.remove('fl-result'); }
  const art = document.getElementById('flight-art');
  if (art) art.hidden = false;
  const to = document.getElementById('to-input');
  if (to && to.value) { to.value = ''; to.dispatchEvent(new Event('input', { bubbles: true })); }
  const tool = document.querySelector('[data-tool-panel="flights"]');
  if (tool) delete tool.dataset.formFolded;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  bfDrawIdle();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('click', (event) => {
  const tab = event.target.closest && event.target.closest('.pn-tab.is-book');
  if (!tab || !BF_PHONE.matches) return;
  if (!/^#plan\/flights\b/.test(location.hash)) return;       // from another screen (or a map in Book): the link goes to Book flights
  event.preventDefault();
  bfBackToStart();
}, true);
