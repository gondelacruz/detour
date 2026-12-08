/* Detour: an itinerary idea for any destination, day by day, in a pop-up.
   A line of days at the top (one circle per day, arrows to move), then pictures on the left and the plan
   for the day on the right. The plan comes from the server (POST /api/itinerary): the same guides and day planner as
   the trip deck, so the places are the AI-written guide's (or the hand-written one's) and the pop-up says which.
   When the server cannot be reached, or does not know a place, the old fixed outline is shown instead and says so. */

const ITIN_AFTERNOONS = [
  'Wander the old quarter with no plan',
  'A local market, and lunch at its stalls',
  'The main museum, at a slow pace',
  'A free walking tour with a local guide',
  'Parks and viewpoints across the city',
  'A cooking or craft class',
  'A half-day trip just outside the city',
  'Cafés and small shops in a quieter neighbourhood',
];
const ITIN_EVENINGS = [
  'Sunset at the best viewpoint, then dinner nearby',
  'Street food and a night market',
  'A traditional dinner in a family-run place',
  'Live music in a small bar',
  'A rooftop for the city lights',
  'A long dinner and an early night',
];
const ITIN_TIPS = [
  'Buy a day pass for public transport: it pays for itself by the second ride.',
  'Book the busiest sight for the first slot of the morning.',
  'Lunch menus are much cheaper than dinner in most places.',
  'Carry a little cash for markets and small cafés.',
  'Free entry days are worth planning around.',
  'Walk between nearby sights: you see more of the city.',
];

const imageCache = new Map();

// Several pictures of a city, from its Wikipedia page; falls back to the page's main picture
function loadCityImages(title) {
  if (!title) return Promise.resolve([]);
  if (!imageCache.has(title)) {
    imageCache.set(title, fetch(`https://en.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(title)}`)
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((data) => (data.items || [])
        .filter((item) => item.type === 'image' && item.srcset && item.srcset.length && !/\.svg/i.test(item.title || '') && !/(map|flag|coat|logo|location|icon|seal)/i.test(item.title || ''))
        .map((item) => {
          const src = item.srcset[item.srcset.length - 1].src;
          return src.startsWith('//') ? `https:${src}` : src;
        })
        .slice(0, 12))
      .catch(() => [])
      .then((list) => (list.length ? list : loadPhoto(title).then((url) => (url ? [url] : []))))
    );
  }
  return imageCache.get(title);
}

function itinSeed(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)) | 0;
  return Math.abs(h);
}

// The days of the trip: which city each one is in, and what to do
function buildItinerary(stops, nights) {
  const cities = stops.filter(Boolean);
  const total = Math.max(2, Math.min(21, (nights || 4) + 1));
  const per = Math.max(1, Math.floor(total / cities.length));
  const days = [];
  cities.forEach((city, ci) => {
    const count = ci === cities.length - 1 ? total - per * (cities.length - 1) : per;
    const seed = itinSeed(city.name);
    const highlights = (city.highlights && city.highlights.length ? city.highlights : [`The centre of ${city.name}`]).slice();
    for (let i = 0; i < count; i += 1) {
      const first = days.length === 0;
      const last = days.length === total - 1;
      const arriving = i === 0 && !first;
      const n = seed + i;
      let title;
      let parts;
      if (first) {
        title = `Arrive in ${city.name}`;
        parts = [
          ['Morning', 'Land, drop your bags and get a transport card'],
          ['Afternoon', highlights[0]],
          ['Evening', ITIN_EVENINGS[n % ITIN_EVENINGS.length]],
        ];
      } else if (last) {
        title = 'Last morning';
        parts = [
          ['Morning', `A slow breakfast and one last walk in ${city.name}`],
          ['Afternoon', 'Pick up the bags and head to the airport'],
        ];
      } else if (arriving) {
        title = `On to ${city.name}`;
        parts = [
          ['Morning', `Travel from ${cities[ci - 1].name} to ${city.name}`],
          ['Afternoon', highlights[0]],
          ['Evening', ITIN_EVENINGS[(n + 2) % ITIN_EVENINGS.length]],
        ];
      } else {
        const highlight = highlights[i % highlights.length];
        title = highlight;
        parts = [
          ['Morning', highlight],
          ['Afternoon', ITIN_AFTERNOONS[(n + i) % ITIN_AFTERNOONS.length]],
          ['Evening', ITIN_EVENINGS[(n + i) % ITIN_EVENINGS.length]],
        ];
      }
      days.push({ city, title, parts, tip: ITIN_TIPS[(n + days.length) % ITIN_TIPS.length], index: i });
    }
  });
  return days;
}

