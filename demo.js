/* Detour: the first thing a visitor can do on the home page, with no account.

   Add the friends (a city and a passport each), press the button, and Detour says where all of them can go for the least:
   an animated map with each friend's flight drawn to the winner, and the best few places below with what each person pays.
   "Plan this trip" carries the friends into Plan my trip. The search is the same one the rest of the site uses (/api/search). */

const DEMO_START = [
  { city: 'Madrid', passport: 'es' },
  { city: 'Dubai', passport: 'in' },
  { city: 'London', passport: 'gb' },
];
const DEMO_TONES = ['#1c2630', '#4f88a3', '#3f7d62', '#c4689a', '#dca03f', '#7e6fc4'];
const DEMO_MAX = 6;
const DEMO_W = 640;
const DEMO_H = 360;

const demo = {
  rows: [],        // { id, city: text, place: resolved place or null, passport: ISO code (lower case) }
  next: 1,
  busy: false,
  results: null,
  picked: 0,
  friends: [],     // the friends of the last search, with their places
  frame: 0,
};

function demoPlaceFor(text) {
  const q = (text || '').trim().toLowerCase();
  if (!q) return null;
  return PLACES.find((p) => p.name.toLowerCase() === q) || null;
}

function demoRow(city = '', passport = '') {
  const row = { id: demo.next++, city, place: demoPlaceFor(city), passport };
  demo.rows.push(row);
  return row;
}

function demoEuro(n) {
  return `€${Math.round(n).toLocaleString('en-GB')}`;
}

/* ---------- the form ---------- */

function demoSetup() {
  const host = $('home-demo');
  if (!host || host.dataset.ready) return;
  host.dataset.ready = '1';
  DEMO_START.forEach((s) => demoRow(s.city, s.passport));
  demoDraw();
}

function demoDraw() {
  const host = $('home-demo');
  const form = host.querySelector('.hd-form');
  form.replaceChildren();
  const list = el('div');
  list.className = 'hd-rows';
  demo.rows.forEach((row, i) => list.appendChild(demoFormRow(row, i)));
  form.appendChild(list);

  const actions = el('div');
  actions.className = 'hd-actions';
  const add = el('button', 'Add a friend');
  add.type = 'button';
  add.className = 'ip-ghost hd-add';
  add.disabled = demo.rows.length >= DEMO_MAX;
  add.addEventListener('click', () => { demoRow(); demoDraw(); const inputs = form.querySelectorAll('.hd-city input'); inputs[inputs.length - 1].focus(); });
  const go = el('button', demo.busy ? 'Looking…' : 'Where can we all go?');
  go.type = 'button';
  go.className = 'ip-primary hd-go';
  go.disabled = demo.busy;
  go.addEventListener('click', demoRun);
  actions.append(add, go);
  form.appendChild(actions);
  const note = el('p');
  note.className = 'hd-note';
  note.id = 'hd-note';
  note.hidden = true;
  form.appendChild(note);
}

function demoFormRow(row, i) {
  const wrap = el('div');
  wrap.className = 'hd-row';
  const dot = el('span', String.fromCharCode(65 + i));
  dot.className = 'hd-dot';
  dot.style.background = DEMO_TONES[i % DEMO_TONES.length];

  const cityWrap = el('div');
  cityWrap.className = 'hd-city';
  const input = el('input');
  input.type = 'text';
  input.value = row.city;
  input.placeholder = 'Flying from…';
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-label', `Friend ${i + 1}: where they fly from`);
  const menu = el('div');
  menu.className = 'pop pop-menu align-left';
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;
  cityWrap.append(input, menu);
  const combo = setupPlaceCombo(cityWrap, input, menu);
  const take = () => { row.city = input.value; row.place = combo.resolve() || demoPlaceFor(input.value); };
  input.addEventListener('input', take);
  input.addEventListener('blur', () => setTimeout(take, 150));    // a pick fills the box just before this
  menu.addEventListener('click', () => setTimeout(take, 0));

  const select = el('select');
  select.className = 'hd-passport';
  select.setAttribute('aria-label', `Friend ${i + 1}: passport`);
  const none = el('option', 'Passport');
  none.value = '';
  select.appendChild(none);
  COUNTRIES.forEach((c) => {
    const o = el('option', c.name);
    o.value = c.code;
    select.appendChild(o);
  });
  select.value = row.passport;
  select.addEventListener('change', () => { row.passport = select.value; });

  wrap.append(dot, cityWrap, select);
  if (demo.rows.length > 2) {
    const rm = el('button');
    rm.type = 'button';
    rm.className = 'hd-x';
    rm.setAttribute('aria-label', `Remove friend ${i + 1}`);
    rm.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    rm.addEventListener('click', () => { demo.rows = demo.rows.filter((r) => r !== row); demoDraw(); });
    wrap.appendChild(rm);
  }
  return wrap;
}

