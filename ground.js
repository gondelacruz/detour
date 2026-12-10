/* Detour: going by land. High-speed trains, trains and buses between places, as the server estimates them (server/ground.py):
   the time city centre to city centre, a price range for one person, and whether it beats flying. Nothing here books a train;
   every figure says it is an estimate.

   Used by Explore (a city's card: close by on the ground), the second destination of a trip (train or bus instead of a flight),
   and the itinerary (between its cities, and the places to add or visit for the day). */

const GROUND_ICONS = {
  hsr: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 15V8a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M5 11h14M8 20l1.5-3M16 20l-1.5-3"/><circle cx="8.5" cy="14" r=".8" fill="currentColor"/><circle cx="15.5" cy="14" r=".8" fill="currentColor"/></svg>',
  train: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="3.5" width="12" height="13.5" rx="3"/><path d="M6 10.5h12M8 21l2-4M16 21l-2-4"/><circle cx="9" cy="14" r=".8" fill="currentColor"/><circle cx="15" cy="14" r=".8" fill="currentColor"/></svg>',
  bus: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="4" width="15" height="13" rx="2.5"/><path d="M4.5 11h15M7 17v2.5M17 17v2.5"/><circle cx="8" cy="14" r=".8" fill="currentColor"/><circle cx="16" cy="14" r=".8" fill="currentColor"/></svg>',
};

function groundHours(hours) {
  const whole = Math.floor(hours);
  let minutes = Math.round(((hours - whole) * 60) / 5) * 5;
  let h = whole;
  if (minutes === 60) { h += 1; minutes = 0; }
  if (!h) return `${minutes} min`;
  return minutes ? `${h} h ${String(minutes).padStart(2, '0')}` : `${h} h`;
}

function groundPrice(price) {
  if (!price) return '';
  const lo = typeof money === 'function' ? money(price.low) : `€${price.low}`;
  const hi = typeof money === 'function' ? money(price.high) : `€${price.high}`;
  return price.low === price.high ? `about ${lo}` : `about ${lo}–${hi}`;
}

function groundIcon(mode) {
  const i = document.createElement('span');
  i.className = `ground-icon is-${mode}`;
  i.innerHTML = GROUND_ICONS[mode] || GROUND_ICONS.train;
  return i;
}

// "High-speed train · 2 h 10 · about €21–34"
function groundLine(option) {
  return `${option.name} · ${groundHours(option.hours)} · ${groundPrice(option.price)}`;
}

const groundCache = new Map();
function loadGround(from, to, flightEur = null) {
  const key = `${from}|${to}|${flightEur === null ? '' : Math.round(flightEur)}`;
  if (!groundCache.has(key)) {
    const params = { origin: from, destination: to };
    if (flightEur !== null && Number.isFinite(flightEur)) params.flight_eur = Math.round(flightEur);
    groundCache.set(key, fetch(`/api/ground?${new URLSearchParams(params)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return groundCache.get(key);
}

function loadGroundNearby(place, maxHours = 3.5, limit = 6) {
  const key = `near|${place}|${maxHours}|${limit}`;
  if (!groundCache.has(key)) {
    groundCache.set(key, fetch(`/api/ground/nearby?${new URLSearchParams({ place, max_hours: maxHours, limit })}`)
      .then((r) => (r.ok ? r.json() : null)).then((d) => (d ? d.nearby : [])).catch(() => []));
  }
  return groundCache.get(key);
}

/* A list of places close by on the ground: name and country, how (icon, time, price), "day trip" when two hours or less.
   opts.action(item) -> a button (or null) at the end of each row. */
function groundNearbyList(items, opts = {}) {
  const list = document.createElement('ul');
  list.className = 'ground-list';
  items.forEach((item) => {
    const li = document.createElement('li');
    li.appendChild(groundIcon(item.best.mode));
    const words = document.createElement('div');
    words.className = 'ground-words';
    const top = document.createElement('strong');
    top.textContent = item.name;
    if (item.country && opts.country !== false) {
      const c = document.createElement('small');
      c.textContent = ` ${item.country}`;
      c.className = 'ground-country';
      top.appendChild(c);
    }
    const how = document.createElement('small');
    how.textContent = `${item.best.name} · ${groundHours(item.best.hours)} · ${groundPrice(item.best.price)}`;
    words.append(top, how);
    li.appendChild(words);
    if (item.day_trip) {
      const tag = document.createElement('span');
      tag.className = 'ground-tag';
      tag.textContent = 'Day trip';
      li.appendChild(tag);
    }
    const button = opts.action ? opts.action(item) : null;
    if (button) li.appendChild(button);
    list.appendChild(li);
  });
  return list;
}

/* A short box comparing going by land with flying, for one leg: the best way by land, and why it is the better idea when it
   is. Fills `box` once the server answers; leaves it empty when there is no way by land. */
function groundLegNote(box, from, to, flightEur = null, opts = {}) {
  box.classList.add('ground-leg');
  box.hidden = true;
  loadGround(from, to, flightEur).then((g) => {
    if (!g || !g.options || !g.options.length || !box.isConnected) return;
    box.replaceChildren();
    box.hidden = false;
    box.classList.toggle('is-better', !!g.better_than_flying);
    const head = document.createElement('div');
    head.className = 'ground-leg-head';
    head.appendChild(groundIcon(g.best.mode));
    const words = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = g.better_than_flying ? `Better by ${g.best.mode === 'bus' ? 'bus' : 'train'}` : `Or by ${g.best.mode === 'bus' ? 'bus' : 'train'}`;
    const line = document.createElement('small');
    line.textContent = `${g.best.name} · ${groundHours(g.best.hours)} · ${groundPrice(g.best.price)} per person`;
    words.append(title, line);
    head.appendChild(words);
    box.appendChild(head);
    if (opts.compact) return;
    const more = document.createElement('p');
    more.className = 'ground-leg-why';
    const others = g.options.slice(1).map((o) => `${o.name.toLowerCase()} ${groundHours(o.hours)}, ${groundPrice(o.price)}`);
    more.textContent = `${g.better_than_flying && g.why ? `${g.why}. ` : ''}Flying is about ${groundHours(g.flying_hours)} door to door${others.length ? `; also ${others.join('; ')}` : ''}. Estimates, not quoted fares.`;
    box.appendChild(more);
  });
  return box;
}