/* The fixed outline's days in the pop-up's shape: { city, title, slots: [{ when, name, area, hours, note }], tip, index } */
function itinTemplateDays(cities, nights) {
  return buildItinerary(cities, nights).map((d) => ({
    city: d.city,
    title: d.title,
    slots: d.parts.map(([when, name]) => ({ when, name, area: '', hours: 0, note: '' })),
    tip: d.tip,
    index: d.index,
  }));
}

/* Nights for each place: the ones the caller gave (the trip's own split), else the total shared out evenly. At most 20 in all. */
function itinNights(count, nights, given) {
  let left = 20;
  const cap = (n) => { const k = Math.max(0, Math.min(left, Math.round(Number.isFinite(n) ? n : 0))); left -= k; return k; };
  if (Array.isArray(given) && given.length === count && given.every((n) => Number.isFinite(n))) return given.map(cap);
  const total = Math.max(1, Math.min(20, Math.round(nights || 4)));
  const base = Math.floor(total / count);
  const extra = total % count;
  return Array.from({ length: count }, (_, i) => base + (i < extra ? 1 : 0));
}

/* The trip's own night split, for the callers that have a trip card; null when it cannot be worked out. */
function itinStopNights(trip) {
  try {
    const list = typeof tripStopsWithNights === 'function' ? tripStopsWithNights(trip) : null;
    if (list && list.length === trip.stops.length && list.every((x) => Number.isFinite(x.nights))) return list.map((x) => x.nights);
  } catch (error) { /* a trip without nights: the total is shared out evenly */ }
  return null;
}

