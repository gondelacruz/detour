/* Detour: an itinerary idea for any destination, day by day, in a pop-up.
   A line of days at the top (one circle per day, arrows to move), then pictures on the left and the plan
   for the day on the right. The plan is a sample built from each city's highlights; real ones come later. */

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

let itinBox = null;

function closeItinerary() {
  if (itinBox) {
    itinBox.remove();
    itinBox = null;
    document.removeEventListener('keydown', itinKeys);
  }
}

function itinKeys(event) {
  if (!itinBox) return;
  if (event.key === 'Escape') closeItinerary();
  if (event.key === 'ArrowRight') itinBox.go(1);
  if (event.key === 'ArrowLeft') itinBox.go(-1);
}

// options: { stops: [{ name, country, wiki, highlights }], nights, from: 'YYYY-MM-DD' or null, people }
function openItinerary({ stops, nights, from = null }) {
  closeItinerary();
  const cities = stops.map((s) => {
    const full = typeof s === 'string' ? CITIES.find((c) => c.name === s) : CITIES.find((c) => c.name === s.name) || s;
    return full ? { name: full.name, country: full.country, wiki: full.wiki || full.name, highlights: full.highlights || [] } : null;
  }).filter(Boolean);
  if (!cities.length) return;
  const days = buildItinerary(cities, nights);
  const start = from ? parseIso(typeof from === 'string' ? from : isoDay(from)) : null;
  let current = 0;

  const overlay = el('div');
  overlay.className = 'itin-overlay';
  const box = el('div');
  box.className = 'itin';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Itinerary idea');

  const head = el('div');
  head.className = 'itin-head';
  const titles = el('div');
  const name = cities.map((c) => c.name).join(' · ');
  const sub = `${days.length} days${start ? ` · ${shortRange(start, addDays(start, days.length - 1))}` : ''} · an itinerary idea`;
  titles.append(el('h3', name), el('p', sub));
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'itin-close';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closeItinerary);
  head.append(titles, close);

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

  function show(i) {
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
    day.parts.forEach(([part, what]) => {
      const li = el('li');
      li.className = `is-${part.toLowerCase()}`;
      li.append(el('span', part), el('strong', what));
      list.appendChild(li);
    });
    const tip = el('p');
    tip.className = 'itin-tip';
    tip.append(el('b', 'Tip '), day.tip);
    text.replaceChildren(kicker, title, list, tip);
  }

  prev.addEventListener('click', () => show(current - 1));
  next.addEventListener('click', () => show(current + 1));
  box.append(head, track, body);
  overlay.appendChild(box);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) closeItinerary(); });
  document.body.appendChild(overlay);
  itinBox = overlay;
  itinBox.go = (step) => show(current + step);
  document.addEventListener('keydown', itinKeys);
  show(0);
  close.focus();
}

// A small button that opens the itinerary idea, for any card that shows a destination
function itineraryButton(options, label = 'Explore itinerary') {
  const button = el('button');
  button.type = 'button';
  button.className = 'itin-btn';
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h7a3 3 0 0 1 0 6H10a3 3 0 0 0 0 6h7"/></svg>';
  button.appendChild(el('span', label));
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    openItinerary(typeof options === 'function' ? options() : options);
  });
  return button;
}
