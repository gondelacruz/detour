/* Detour: the trip deck. Nine slides for one trip: cover, route, visas, costs, day by day, stays, photos, tips and a checklist.
   The server builds the deck (POST /api/trip-deck, server/deck.py) from the same data as the rest of the app; this file only
   draws it. Swipe, use the arrows or the arrow keys to move; "Print or save as PDF" prints every slide on its own page.
   Photos are looked up here, on Wikipedia and Wikimedia Commons, and every one shows its author and licence. */

let deckBox = null;
let deckState = null;

function closeDeck() {
  if (deckBox) {
    deckBox.remove();
    deckBox = null;
    deckState = null;
    document.body.classList.remove('has-deck');
    document.removeEventListener('keydown', deckKeys);
  }
}

function deckKeys(event) {
  if (!deckState) return;
  if (event.key === 'Escape') closeDeck();
  else if (event.key === 'ArrowRight') deckState.go(deckState.current + 1);
  else if (event.key === 'ArrowLeft') deckState.go(deckState.current - 1);
}

/* The saved discounts as plain lines for the tips slide. A signed-out visitor has none. */
function deckDiscounts() {
  const acc = typeof currentAccount === 'function' ? currentAccount() : null;
  if (!acc || !Array.isArray(acc.discounts)) return [];
  return acc.discounts.slice(0, 20).map((d) => {
    const off = d.percent ? `${d.percent}% off` : `${money(d.fixed)} off`;
    const scope = d.kind === 'hotel' ? 'hotels' : d.airline === ANY_AIRLINE ? 'any airline' : d.airline;
    const where = d.where && d.where !== ANYWHERE ? (d.kind === 'hotel' ? ` in ${d.where}` : ` from ${d.where}`) : '';
    return `${off}, ${scope}${where}`.slice(0, 120);
  });
}

/* Asks the server for a deck. Never throws: { ok: true, data } or { ok: false, message }. */
async function loadTripDeck(request) {
  const controller = new AbortController();
  // a city nobody has asked for yet gets its guide written first, which can take most of a minute
  const timer = setTimeout(() => controller.abort(), 75000);
  try {
    const response = await fetch('/api/trip-deck', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, message: typeof body.detail === 'string' ? body.detail : `The server answered ${response.status}` };
    return { ok: true, data: body };
  } catch (error) {
    return { ok: false, message: error.name === 'AbortError' ? 'The deck took too long to build.' : 'Could not reach the server.' };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- photos and their credits ---------- */

const deckPhotoCache = new Map();
const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';

// Text of an HTML string without ever loading anything from it
function plainText(html) {
  const body = new DOMParser().parseFromString(String(html || ''), 'text/html').body;
  body.querySelectorAll('script, style').forEach((node) => node.remove());
  return body.textContent.replace(/\s+/g, ' ').trim();
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Answered ${response.status}`);
  return response.json();
}

/* One photo for a search such as "Hagia Sophia Istanbul": the best matching Wikipedia article's main picture,
   with the author and licence read from its Commons file page. Resolves null when there is no picture.
   When the licence cannot be read, the credit says so and links to the file page instead of guessing. */
function loadDeckPhoto(query) {
  if (!deckPhotoCache.has(query)) {
    deckPhotoCache.set(query, (async () => {
      try {
        const found = await getJson(`${WIKI_API}?${new URLSearchParams({
          action: 'query', format: 'json', origin: '*', generator: 'search', gsrsearch: query, gsrlimit: '1',
          prop: 'pageimages', piprop: 'thumbnail|name', pithumbsize: '900', redirects: '1',
        })}`);
        const page = Object.values((found.query && found.query.pages) || {})[0];
        if (!page || !page.thumbnail || !page.pageimage) return null;
        const photo = { url: page.thumbnail.source, article: page.title, file: page.pageimage, author: null, license: null,
                        file_page: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(page.pageimage)}`, license_url: null };
        try {
          const meta = await getJson(`${COMMONS_API}?${new URLSearchParams({
            action: 'query', format: 'json', origin: '*', titles: `File:${page.pageimage}`, prop: 'imageinfo',
            iiprop: 'extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl',
          })}`);
          const info = Object.values((meta.query && meta.query.pages) || {})[0];
          const data = info && info.imageinfo && info.imageinfo[0] && info.imageinfo[0].extmetadata;
          if (data) {
            photo.author = data.Artist ? plainText(data.Artist.value) || null : null;
            photo.license = data.LicenseShortName ? plainText(data.LicenseShortName.value) || null : null;
            photo.license_url = data.LicenseUrl && /^https?:\/\//.test(data.LicenseUrl.value) ? data.LicenseUrl.value : null;
          }
        } catch (error) { /* the credit falls back to the file page below */ }
        return photo;
      } catch (error) {
        return null;
      }
    })());
  }
  return deckPhotoCache.get(query);
}