/* Asks the server for the plan. Never throws: { ok: true, data } or { ok: false, message }. */
async function loadItinerary(stops, from) {
  const controller = new AbortController();
  // a city nobody has asked for yet gets its guide written first, which can take most of a minute
  const timer = setTimeout(() => controller.abort(), 75000);
  try {
    const request = { stops };
    if (from) request.depart = from;
    const response = await fetch('/api/itinerary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, message: typeof body.detail === 'string' ? body.detail : `The server answered ${response.status}` };
    if (!body || !Array.isArray(body.days) || !body.days.length) return { ok: false, message: 'The server sent no days.' };
    return { ok: true, data: body };
  } catch (error) {
    return { ok: false, message: error.name === 'AbortError' ? 'The plan took too long to write.' : 'Could not reach the server.' };
  } finally {
    clearTimeout(timer);
  }
}

/* The server's days in the pop-up's shape. A place's tip shows on its first day only. */
function itinDaysFromPlan(plan, cities) {
  const byName = new Map(cities.map((c) => [c.name.toLowerCase(), c]));
  const seen = new Map();
  const tipped = new Set();
  return plan.days.map((d) => {
    const city = byName.get(String(d.stop).toLowerCase()) || cities[cities.length - 1];
    const index = seen.get(city.name) || 0;
    seen.set(city.name, index + 1);
    const tip = plan.tips && plan.tips[d.stop] && !tipped.has(d.stop) ? plan.tips[d.stop].text : '';
    if (tip) tipped.add(d.stop);
    return {
      city,
      title: String(d.title || ''),
      slots: (d.slots || []).map((x) => ({ when: String(x.when || ''), name: String(x.name || ''), area: String(x.area || ''), hours: Number(x.hours) || 0, note: String(x.note || '') })),
      tip,
      index,
    };
  });
}

let itinBox = null;
let itinToken = 0;

function closeItinerary() {
  itinToken += 1;     // a plan still on its way is dropped
  if (itinBox) {
    itinBox.remove();
    itinBox = null;
    document.removeEventListener('keydown', itinKeys);
  }
}

function itinKeys(event) {
  if (!itinBox) return;
  if (event.key === 'Escape') closeItinerary();
  else if (event.key === 'ArrowRight' && itinBox.go) itinBox.go(1);
  else if (event.key === 'ArrowLeft' && itinBox.go) itinBox.go(-1);
}

/* options: { stops: [{ name, country, wiki, highlights }] or names, nights, stopNights: [nights per stop], from: 'YYYY-MM-DD' or null }
   The pop-up opens at once and says it is writing the plan; the plan replaces that when the server answers. */
function openItinerary(options) {
  const { stops, nights, stopNights = null, from = null } = options;
  closeItinerary();
  const cities = stops.map((s) => {
    const full = typeof s === 'string' ? CITIES.find((c) => c.name === s) : CITIES.find((c) => c.name === s.name) || s;
    return full ? { name: full.name, country: full.country, wiki: full.wiki || full.name, highlights: full.highlights || [] } : null;
  }).filter(Boolean);
  if (!cities.length) return;
  const split = itinNights(cities.length, nights, stopNights && stopNights.length === stops.length ? stopNights : null);
  const fromIso = from ? (typeof from === 'string' ? from : isoDay(from)) : null;
  const start = fromIso ? parseIso(fromIso) : null;
  const token = itinToken;

  const overlay = el('div');
  overlay.className = 'itin-overlay';
  const box = el('div');
  box.className = 'itin is-loading';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Itinerary idea');

  const head = el('div');
  head.className = 'itin-head';
  const titles = el('div');
  const subtitle = el('p', 'Writing the day plan…');
  titles.append(el('h3', cities.map((c) => c.name).join(' · ')), subtitle);
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'itin-close';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closeItinerary);
  head.append(titles, close);

  const waiting = el('div');
  waiting.className = 'itin-wait';
  waiting.setAttribute('role', 'status');
  waiting.append(el('b', 'Writing the itinerary'), el('p', 'A city for the first time can take up to a minute while its guide is written. After that it opens at once.'));
  box.append(head, waiting);
  overlay.appendChild(box);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) closeItinerary(); });
  document.body.appendChild(overlay);
  itinBox = overlay;
  document.addEventListener('keydown', itinKeys);
  close.focus();

  const request = cities.map((c, i) => ({ name: c.name, nights: split[i] }));
  loadItinerary(request, fromIso).then((result) => {
    if (token !== itinToken || itinBox !== overlay) return;
    let days;
    let note;
    let problem = '';
    if (result.ok) {
      days = itinDaysFromPlan(result.data, cities);
      note = String(result.data.note || '');
    } else {
      days = itinTemplateDays(cities, split.reduce((a, b) => a + b, 0));
      problem = result.message;
      note = 'A general outline, not written for these places: Detour could not load its guides for this trip.';
    }
    const save = () => saveIdeaTrip({ stops: cities, nights: split.reduce((a, b) => a + b, 0), travellers: options.travellers || [], dates: fromIso ? { from: fromIso, to: '' } : null });
    save.options = { stops: cities, nights: split.reduce((a, b) => a + b, 0), from: fromIso || null, travellers: options.travellers || [] };
    drawItinerary({ overlay, box, head, subtitle, waiting, days, cities, start, note, problem, retry: () => openItinerary(options), item: options.item || null, save });
  });
}