function demoSay(text) {
  const note = $('hd-note');
  if (!note) return;
  note.textContent = text;
  note.hidden = !text;
}

/* ---------- searching ---------- */

async function demoRun() {
  if (demo.busy) return;
  demo.rows.forEach((r) => { if (!r.place) r.place = demoPlaceFor(r.city); });
  const missing = demo.rows.find((r) => !r.place || !r.passport);
  if (missing) {
    const n = demo.rows.indexOf(missing) + 1;
    demoDraw();
    demoSay(!missing.place ? `Pick friend ${n}'s city from the list.` : `Choose friend ${n}'s passport.`);
    return;
  }
  demo.busy = true;
  demoDraw();
  const stage = $('home-demo').querySelector('.hd-stage');
  stage.hidden = false;
  stage.replaceChildren();
  const loading = el('p', 'Checking flights and passports…');
  loading.className = 'hd-loading';
  stage.appendChild(loading);
  document.querySelector('.home-intro').classList.add('is-demo');

  let result;
  try {
    const response = await fetch('/api/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        travellers: demo.rows.map((r, i) => ({ name: String.fromCharCode(65 + i), origin: r.place.name, passports: [r.passport.toUpperCase()] })),
        nights: 4,
        limit: 40,
        max_friction: 'electronic',
      }),
    });
    result = { ok: response.ok, data: await response.json().catch(() => null) };
  } catch (error) {
    result = { ok: false, data: null };
  }
  demo.busy = false;
  demoDraw();
  const rows = result.ok && result.data && result.data.results;
  if (!rows || !rows.length) {
    stage.replaceChildren();
    stage.hidden = true;
    demoSay(result.ok ? 'No place works for everyone at once. Try a different passport mix.' : 'Detour could not be reached. If it was asleep, wait a minute and try again.');
    return;
  }
  demoSay('');
  // Real cities first: the search also knows small airports, which make a poor first impression
  const known = rows.filter((r) => CITIES.some((c) => c.name.toLowerCase() === r.destination.name.toLowerCase()) || r.destination.wiki);
  demo.results = (known.length >= 3 ? known : rows).slice(0, 6).map((r) => ({ ...r, destination: { ...r.destination, name: r.destination.name.replace(/\s*\([A-Z]{3}\)$/, '') } }));
  demo.picked = 0;
  demo.friends = demo.rows.map((r, i) => ({ name: String.fromCharCode(65 + i), place: r.place, tone: DEMO_TONES[i % DEMO_TONES.length], code: r.passport }));
  demoShow(true);
}

/* ---------- the result: map and list ---------- */

function demoMerc(lat, lon) {
  const rad = Math.PI / 180;
  return [lon * rad, Math.log(Math.tan(Math.PI / 4 + (Math.max(-80, Math.min(80, lat)) * rad) / 2))];
}

function demoProjector(points) {
  const proj = points.map(([lat, lon]) => demoMerc(lat, lon));
  let minX = Math.min(...proj.map((p) => p[0])); let maxX = Math.max(...proj.map((p) => p[0]));
  let minY = Math.min(...proj.map((p) => p[1])); let maxY = Math.max(...proj.map((p) => p[1]));
  const padX = Math.max((maxX - minX) * 0.22, 0.12); const padY = Math.max((maxY - minY) * 0.3, 0.1);
  minX -= padX; maxX += padX; minY -= padY; maxY += padY;
  const scale = Math.min(DEMO_W / (maxX - minX), DEMO_H / (maxY - minY));
  const offX = (DEMO_W - (maxX - minX) * scale) / 2;
  const offY = (DEMO_H - (maxY - minY) * scale) / 2;
  return {
    at: (lat, lon) => { const [x, y] = demoMerc(lat, lon); return [offX + (x - minX) * scale, offY + (maxY - y) * scale]; },
    scale,
    box: { minX, maxX, minY, maxY },
  };
}