// "Photo: Author, CC BY-SA 4.0, from the Wikipedia article X" (or a link to the file page when the licence could not be read)
function photoCredit(photo) {
  const credit = el('small');
  credit.className = 'deck-credit';
  if (photo.author && photo.license) {
    credit.append(`Photo: ${photo.author}, `);
    if (photo.license_url) {
      const link = el('a', photo.license);
      link.href = photo.license_url;
      link.target = '_blank';
      link.rel = 'noopener';
      credit.appendChild(link);
    } else credit.append(photo.license);
  } else {
    credit.append('Photo: licence not read, see ');
    const link = el('a', 'the file page');
    link.href = photo.file_page;
    link.target = '_blank';
    link.rel = 'noopener';
    credit.appendChild(link);
  }
  credit.append(` · Wikimedia Commons · from the Wikipedia article ${photo.article}`);
  return credit;
}

/* ---------- small helpers ---------- */

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, String(v)));
  return node;
}

function slideShell(slide, extraClass = '') {
  const section = el('section');
  section.className = `deck-slide deck-${slide.kind}${extraClass ? ` ${extraClass}` : ''}`;
  section.id = `deck-${slide.id}`;
  section.setAttribute('aria-label', slide.title);
  return section;
}

function slideHeading(slide, text) {
  const head = el('h3', text || slide.title);
  head.className = 'deck-title';
  return head;
}

function deckNote(text) {
  const p = el('p', text);
  p.className = 'deck-note';
  return p;
}