function drawItinerary({ overlay, box, head = null, subtitle, waiting, days, start, note, problem, retry, item = null, save = null }) {
  let current = 0;
  // Save trip: keeps this idea in Review my plans (the bookmark), where its itinerary can be made their own
  if (head && save && !item) {
    const keep = el('button');
    keep.type = 'button';
    keep.className = 'itin-save';
    const paint = (done) => {
      keep.classList.toggle('is-on', done);
      keep.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4.2L6 20V5a1 1 0 0 1 1-1z"/></svg><span>${done ? 'Saved' : 'Save'}</span>`;
    };
    const opts = typeof findSameTrip === 'function' ? save.options : null;
    paint(!!(opts && ideaIsSaved(opts)));
    keep.addEventListener('click', (event) => {
      event.stopPropagation();
      openSaveSheet(keep, {
        title: opts ? saveTripTitle(opts.stops, opts.nights) : 'This itinerary',
        saved: () => !!(opts && ideaIsSaved(opts)),
        save: () => save(),
        watch: () => (opts ? tripWatchDraft(opts) : null),
        after: () => paint(!!(opts && ideaIsSaved(opts))),
      });
    });
    head.insertBefore(keep, head.lastElementChild);
  }
  box.classList.remove('is-loading');
  subtitle.textContent = `${days.length} days${start ? ` · ${shortRange(start, addDays(start, days.length - 1))}` : ''} · an itinerary idea`;

  // The line of days
  const track = el('div');
  track.className = 'itin-track';
  const prev = el('button');
  prev.type = 'button';
  prev.className = 'itin-arrow';
  prev.setAttribute('aria-label', 'Previous day');
  prev.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
  const next = el('button');
  next.type = 'button';
  next.className = 'itin-arrow';
  next.setAttribute('aria-label', 'Next day');
  next.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  const line = el('div');
  line.className = 'itin-line';
  const fill = el('i');
  fill.className = 'itin-fill';
  line.appendChild(fill);
  const dots = days.map((d, i) => {
    const dot = el('button');
    dot.type = 'button';
    dot.className = 'itin-dot';
    dot.style.left = days.length === 1 ? '50%' : `${(i / (days.length - 1)) * 100}%`;
    dot.setAttribute('aria-label', `Day ${i + 1}`);
    dot.appendChild(el('b', String(i + 1)));
    const label = start ? addDays(start, i).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : `Day ${i + 1}`;
    dot.appendChild(el('small', label));
    if (i === 0 || d.city !== days[i - 1].city) dot.classList.add('is-city');
    dot.addEventListener('click', () => show(i));
    line.appendChild(dot);
    return dot;
  });
  track.append(prev, line, next);

  // The day itself
  const body = el('div');
  body.className = 'itin-body';
  const photos = el('div');
  photos.className = 'itin-photos';
  const text = el('div');
  text.className = 'itin-text';
  body.append(photos, text);

  function picture(node, url, tone) {
    node.style.backgroundImage = url ? `url("${url}")` : tone;
  }

  // What is said about where the plan came from, under every day
  function source() {
    const wrap = el('div');
    wrap.className = `itin-source${problem ? ' is-problem' : ''}`;
    wrap.appendChild(el('p', note));
    if (problem) {
      wrap.appendChild(el('small', problem));
      const again = el('button', 'Try again');
      again.type = 'button';
      again.className = 'itin-retry';
      again.addEventListener('click', retry);
      wrap.appendChild(again);
    }
    return wrap;
  }

  let show = function show(i) {
    current = Math.max(0, Math.min(days.length - 1, i));
    const day = days[current];
    dots.forEach((d, k) => {
      d.classList.toggle('is-on', k === current);
      d.classList.toggle('is-done', k < current);
    });
    fill.style.width = days.length === 1 ? '0' : `${(current / (days.length - 1)) * 100}%`;
    prev.disabled = current === 0;
    next.disabled = current === days.length - 1;

    const tones = TRIP_TONES[itinSeed(day.city.name) % TRIP_TONES.length];
    const tone = `linear-gradient(135deg, ${tones[0]}, ${tones[1]})`;
    const big = el('div');
    big.className = 'itin-photo is-big';
    const small1 = el('div');
    small1.className = 'itin-photo';
    const small2 = el('div');
    small2.className = 'itin-photo';
    [big, small1, small2].forEach((p) => picture(p, null, tone));
    const cityTag = el('span', `${day.city.name}, ${day.city.country}`);
    cityTag.className = 'itin-photo-tag';
    big.appendChild(cityTag);
    photos.replaceChildren(big, small1, small2);
    loadCityImages(day.city.wiki).then((list) => {
      if (days[current] !== day || !list.length) return;
      const k = (day.index * 3) % list.length;
      picture(big, list[k], tone);
      picture(small1, list[(k + 1) % list.length], tone);
      picture(small2, list[(k + 2) % list.length], tone);
    });

    const when = start ? addDays(start, current).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
    const kicker = el('p', `Day ${current + 1}${when ? ` · ${when}` : ''}`);
    kicker.className = 'itin-kicker';
    const title = el('h4', day.title);
    const list = el('ol');
    list.className = 'itin-parts';
    day.slots.forEach((slot) => {
      const li = el('li');
      li.className = `is-${slot.when.toLowerCase().replace(/[^a-z]+/g, '-')}`;
      li.append(el('span', slot.when), el('strong', slot.name));
      const where = [slot.area, slot.hours ? `about ${slot.hours} h` : ''].filter(Boolean).join(' · ');
      if (where) li.appendChild(el('small', where));
      if (slot.note) li.appendChild(el('em', slot.note));
      list.appendChild(li);
    });
    const parts = [kicker, title, list];
    if (day.tip) {
      const tip = el('p');
      tip.className = 'itin-tip';
      tip.append(el('b', 'Tip '), day.tip);
      parts.push(tip);
    }
    parts.push(source());
    text.replaceChildren(...parts);
    text.scrollTop = 0;
  };

  // On a phone the day circles are six at a time; the arrows bring the next or the earlier six (the picked day is always in view)
  const PAGE = 6;
  const phone = () => window.matchMedia('(max-width: 760px)').matches;
  let first = 0;
  function showPage() {
    const paged = phone() && days.length > PAGE;
    track.classList.toggle('is-paged', paged);
    if (!paged) {
      dots.forEach((d) => { d.hidden = false; });
      return;
    }
    first = Math.max(0, Math.min(days.length - PAGE, first));
    dots.forEach((d, k) => { d.hidden = k < first || k >= first + PAGE; });
    prev.disabled = first === 0;
    next.disabled = first + PAGE >= days.length;
  }
  const showOne = show;
  show = (i) => {
    showOne(i);
    if (phone() && days.length > PAGE) {
      if (current < first) first = current;
      if (current >= first + PAGE) first = current - PAGE + 1;
    }
    showPage();
  };
  prev.addEventListener('click', () => {
    if (phone() && days.length > PAGE) { first -= PAGE; showPage(); } else show(current - 1);
  });
  next.addEventListener('click', () => {
    if (phone() && days.length > PAGE) { first += PAGE; showPage(); } else show(current + 1);
  });
  waiting.replaceWith(...(item && !problem ? [track, body, itinAcceptBar(item)] : [track, body]));
  box.classList.toggle('has-accept', !!(item && !problem));
  overlay.go = (step) => show(current + step);
  show(0);
}