function demoLand(project, features) {
  // Only the countries that touch the picture are drawn, thinned out when the picture is wide
  const rad = Math.PI / 180;
  const { minX, maxX, minY, maxY } = project.box;
  const stride = project.scale < 90 ? 3 : project.scale < 200 ? 2 : 1;
  const parts = [];
  features.forEach((f) => {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    polys.forEach((poly) => {
      const ring = poly[0];
      let touches = false;
      for (let i = 0; i < ring.length; i += 1) {
        const x = ring[i][0] * rad;
        const y = Math.log(Math.tan(Math.PI / 4 + (Math.max(-80, Math.min(80, ring[i][1])) * rad) / 2));
        if (x >= minX && x <= maxX && y >= minY && y <= maxY) { touches = true; break; }
      }
      if (!touches) return;
      let d = '';
      for (let i = 0; i < ring.length; i += stride) {
        const [x, y] = project.at(ring[i][1], ring[i][0]);
        d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
      }
      parts.push(`${d}Z`);
    });
  });
  return parts.join('');
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function demoSvg(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  if (text !== undefined) node.textContent = text;
  return node;
}

const DEMO_PLANE = 'M15 0 L4 -2.4 L-2 -12 L-5.5 -12 L-1.5 -2.4 L-8.5 -2.4 L-11.5 -6.5 L-14 -6.5 L-12 0 L-14 6.5 L-11.5 6.5 L-8.5 2.4 L-1.5 2.4 L-5.5 12 L-2 12 L4 2.4 Z';

async function demoShow(first) {
  const stage = $('home-demo').querySelector('.hd-stage');
  const pick = demo.results[demo.picked];
  const dest = pick.destination;
  cancelAnimationFrame(demo.frame);
  stage.hidden = false;

  let features = [];
  try { features = (await loadOutlines()).features; } catch (error) { features = []; }
  if (!stage.isConnected) return;

  const points = demo.friends.map((f) => [f.place.lat, f.place.lon]).concat([[dest.lat, dest.lon]]);
  const project = demoProjector(points);
  const svg = demoSvg('svg', { viewBox: `0 0 ${DEMO_W} ${DEMO_H}`, class: 'hd-map', role: 'img', 'aria-label': `Where your friends fly from, and ${dest.name}, where they can all meet` });
  const clip = demoSvg('clipPath', { id: 'hd-clip' });
  clip.appendChild(demoSvg('rect', { width: DEMO_W, height: DEMO_H, rx: 14 }));
  svg.appendChild(clip);
  const sea = demoSvg('g', { 'clip-path': 'url(#hd-clip)' });
  sea.appendChild(demoSvg('rect', { width: DEMO_W, height: DEMO_H, fill: '#e9f3f8' }));
  sea.appendChild(demoSvg('path', { d: demoLand(project, features), class: 'hd-land' }));
  svg.appendChild(sea);

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [dx, dy] = project.at(dest.lat, dest.lon);
  const arcs = [];
  demo.friends.forEach((f, i) => {
    const [x, y] = project.at(f.place.lat, f.place.lon);
    const mx = (x + dx) / 2; const my = (y + dy) / 2;
    const len = Math.hypot(dx - x, dy - y) || 1;
    const lift = Math.min(len * 0.28, 70);
    const cx = mx - ((dy - y) / len) * lift * (y > dy ? 1 : -1) * -1;
    const cy = my - lift;
    const path = demoSvg('path', { d: `M${x.toFixed(1)} ${y.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${dx.toFixed(1)} ${dy.toFixed(1)}`, class: 'hd-arc', stroke: f.tone });
    svg.appendChild(path);
    arcs.push({ path, tone: f.tone });
  });
  demo.friends.forEach((f, i) => {
    const [x, y] = project.at(f.place.lat, f.place.lon);
    const g = demoSvg('g', { transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})`, class: 'hd-friend' });
    g.appendChild(demoSvg('circle', { r: 13, fill: f.tone }));
    g.appendChild(demoSvg('text', { y: 4.5, class: 'hd-friend-letter' }, f.name));
    g.appendChild(demoSvg('text', { y: 28, class: 'hd-friend-city' }, f.place.name));
    svg.appendChild(g);
  });
  const pin = demoSvg('g', { transform: `translate(${dx.toFixed(1)} ${dy.toFixed(1)})`, class: 'hd-pin' });
  pin.appendChild(demoSvg('circle', { r: 20, class: 'hd-pulse' }));
  pin.appendChild(demoSvg('path', { d: 'M0 4 C -7 -6 -16 -12 -16 -22 A 16 16 0 0 1 16 -22 C 16 -12 7 -6 0 4 Z', fill: '#1c2630' }));
  pin.appendChild(demoSvg('circle', { cy: -22, r: 6, fill: '#f2c46d' }));
  svg.appendChild(pin);
  const planes = arcs.map(() => {
    const plane = demoSvg('g', { class: 'hd-plane' });
    plane.appendChild(demoSvg('path', { d: DEMO_PLANE }));
    svg.appendChild(plane);
    return plane;
  });

  const card = el('div');
  card.className = 'hd-winner';
  const kicker = el('small', demo.picked === 0 ? 'Cheapest for all of you' : `Option ${demo.picked + 1}`);
  const title = el('strong', dest.name);
  const price = el('span');
  price.className = 'hd-price';
  price.textContent = `${demoEuro(pick.group.avg_total_pp_eur)} each`;
  const sub = el('small', `${pick.group.friction === 'free' ? 'Visa free for everyone' : pick.group.friction === 'electronic' ? 'Electronic visa or visa free for everyone' : pick.group.friction_label}`);
  card.append(kicker, title, price, sub);

  const chips = el('ul');
  chips.className = 'hd-who';
  pick.travellers.forEach((t, i) => {
    const li = el('li');
    const dot = el('span', demo.friends[i].name);
    dot.className = 'hd-dot is-small';
    dot.style.background = demo.friends[i].tone;
    const text = el('span', `${demo.friends[i].place.name} · ${demoEuro(t.total_eur)}`);
    const visa = el('small', t.visa && t.visa.group === 'free' ? 'no visa' : t.visa ? t.visa.label.toLowerCase() : '');
    li.append(dot, text, visa);
    chips.appendChild(li);
  });

  const list = el('ol');
  list.className = 'hd-list';
  demo.results.forEach((r, i) => {
    const li = el('li');
    const b = el('button');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(i === demo.picked));
    b.append(el('span', r.destination.name), el('small', `${demoEuro(r.group.avg_total_pp_eur)} each`));
    b.addEventListener('click', () => { demo.picked = i; demoShow(false); });
    li.appendChild(b);
    list.appendChild(li);
  });

  const cta = el('div');
  cta.className = 'hd-cta';
  const plan = el('button', 'Plan this trip with them');
  plan.type = 'button';
  plan.className = 'ip-primary';
  plan.addEventListener('click', demoHandOff);
  const hint = el('small', 'Dates, hotels, an itinerary, and a link to invite everyone.');
  cta.append(plan, hint);
  const fine = el('p', `Estimated from typical fares for ${pick.prices && pick.prices.is_estimate ? 'a 4-night trip' : '4 nights'}; Plan my trip shows live prices and dates.`);
  fine.className = 'hd-fine';

  const side = el('div');
  side.className = 'hd-side';
  side.append(card, chips, cta);
  const top = el('div');
  top.className = 'hd-top';
  top.append(svg, side);
  stage.replaceChildren(top, list, fine);

  // The flights draw themselves, then a plane runs along each
  arcs.forEach((a, i) => {
    const length = a.path.getTotalLength();
    a.path.style.strokeDasharray = `${length}`;
    a.path.style.strokeDashoffset = reduce ? '0' : `${length}`;
    a.length = length;
  });
  if (reduce) {
    planes.forEach((p, i) => { const pt = arcs[i].path.getPointAtLength(arcs[i].length * 0.5); p.setAttribute('transform', `translate(${pt.x} ${pt.y}) scale(.7)`); p.style.opacity = '0'; });
    return;
  }
  const t0 = performance.now();
  const DRAW = 1500; const STAGGER = 260;
  const tick = (now) => {
    let live = false;
    arcs.forEach((a, i) => {
      const k = Math.max(0, Math.min(1, (now - t0 - i * STAGGER) / DRAW));
      const e = 1 - (1 - k) ** 3;
      a.path.style.strokeDashoffset = `${a.length * (1 - e)}`;
      const p0 = a.path.getPointAtLength(Math.max(0, a.length * e - 1));
      const p1 = a.path.getPointAtLength(a.length * e);
      const angle = (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI;
      planes[i].setAttribute('transform', `translate(${p1.x} ${p1.y}) rotate(${angle}) scale(.7)`);
      planes[i].style.opacity = k > 0 && k < 1 ? '1' : '0';
      if (k < 1) live = true;
    });
    if (live && stage.isConnected) demo.frame = requestAnimationFrame(tick);
    else pin.classList.add('is-landed');
  };
  demo.frame = requestAnimationFrame(tick);
  if (first) stage.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// "Plan this trip": the friends become the passengers of Plan my trip
function demoHandOff() {
  const travellers = demo.friends.map((f, i) => ({
    name: f.name === 'A' ? 'Passenger 1' : `Passenger ${i + 1}`,
    origin: f.place,
    nationalities: COUNTRIES.filter((c) => c.code === f.code),
  }));
  if (typeof plan !== 'undefined' && Array.isArray(plan.travellers)) {
    plan.travellers.splice(0, plan.travellers.length, ...travellers);
  }
  go('plan/plan-my-trip');
}

demoSetup();