function deckLink(text, href) {
  const a = el('a', text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

function chip(text, group) {
  const span = el('span', text);
  span.className = `deck-chip is-${group}`;
  return span;
}

const DECK_WEEKDAY = { weekday: 'short', day: 'numeric', month: 'short' };
function deckDate(iso) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', DECK_WEEKDAY);
}

/* ---------- the slides ---------- */

function drawCover(slide, deck, photos) {
  const section = slideShell(slide);
  const banner = el('div');
  banner.className = 'deck-banner';
  const credit = el('div');
  credit.className = 'deck-banner-credit';
  const words = el('div');
  words.className = 'deck-cover-words';
  const eyebrow = el('p', 'Trip deck');
  eyebrow.className = 'deck-eyebrow';
  const title = el('h2', slide.title);
  title.className = 'deck-cover-title';
  words.append(eyebrow, title, el('p', slide.subtitle));
  const facts = el('dl');
  facts.className = 'deck-facts';
  slide.facts.forEach((f) => {
    const box = el('div');
    box.append(el('dt', f.label), el('dd', f.value));
    facts.appendChild(box);
  });
  section.append(banner, words, facts, credit, deckNote(deck.disclaimer));
  // The first photo that loads becomes the banner
  photos.then((list) => {
    const first = list.find((p) => p.photo);
    if (!first) return;
    banner.style.backgroundImage = `url("${first.photo.url}")`;
    banner.classList.add('has-photo');
    credit.appendChild(photoCredit(first.photo));
  });
  return section;
}

/* The route on a simple map: country outlines from data/countries.geo.json, the start points as rings and the
   stops as numbered dots joined in order. Positions are to scale; the lines are straight, not flight paths. */
const MAP_W = 640;
const MAP_H = 340;

function projector(points) {
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const k = Math.max(0.2, Math.cos((midLat * Math.PI) / 180));
  let w = (Math.max(...lons) - Math.min(...lons)) * k;
  let h = Math.max(...lats) - Math.min(...lats);
  w = Math.max(w, 6);
  h = Math.max(h, 6);
  const padX = w * 0.18;
  const padY = h * 0.22;
  const x0 = ((Math.min(...lons) + Math.max(...lons)) / 2) * k - w / 2 - padX;
  const y0 = (Math.min(...lats) + Math.max(...lats)) / 2 + h / 2 + padY;
  const scale = Math.min(MAP_W / (w + 2 * padX), MAP_H / (h + 2 * padY));
  const offX = (MAP_W - (w + 2 * padX) * scale) / 2;
  const offY = (MAP_H - (h + 2 * padY) * scale) / 2;
  const to = (lat, lon) => [offX + (lon * k - x0) * scale, offY + (y0 - lat) * scale];
  const bounds = {
    minLon: (x0 - offX / scale) / k, maxLon: (x0 + (MAP_W - offX) / scale) / k,
    minLat: y0 - (MAP_H - offY) / scale, maxLat: y0 + offY / scale,
  };
  return { to, bounds };
}

function drawOutlines(svg, features, to, bounds) {
  const group = svg.querySelector('.deck-land');
  const rings = [];
  features.forEach((f) => {
    const g = f.geometry;
    if (!g) return;
    const polygons = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    polygons.forEach((poly) => rings.push(poly[0]));
  });
  rings.forEach((ring) => {
    const lons = ring.map((c) => c[0]);
    const lats = ring.map((c) => c[1]);
    if (Math.max(...lons) < bounds.minLon || Math.min(...lons) > bounds.maxLon || Math.max(...lats) < bounds.minLat || Math.min(...lats) > bounds.maxLat) return;
    const d = ring.map((c, i) => `${i ? 'L' : 'M'}${to(c[1], c[0]).map((n) => n.toFixed(1)).join(' ')}`).join('') + 'Z';
    group.appendChild(svgEl('path', { d }));
  });
}

function routeMap(slide) {
  const stops = slide.stops;
  const starts = slide.starts;
  const points = [...starts, ...stops];
  const svg = svgEl('svg', { viewBox: `0 0 ${MAP_W} ${MAP_H}`, role: 'img', class: 'deck-map',
    'aria-label': `Route: ${starts.map((s) => s.name).join(', ')} to ${stops.map((s) => s.name).join(', ')}` });
  svg.appendChild(svgEl('rect', { width: MAP_W, height: MAP_H, class: 'deck-sea' }));
  svg.appendChild(svgEl('g', { class: 'deck-land' }));
  if (!points.length) return svg;
  const { to, bounds } = projector(points);
  const lines = svgEl('g', { class: 'deck-lines' });
  const first = stops[0];
  starts.forEach((s) => {
    const [x1, y1] = to(s.lat, s.lon);
    const [x2, y2] = to(first.lat, first.lon);
    lines.appendChild(svgEl('line', { x1, y1, x2, y2, class: 'deck-line is-start' }));
  });
  stops.slice(1).forEach((s, i) => {
    const [x1, y1] = to(stops[i].lat, stops[i].lon);
    const [x2, y2] = to(s.lat, s.lon);
    lines.appendChild(svgEl('line', { x1, y1, x2, y2, class: 'deck-line' }));
  });
  svg.appendChild(lines);
  const dots = svgEl('g', { class: 'deck-dots' });
  const label = (text, x, y, cls) => {
    const t = svgEl('text', { x: x + 11, y: y + 4, class: `deck-map-label ${cls}` });
    t.textContent = text;
    return t;
  };
  starts.forEach((s) => {
    const [x, y] = to(s.lat, s.lon);
    dots.append(svgEl('circle', { cx: x, cy: y, r: 6, class: 'deck-start' }), label(s.name, x, y, 'is-start'));
  });
  stops.forEach((s, i) => {
    const [x, y] = to(s.lat, s.lon);
    const n = svgEl('text', { x, y: y + 4, class: 'deck-stop-n', 'text-anchor': 'middle' });
    n.textContent = String(i + 1);
    dots.append(svgEl('circle', { cx: x, cy: y, r: 10, class: 'deck-stop' }), n, label(s.name, x + 4, y, ''));
  });
  svg.appendChild(dots);
  svg.projection = { to, bounds };
  return svg;
}

function drawRoute(slide) {
  const section = slideShell(slide);
  section.appendChild(slideHeading(slide));
  const layout = el('div');
  layout.className = 'deck-split';
  const svg = routeMap(slide);
  const list = el('ol');
  list.className = 'deck-route-list';
  slide.starts.forEach((s) => {
    const li = el('li');
    li.className = 'is-start';
    li.append(el('strong', `Start: ${s.name}`), el('span', s.travellers.join(', ')));
    list.appendChild(li);
  });
  slide.stops.forEach((s, i) => {
    const li = el('li');
    li.append(el('strong', `${i + 1}. ${s.name}`), el('span', `${s.country} · ${s.nights} night${s.nights === 1 ? '' : 's'}`));
    list.appendChild(li);
  });
  layout.append(svg, list);
  section.append(layout, deckNote(`${slide.note} The map is to scale; the lines are straight, not flight paths.`));
  if (svg.projection) {
    const { to, bounds } = svg.projection;
    loadOutlines().then((data) => drawOutlines(svg, data.features || [], to, bounds)).catch(() => {});
  }
  return section;
}

function drawVisa(slide) {
  const section = slideShell(slide);
  section.appendChild(slideHeading(slide));
  if (!slide.travellers.length) section.appendChild(deckNote('Add a passport for each traveller to see their visa rules.'));
  const grid = el('div');
  grid.className = 'deck-cards';
  slide.travellers.forEach((person) => {
    const card = el('article');
    card.className = 'deck-card';
    card.append(el('h4', person.name), el('p', `Flying from ${person.from}`));
    const rows = el('ul');
    rows.className = 'deck-rows';
    person.rows.forEach((r) => {
      const li = el('li');
      const head = el('div');
      head.className = 'deck-row-head';
      head.append(el('strong', r.place), chip(r.days ? `${r.label} · ${r.days} days` : r.label, r.group));
      li.append(head, el('span', r.step));
      rows.appendChild(li);
    });
    card.appendChild(rows);
    const fees = el('p');
    fees.className = 'deck-fee';
    if (person.fee_items.length) {
      fees.append(`Visa fees: ${money(person.fee_eur)} in all. `);
      person.fee_items.forEach((i) => {
        fees.append(`${i.detail}, ${money(i.eur)}${i.checked ? `, checked ${i.checked}` : ''} `);
        if (i.source) fees.appendChild(deckLink('(official page)', i.source));
        fees.append('. ');
      });
    } else fees.append('Visa fees: nothing to pay.');
    if (person.fee_unpriced.length) fees.append(` Not priced yet: ${person.fee_unpriced.join(', ')}.`);
    card.appendChild(fees);
    grid.appendChild(card);
  });
  section.appendChild(grid);
  if (slide.no_passport.length) section.appendChild(deckNote(`No passport added for ${slide.no_passport.join(', ')}, so their visa rules are not shown.`));
  section.appendChild(deckNote(slide.disclaimer));
  return section;
}

function drawCost(slide) {
  const section = slideShell(slide);
  section.appendChild(slideHeading(slide, `${slide.title}, per person`));
  const table = el('div');
  table.className = 'deck-cost';
  slide.lines.forEach((line) => {
    const [label, meaning] = COST_BASIS[line.basis] || COST_BASIS.unknown;
    const row = el('div');
    row.className = 'deck-cost-row';
    const what = el('div');
    what.append(el('strong', line.label), el('span', line.detail || ''));
    const basis = chip(label, line.basis);
    basis.title = meaning;
    row.append(what, basis, el('b', line.eur === null ? '—' : money(line.eur)));
    table.appendChild(row);
  });
  const total = el('div');
  total.className = 'deck-cost-row is-total';
  total.append(el('strong', slide.complete ? 'Total' : 'Total so far'), el('span'), el('b', money(slide.total_eur)));
  table.appendChild(total);
  section.appendChild(table);
  if (!slide.complete) section.appendChild(deckNote(`Not in the total: ${slide.unpriced.join(', ')}.`));
  slide.notes.forEach((n) => section.appendChild(deckNote(n)));
  return section;
}

function drawDays(slide) {
  const section = slideShell(slide);
  section.appendChild(slideHeading(slide));
  const list = el('div');
  list.className = 'deck-days';
  slide.days.forEach((d) => {
    const card = el('article');
    card.className = 'deck-day';
    const head = el('header');
    head.append(el('b', `Day ${d.n}`), el('span', [d.date ? deckDate(d.date) : null, d.stop].filter(Boolean).join(' · ')));
    card.append(head, el('h4', d.title));
    const ul = el('ul');
    d.slots.forEach((s) => {
      const li = el('li');
      li.append(el('em', s.when), el('strong', s.name));
      if (s.area || s.hours) li.append(el('small', [s.area, s.hours ? `about ${s.hours} h` : ''].filter(Boolean).join(' · ')));
      if (s.note) li.append(el('span', s.note));
      ul.appendChild(li);
    });
    card.appendChild(ul);
    list.appendChild(card);
  });
  section.append(list, deckNote(slide.note));
  return section;
}

function drawStay(slide) {
  const section = slideShell(slide);
  section.appendChild(slideHeading(slide));
  const grid = el('div');
  grid.className = 'deck-cards';
  slide.places.forEach((p) => {
    const card = el('article');
    card.className = 'deck-card';
    card.append(el('h4', p.name), el('p', `${p.nights} night${p.nights === 1 ? '' : 's'} · ${p.nightly_eur == null ? 'no price estimate for this country yet' : `about ${money(p.nightly_eur)} a night`}`));
    const areas = el('ul');
    areas.className = 'deck-rows';
    p.areas.forEach((a) => {
      const li = el('li');
      li.append(el('strong', a.area), el('span', a.why));
      areas.appendChild(li);
    });
    card.appendChild(areas);
    if (typeof bookingButton === 'function') card.appendChild(bookingButton(`Search stays in ${p.name}`, 'stay', () => p.book, 'book-link deck-book'));
    grid.appendChild(card);
  });
  section.append(grid, deckNote(slide.assumed_dates ? `${slide.note} You have not set dates, so the searches use dates about a month away.` : slide.note));
  return section;
}

function drawPhotos(slide, photos) {
  const section = slideShell(slide);
  section.appendChild(slideHeading(slide));
  const grid = el('div');
  grid.className = 'deck-photos';
  const figures = slide.items.map((item) => {
    const figure = el('figure');
    figure.className = 'deck-photo is-loading';
    const picture = el('div');
    picture.className = 'deck-photo-img';
    figure.append(picture, el('figcaption', `${item.name}, ${item.stop}`));
    grid.appendChild(figure);
    return figure;
  });
  section.append(grid, deckNote(slide.note));
  photos.then((list) => {
    let shown = 0;
    list.forEach((entry, i) => {
      const figure = figures[i];
      figure.classList.remove('is-loading');
      if (!entry.photo) {
        figure.classList.add('is-empty');
        return;
      }
      shown += 1;
      figure.firstChild.style.backgroundImage = `url("${entry.photo.url}")`;
      figure.appendChild(photoCredit(entry.photo));
    });
    if (!shown) section.appendChild(deckNote('No photos could be loaded just now.'));
  });
  return section;
}

function drawTips(slide) {
  const section = slideShell(slide);
  section.appendChild(slideHeading(slide));
  const list = el('ul');
  list.className = 'deck-list';
  slide.tips.forEach((t) => list.appendChild(el('li', t)));
  section.appendChild(list);
  const own = el('div');
  own.className = 'deck-card';
  own.appendChild(el('h4', 'Your saved discounts'));
  if (slide.discounts.length) {
    const ul = el('ul');
    ul.className = 'deck-list';
    slide.discounts.forEach((d) => ul.appendChild(el('li', d)));
    own.append(ul, deckNote(slide.discount_note));
  } else own.appendChild(deckNote('None saved. Add airline and hotel discounts in your account and they show here.'));
  section.appendChild(own);
  return section;
}

function drawChecklist(slide) {
  const section = slideShell(slide);
  section.appendChild(slideHeading(slide));
  const grid = el('div');
  grid.className = 'deck-cards';
  slide.groups.forEach((g) => {
    const card = el('article');
    card.className = 'deck-card';
    card.appendChild(el('h4', g.title));
    const ul = el('ul');
    ul.className = 'deck-checks';
    g.items.forEach((text) => {
      const li = el('li');
      const label = el('label');
      const box = el('input');
      box.type = 'checkbox';
      label.append(box, el('span', text));
      li.appendChild(label);
      ul.appendChild(li);
    });
    card.appendChild(ul);
    grid.appendChild(card);
  });
  section.append(grid, deckNote(slide.note));
  return section;
}

/* ---------- the viewer ---------- */

/* The deck as a PowerPoint file: the server builds it from the same trip, and downloads the photos the viewer found
   (from Wikimedia only), each with the credit shown here. Throws with a plain message when it cannot. */
async function downloadDeckPptx(request, deck, photos) {
  const found = await photos;
  const body = {
    ...request,
    photos: found.filter((p) => p.photo).slice(0, 12).map((p) => ({ query: p.item.query, url: p.photo.url, credit: photoCredit(p.photo).textContent.slice(0, 400) })),
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  let response;
  try {
    response = await fetch('/api/trip-deck/pptx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal });
  } catch (error) {
    throw new Error(error.name === 'AbortError' ? 'The file took too long to make.' : 'Could not reach the server.');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const detail = await response.json().then((b) => b.detail).catch(() => null);
    throw new Error(typeof detail === 'string' ? detail : `The server answered ${response.status}`);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `detour-${deck.title.replace(/→/g, 'to').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'trip'}.pptx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// Every photo of the deck, looked up once and shared by the cover and the photos slide
function deckPhotos(deck) {
  const slide = deck.slides.find((s) => s.kind === 'photos');
  const items = slide ? slide.items : [];
  return Promise.all(items.map((item) => loadDeckPhoto(item.query).then((photo) => ({ item, photo }))));
}

function openDeckWith(deck, request = null) {
  closeDeck();
  const photos = deckPhotos(deck);
  const draw = { cover: (s) => drawCover(s, deck, photos), route: drawRoute, visa: drawVisa, cost: drawCost, days: drawDays,
    stay: drawStay, photos: (s) => drawPhotos(s, photos), tips: drawTips, checklist: drawChecklist };

  const overlay = el('div');
  overlay.className = 'deck-overlay';
  const box = el('div');
  box.className = 'deck';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', `Trip deck: ${deck.title}`);

  const head = el('div');
  head.className = 'deck-head';
  const names = el('div');
  names.append(el('h3', deck.title), el('p', `${deck.nights} night${deck.nights === 1 ? '' : 's'} · ${deck.people} ${deck.people === 1 ? 'person' : 'people'} · amounts per person`));
  const actions = el('div');
  actions.className = 'deck-actions';
  const print = el('button', 'Print or save as PDF');
  print.type = 'button';
  print.className = 'pill';
  print.addEventListener('click', () => window.print());
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'itin-close';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closeDeck);
  const exportNote = el('small', '');
  exportNote.className = 'deck-export-note';
  exportNote.hidden = true;
  actions.appendChild(print);
  if (request) {
    const pptx = el('button', 'PowerPoint');
    pptx.type = 'button';
    pptx.className = 'pill deck-pptx';
    pptx.addEventListener('click', async () => {
      pptx.disabled = true;
      pptx.textContent = 'Making the file…';
      exportNote.hidden = true;
      try {
        await downloadDeckPptx(request, deck, photos);
      } catch (error) {
        exportNote.textContent = `Could not make the PowerPoint: ${error.message}`;
        exportNote.hidden = false;
      }
      pptx.disabled = false;
      pptx.textContent = 'PowerPoint';
    });
    actions.appendChild(pptx);
  }
  actions.appendChild(close);
  head.append(names, actions, exportNote);

  const stage = el('div');
  stage.className = 'deck-stage';
  const slides = deck.slides.map((s) => draw[s.kind](s));
  slides.forEach((s) => stage.appendChild(s));

  const pager = el('div');
  pager.className = 'deck-pager';
  const prev = el('button');
  prev.type = 'button';
  prev.className = 'itin-arrow';
  prev.setAttribute('aria-label', 'Previous slide');
  prev.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
  const next = el('button');
  next.type = 'button';
  next.className = 'itin-arrow';
  next.setAttribute('aria-label', 'Next slide');
  next.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  const dots = el('div');
  dots.className = 'deck-dots-nav';
  const buttons = deck.slides.map((s, i) => {
    const dot = el('button', s.title);
    dot.type = 'button';
    dot.className = 'deck-dot';
    dot.setAttribute('aria-label', `Slide ${i + 1}: ${s.title}`);
    dot.addEventListener('click', () => go(i));
    dots.appendChild(dot);
    return dot;
  });
  pager.append(prev, dots, next);
  prev.addEventListener('click', () => go(state.current - 1));
  next.addEventListener('click', () => go(state.current + 1));

  const state = { current: 0, go: (i) => go(i) };
  function mark(i) {
    state.current = i;
    buttons.forEach((b, k) => {
      b.classList.toggle('is-on', k === i);
      if (k === i) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    prev.disabled = i === 0;
    next.disabled = i === slides.length - 1;
  }
  function go(i) {
    const target = Math.max(0, Math.min(slides.length - 1, i));
    mark(target);
    const left = target * stage.clientWidth;
    if (typeof stage.scrollTo === 'function') stage.scrollTo({ left, behavior: 'smooth' });
    else stage.scrollLeft = left;
  }
  stage.addEventListener('scroll', () => {
    if (!stage.clientWidth) return;
    const i = Math.round(stage.scrollLeft / stage.clientWidth);
    if (i !== state.current && i >= 0 && i < slides.length) mark(i);
  });

  box.append(head, stage, pager);
  overlay.appendChild(box);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeDeck();
  });
  document.body.appendChild(overlay);
  document.body.classList.add('has-deck');
  document.addEventListener('keydown', deckKeys);
  deckBox = overlay;
  deckState = state;
  mark(0);
  return overlay;
}

/* Opens the deck for a trip. options: { stops: [{ name, nights }], travellers, people, depart, flight } (see POST /api/trip-deck).
   A small box tells the person when the server cannot build it. */
async function openDeck(options) {
  const request = { ...options, discounts: options.discounts || deckDiscounts() };
  if (!request.depart) delete request.depart;
  if (!request.flight) delete request.flight;
  const result = await loadTripDeck(request);
  if (!result.ok) return { ok: false, message: result.message };
  openDeckWith(result.data, request);
  return { ok: true };
}

/* A button that opens the deck; it shows what went wrong under itself instead of failing quietly. */
function deckButton(options, label = 'Trip deck') {
  const wrap = el('div');
  wrap.className = 'deck-btn-wrap';
  const button = el('button');
  button.type = 'button';
  button.className = 'itin-btn deck-btn';
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 19v2M16 19v2M3 10h18"/></svg>';
  button.appendChild(el('span', label));
  const note = el('small', '');
  note.className = 'book-link-note';
  note.hidden = true;
  button.addEventListener('click', async (event) => {
    event.stopPropagation();
    // No text while it builds: the button goes slowly blue and blinks, with a small spinner (a city's first guide can take up to a minute)
    button.disabled = true;
    button.classList.add('is-loading');
    button.setAttribute('aria-busy', 'true');
    note.hidden = true;
    const result = await openDeck(typeof options === 'function' ? options() : options);
    button.disabled = false;
    button.classList.remove('is-loading');
    button.removeAttribute('aria-busy');
    if (!result.ok) {
      note.textContent = `Could not build the deck: ${result.message}`;
      note.hidden = false;
    }
  });
  wrap.append(button, note);
  return wrap;
}

/* What the server needs to build the deck of a trip card (plan.js builds the trip). */
function tripDeckOptions(trip) {
  const flightEach = trip.people ? trip.flights / trip.people : 0;
  const basis = trip.flightBasis || 'estimate';
  return {
    stops: tripStopsWithNights(trip),
    travellers: (trip.travellers || []).map((t) => ({ name: t.name, passports: t.passports, origin: t.origin })),
    people: trip.people,
    depart: trip.dates && trip.dates.from ? (typeof trip.dates.from === 'string' ? trip.dates.from : isoDay(trip.dates.from)) : null,
    flight: flightEach > 0 ? { eur: flightEach, basis, source: basis === 'live' ? 'Google Flights' : 'Cheapest tickets seen in recent searches', checked_at: trip.flightsAsOf || undefined } : null,
  };
}