/* The bottom of the pop-up for a trip of the person's: "Accept itinerary" writes it into their itineraries (the same document the
   itineraries page makes) and goes there, where it can be edited and changed with the AI. */
function itinAcceptBar(item) {
  const bar = el('div');
  bar.className = 'itin-accept';
  const text = el('p', 'Like it? Accept it to keep it in your itineraries, where you can edit it, add flights and hotels and change it with the AI.');
  const side = el('div');
  side.className = 'itin-accept-side';
  const message = el('small');
  message.setAttribute('role', 'status');
  const button = el('button', 'Accept itinerary');
  button.type = 'button';
  button.className = 'itin-accept-btn';
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = 'Saving…';
    message.textContent = '';
    const box = itinBox;
    const result = await itinCreate(item);
    if (!box || itinBox !== box) return;            // the pop-up was closed while it was being written
    if (!result.ok) {
      button.disabled = false;
      button.textContent = 'Accept itinerary';
      message.textContent = result.message || 'The itinerary could not be saved.';
      return;
    }
    const old = itinGet(item.id);
    if (old) Object.assign(result.doc, { flights: old.flights, hotels: old.hotels });
    itinPut(result.doc, item.sample);
    itinMissed.clear();
    closeItinerary();
    if (typeof closeTripDrawer === 'function') closeTripDrawer();
    go(`itinerary/${encodeURIComponent(item.id)}`);
  });
  side.append(message, button);
  bar.append(text, side);
  return bar;
}

// The trip's saved itinerary, if there is one (options.tripId is the id of one of the person's trips)
function itinSavedFor(options) {
  return options && options.tripId ? itinGet(options.tripId) : null;
}

/* A small button for any card that shows a destination. When the trip already has an itinerary the button opens it on the
   itineraries page; otherwise it opens the pop-up idea, which can be accepted into the itineraries. */
function itineraryButton(options, label = 'Explore itinerary') {
  const button = el('button');
  button.type = 'button';
  button.className = 'itin-btn';
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h7a3 3 0 0 1 0 6H10a3 3 0 0 0 0 6h7"/></svg>';
  button.appendChild(el('span', label));
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const opts = typeof options === 'function' ? options() : options;
    if (itinSavedFor(opts)) {
      closeItinerary();
      if (typeof closeTripDrawer === 'function') closeTripDrawer();
      go(`itinerary/${encodeURIComponent(opts.tripId)}`);
      return;
    }
    const item = opts.tripId && typeof allTrips === 'function' ? allTrips().find((t) => t.id === opts.tripId) : null;
    openItinerary(item ? { ...opts, item } : opts);
  });
  return button;
}
