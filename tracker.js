/* Flight tracker (Plan a trip): a search kept. The bar at the top asks who flies (each from their own city), where to and when (set or
   dynamic dates); Review opens a pop-up that says in words what will be watched, where the buy price is chosen. The bar at the bottom can
   change it ("make it Rome", "under 600"). OK adds a card to the board: a price line like a stock's, checked every few hours by the server
   (server/flightwatch.py), and its call: book now, wait, or keep watching, with the reasons. */

const trk = {
  built: false, travs: null, range: { from: null, to: null }, dyn: null, picker: null,
  watches: [], loaded: false, every: 6, ai: false, limit: 8,
  modal: null, draft: null, check: null, busy: false, spans: {},
};
const TRK_SEEN = 'detour.trackSeen';
const TRK_SPANS = [['1D', 1], ['1W', 7], ['1M', 30], ['History', -1]];
const TRK_ANY_HOURS = 25;      // the slider's last stop: any length

/* ---------- the bar ---------- */

function trkDatesText() {
  const r = trk.range;
  if (trk.dyn && trk.dyn.on) return r.from && r.to ? dynWindowText(r, formatDate) : 'Any day';
  if (!r.from) return 'Pick dates';
  if (!r.to) return `${shortDate(r.from)} · one way`;
  return datesLabel(r);
}

function trkBuild() {
  if (trk.built) return;
  trk.built = true;
  trk.travs = setupTravellers($('track-pax'));
  trk.travs.seedYou();
  setupPlaceCombo($('track-to-wrap'), $('track-to'), $('track-to-list'), CITIES);

  const btn = $('track-dates-btn');
  const pop = $('track-dates-pop');
  const label = () => { $('track-dates-summary').textContent = trkDatesText(); };
  const open = makePopover($('track-dates-wrap'), btn, pop, label);
  trk.dyn = { on: false, minNights: null, minNightsSet: false, out: dynNewLeg(), back: dynNewLeg() };
  trk.picker = dynPicker({ pop, calBox: $('track-cal'), range: trk.range, state: trk.dyn, wrap: $('track-dates-wrap'), onChange: label, close: () => open(false) });
  const cal = makeRangeCalendar($('track-cal'), trk.range, () => {
    label();
    if (!trk.dyn.on && trk.range.from && trk.range.to) open(false);
  });
  trk.cal = cal;
  btn.addEventListener('click', () => {
    if (pop.hidden) return;
    cal.show(trk.range.from ? parseIso(trk.range.from) : new Date());
    setTimeout(trk.picker.fit, 0);
  });
  // the filters: direct flights only, and the longest a flight may take
  const fBtn = $('track-filter-btn');
  const fPop = $('track-filter-pop');
  const fOpen = makePopover($('track-filter-wrap'), fBtn, fPop, trkFilterLabel);
  $('track-hours').addEventListener('input', trkFilterLabel);
  $('track-direct').addEventListener('change', trkFilterLabel);
  $('track-filter-done').addEventListener('click', () => fOpen(false));
  trkFilterLabel();
  $('track-form').addEventListener('submit', (event) => {
    event.preventDefault();
    trkOpenReview(trkSpecFromBar());
  });
}

function trkFilters() {
  const hours = Number($('track-hours').value);
  return { direct: $('track-direct').checked, max_hours: hours >= TRK_ANY_HOURS ? null : hours };
}

function trkFilterLabel() {
  const f = trkFilters();
  $('track-hours-text').textContent = f.max_hours ? `Up to ${f.max_hours} h` : 'Any length';
  const n = (f.direct ? 1 : 0) + (f.max_hours ? 1 : 0);
  const count = $('track-filter-count');
  count.hidden = !n;
  count.textContent = String(n);
  $('track-filter-btn').classList.toggle('is-on', n > 0);
}

function trkFiltersText(f) {
  if (!f || (!f.direct && !f.max_hours)) return 'None';
  return [f.direct ? 'Direct flights only' : '', f.max_hours ? `Up to ${f.max_hours} h a flight` : ''].filter(Boolean).join(' · ');
}

// The search on the bar, as the server keeps it
function trkSpecFromBar() {
  const names = trk.travs.names();
  const origins = trk.travs.origins();
  const passengers = names.map((name, i) => ({ name: name || '', from: origins[i] ? origins[i].name : '' }));
  let dates;
  if (trk.dyn.on) {
    const w = trk.picker.effectiveWindow();
    dates = { mode: 'dynamic', from: w.from, to: w.to, min_nights: trk.picker.minNights(), out_days: trk.dyn.out.days.slice(), back_days: trk.dyn.back.days.slice(), one_way: false };
  } else {
    dates = { mode: 'set', depart: trk.range.from, return: trk.range.to || null };
  }
  return { passengers, destination: $('track-to').value.trim(), dates, target_eur: null, filters: trkFilters() };
}

// Puts a draft back on the bar, so the bar and the pop-up always say the same
function trkFillBar(draft) {
  const people = (draft.passengers || []).slice(0, 9);
  if (people.length) {
    trk.travs.set({
      names: people.map((p) => p.name || ''),
      countries: people.map(() => null),
      origins: people.map((p) => (p.from ? findPlaceIn(p.from) || null : null)),
    });
  }
  if (typeof draft.destination === 'string') $('track-to').value = draft.destination;
  if (draft.filters) {
    $('track-direct').checked = !!draft.filters.direct;
    $('track-hours').value = String(draft.filters.max_hours || TRK_ANY_HOURS);
    trkFilterLabel();
  }
  const d = draft.dates || {};
  if (d.mode === 'dynamic') {
    trk.range.from = d.from || null;
    trk.range.to = d.to || null;
    trk.dyn.minNights = d.min_nights || null;
    trk.dyn.minNightsSet = !!d.min_nights;
    if (Array.isArray(d.out_days) && d.out_days.length === 7) trk.dyn.out.days = d.out_days.map(Boolean);
    if (Array.isArray(d.back_days) && d.back_days.length === 7) trk.dyn.back.days = d.back_days.map(Boolean);
    if (!trk.dyn.on) trk.picker.setDynamic(true);
  } else if (d.mode === 'set') {
    trk.range.from = d.depart || null;
    trk.range.to = d.return || null;
    if (trk.dyn.on) trk.picker.setDynamic(false);
  }
  $('track-dates-summary').textContent = trkDatesText();
}

/* ---------- the review pop-up ---------- */

function trkCloseReview() {
  if (!trk.modal) return;
  trk.modal.remove();
  trk.modal = null;
  trk.draft = null;
  document.body.classList.remove('has-track-review');
}

async function trkOpenReview(draft) {
  trk.draft = draft;
  if (!trk.modal) {
    trk.modal = el('div');
    trk.modal.className = 'track-review-scrim';
    trk.modal.addEventListener('click', (event) => { if (event.target === trk.modal) trkCloseReview(); });
    document.body.appendChild(trk.modal);
    document.body.classList.add('has-track-review');
  }
  trkDrawReview(null);
  const result = await authCall('POST', 'watches/check', { spec: draft });
  if (trk.draft !== draft) return;              // changed again while it was asked
  trkDrawReview(result.ok ? result.data : { ok: false, problem: authProblem(result, 'That could not be checked.') });
}

function trkWhoRows(draft) {
  const list = el('ul');
  list.className = 'track-review-who';
  (draft.passengers || []).forEach((p, i) => {
    const row = el('li');
    row.append(el('strong', p.name || `Passenger ${i + 1}`), el('span', p.from ? `from ${p.from}` : 'where from?'));
    if (!p.from) row.classList.add('is-missing');
    list.appendChild(row);
  });
  return list;
}

function trkDraftDates(d) {
  if (!d) return 'Pick dates';
  if (d.mode === 'dynamic') {
    const days = (list) => (list && list.some((x) => !x) ? list.map((on, i) => (on ? DYN_DAY_NAMES[i].slice(0, 3) : null)).filter(Boolean).join(', ') : 'any day');
    return `${d.from ? shortDate(d.from) : '?'} – ${d.to ? shortDate(d.to) : '?'}, at least ${d.min_nights || 1} night${d.min_nights === 1 ? '' : 's'} · leave ${days(d.out_days)}${d.one_way ? '' : `, back ${days(d.back_days)}`}`;
  }
  if (!d.depart) return 'Pick dates';
  return d.return ? `${shortDate(d.depart)} – ${shortDate(d.return)}` : `${shortDate(d.depart)} · one way`;
}

function trkDrawReview(check) {
  const draft = trk.draft;
  trk.check = check;
  const box = el('div');
  box.className = 'track-review';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Review the flights to track');

  const close = el('button', '×');
  close.type = 'button';
  close.className = 'track-review-x';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', trkCloseReview);

  const tag = dashTag('Review');
  const head = el('h3', 'Track these flights?');
  const said = el('p', check ? (check.summary || '') : 'Checking…');
  said.className = 'track-review-said';

  const grid = el('dl');
  grid.className = 'track-review-grid';
  const row = (label, value) => { grid.append(el('dt', label), (() => { const dd = el('dd'); dd.append(value); return dd; })()); };
  row('Who', trkWhoRows(draft));
  row('To', el('span', draft.destination || 'where to?'));
  row('Dates', el('span', trkDraftDates(draft.dates)));
  row('Filters', el('span', trkFiltersText(draft.filters)));

  // the buy price: let the AI find the moment, or a price of their own (for everyone)
  const buy = el('div');
  buy.className = 'track-review-buy';
  buy.setAttribute('role', 'radiogroup');
  buy.setAttribute('aria-label', 'When to tell me');
  const own = draft.target_eur !== null && draft.target_eur !== undefined;
  const choice = (on, title, text) => {
    const b = el('button');
    b.type = 'button';
    b.className = 'track-buy-opt';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(on));
    b.append(el('strong', title), el('span', text));
    return b;
  };
  const aiOpt = choice(!own, 'Let the AI find the cheapest moment', 'It reads the price line and the news and tells you when to book.');
  const ownOpt = choice(own, 'Tell me when it drops under', 'For everyone, in total.');
  const input = el('input');
  input.type = 'number';
  input.min = '1';
  input.step = '10';
  input.placeholder = currency.symbol.trim();
  input.className = 'track-buy-input';
  input.setAttribute('aria-label', 'Your price for everyone');
  if (own) input.value = String(Math.round(draft.target_eur * currency.rate));
  input.hidden = !own;
  ownOpt.appendChild(input);
  aiOpt.addEventListener('click', () => { draft.target_eur = null; trkDrawReview(trk.check); });
  ownOpt.addEventListener('click', (event) => {
    if (event.target === input) return;
    if (draft.target_eur === null || draft.target_eur === undefined) { draft.target_eur = 0; trkDrawReview(trk.check); trk.modal.querySelector('.track-buy-input').focus(); }
  });
  input.addEventListener('input', () => {
    const n = Number(input.value);
    draft.target_eur = n > 0 ? n / currency.rate : 0;
  });
  buy.append(aiOpt, ownOpt);

  const note = el('p', `We check the price every ${trk.every} hours and tell you here${authUser() ? ' and by email' : ''} when it is time to book.`);
  note.className = 'dash-sub';
  const hint = el('p', 'Something to change? Type it in the bar at the bottom: "add Hannah from London", "make it any weekend in March".');
  hint.className = 'track-review-hint';
  const problem = el('p', check && !check.ok ? check.problem : '');
  problem.className = 'acc-error';

  const foot = el('div');
  foot.className = 'track-review-foot';
  const cancel = el('button', 'Cancel');
  cancel.type = 'button';
  cancel.className = 'pill';
  cancel.addEventListener('click', trkCloseReview);
  const ok = el('button', authUser() ? 'OK, track it' : 'Log in to track');
  ok.type = 'button';
  ok.className = 'pill solid';
  ok.disabled = !check || !check.ok;
  ok.addEventListener('click', async () => {
    if (!authUser()) { openAccountPop(); return; }
    if (draft.target_eur === 0) { problem.textContent = 'Add your price, or let the AI decide.'; return; }
    ok.disabled = true;
    ok.textContent = 'Adding…';
    const result = await authCall('POST', 'watches', { spec: draft });
    if (!result.ok) {
      ok.disabled = false;
      ok.textContent = 'OK, track it';
      problem.textContent = authProblem(result, 'That could not be tracked.');
      return;
    }
    trkCloseReview();
    await trkLoad();
    const card = document.querySelector(`[data-watch-id="${result.data.id}"]`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('is-new');
      setTimeout(() => card.classList.remove('is-new'), 1600);
    }
    if (trk.ai) setTimeout(trkLoad, 45000);   // the AI's first call arrives once it has read the news
  });
  foot.append(cancel, ok);

  box.append(close, tag, head, said, grid, buy, note, hint, problem, foot);
  trk.modal.replaceChildren(box);
}

// The bar at the bottom on this screen: changes the watch in the pop-up, or starts one from words
async function trackAsk(text) {
  trkBuild();
  const draft = trk.draft || trkSpecFromBar();
  const result = await authCall('POST', 'watches/draft', { draft, text });
  if (!result.ok) {
    if (result.status === 503) return 'The AI is not available right now. Change it on the search bar instead.';
    return authProblem(result, 'That did not work. Try different words.');
  }
  const next = result.data.draft;
  trkFillBar(next);
  trkOpenReview(next);
  return result.data.say;
}

/* ---------- the board ---------- */

function trkSeen() {
  return readStore(TRK_SEEN, {});
}

function trkMarkSeen() {
  const seen = trkSeen();
  trk.watches.forEach((w) => { if (w.notified_at) seen[w.id] = w.notified_at; });
  writeStore(TRK_SEEN, seen);
}

// A dot on the menu when a watch says book now and it has not been seen
function trkDot() {
  const seen = trkSeen();
  const fresh = trk.watches.some((w) => w.advice && w.advice.verdict === 'buy' && w.notified_at && seen[w.id] !== w.notified_at);
  const dot = $('track-dot');
  if (dot) dot.hidden = !fresh;
}

async function trkLoad() {
  if (!authUser()) { trk.watches = []; trk.loaded = true; trkDrawBoard(); return; }
  const result = await authCall('GET', 'watches');
  if (result.ok) {
    trk.watches = result.data.watches;
    trk.every = result.data.every_hours;
    trk.ai = result.data.ai;
    trk.limit = result.data.limit;
  } else if (result.status === 401) {
    authForget();
  }
  trk.loaded = true;
  trkDot();
  trkDrawBoard();
}

function trkAgo(iso) {
  if (!iso) return '';
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
}

function trkStamp(iso) {
  const d = new Date(iso);
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

// The price line, drawn like a stock's: the area under it, the person's own price as a dashed line, and a reading under the pointer.
// days -1 is History: what the price did before the watch began (dashed), then the watch's own checks.
function trkChart(points, target, days, history) {
  const wrap = el('div');
  wrap.className = 'track-chart';
  const past = days === -1 && history && history.points.length
    ? history.points.map((p) => ({ at: `${p.day}T12:00:00Z`, total_eur: p.total_eur, past: true })).filter((p) => !points.length || p.at < points[0].at)
    : [];
  const cut = days > 0 ? Date.now() - days * 86400000 : -Infinity;
  let live = points.filter((p) => new Date(p.at).getTime() >= cut);
  if (live.length < 2) live = points.slice(-2);
  const shown = past.concat(live);
  if (shown.length < 2) {
    wrap.classList.add('is-empty');
    wrap.append(el('span', points.length ? 'The line starts at the next check.' : 'No fare found yet.'));
    if (days === -1) wrap.append(el('small', 'No price history for these flights yet.'));
    return wrap;
  }
  const w = 320;
  const h = 120;
  const prices = shown.map((p) => p.total_eur);
  const lo0 = Math.min(...prices, target || Infinity);
  const hi0 = Math.max(...prices, target || -Infinity);
  const pad = Math.max(1, (hi0 - lo0) * 0.12);
  const lo = lo0 - pad;
  const hi = hi0 + pad;
  const t0 = new Date(shown[0].at).getTime();
  const t1 = new Date(shown[shown.length - 1].at).getTime();
  const x = (p) => ((new Date(p.at).getTime() - t0) / Math.max(1, t1 - t0)) * w;
  const y = (v) => h - ((v - lo) / (hi - lo)) * h;
  const path = (list) => list.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p.total_eur).toFixed(1)}`).join(' ');
  const up = prices[prices.length - 1] > prices[0];
  const id = `tg${Math.random().toString(36).slice(2, 8)}`;
  const goal = target ? `<line class="track-goal" x1="0" x2="${w}" y1="${y(target).toFixed(1)}" y2="${y(target).toFixed(1)}"/>` : '';
  const pastLine = past.length ? `<path class="track-past" d="${path(live.length ? past.concat(live[0]) : past)}"/>` : '';
  const liveLine = live.length > 1 ? `<path class="track-line" d="${path(live)}"/>` : '';
  const start = past.length && live.length ? `<line class="track-start" x1="${x(live[0]).toFixed(1)}" x2="${x(live[0]).toFixed(1)}" y1="0" y2="${h}"/>` : '';
  wrap.classList.toggle('is-up', up);
  wrap.innerHTML =
    `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">` +
    `<defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="track-fill-top"/><stop offset="1" class="track-fill-bottom"/></linearGradient></defs>` +
    `<path d="${path(shown)} L${w} ${h} L0 ${h} Z" fill="url(#${id})"/>${goal}${start}${pastLine}${liveLine}` +
    `<line class="track-cross" x1="0" x2="0" y1="0" y2="${h}" hidden/><circle class="track-dot" r="4" cx="${x(shown[shown.length - 1]).toFixed(1)}" cy="${y(prices[prices.length - 1]).toFixed(1)}"/></svg>`;
  const tip = el('div');
  tip.className = 'track-tip';
  tip.hidden = true;
  const stamp = (p) => (p.past ? new Date(p.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : trkStamp(p.at));
  const scale = el('div');
  scale.className = 'track-scale';
  scale.append(el('span', stamp(shown[0])), el('span', `Low ${money(Math.min(...prices))} · High ${money(Math.max(...prices))}`), el('span', stamp(shown[shown.length - 1])));
  wrap.append(tip, scale);
  if (days === -1) {
    const key = el('p');
    key.className = 'track-key';
    if (past.length) {
      key.append(el('i'), document.createTextNode(history.source === 'google'
        ? 'Before you started watching: Google Flights’ price history for these flights.'
        : 'Before you started watching: the cheapest fares Detour found on these routes each week.'));
    } else {
      key.textContent = 'No price history for these flights yet. It fills in as Detour records fares on these routes.';
    }
    wrap.appendChild(key);
  }
  const svg = wrap.querySelector('svg');
  const cross = wrap.querySelector('.track-cross');
  const dot = wrap.querySelector('.track-dot');
  const read = (event) => {
    const box = svg.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * w;
    let best = shown[0];
    shown.forEach((p) => { if (Math.abs(x(p) - at) < Math.abs(x(best) - at)) best = p; });
    const px = x(best);
    cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.hidden = false;
    dot.setAttribute('cx', px); dot.setAttribute('cy', y(best.total_eur));
    tip.hidden = false;
    tip.textContent = `${money(best.total_eur)} · ${stamp(best)}${best.past ? ' · before' : ''}`;
    tip.style.left = `${Math.min(Math.max((px / w) * 100, 14), 86)}%`;
  };
  svg.addEventListener('pointermove', read);
  svg.addEventListener('pointerleave', () => {
    cross.hidden = true;
    tip.hidden = true;
    const last = shown[shown.length - 1];
    dot.setAttribute('cx', x(last)); dot.setAttribute('cy', y(last.total_eur));
  });
  return wrap;
}

const TRK_VERDICT = { buy: 'Book now', wait: 'Wait', watch: 'Watching' };

function trkAdvice(w) {
  const a = w.advice;
  const box = el('div');
  box.className = `track-advice is-${a ? a.verdict : 'watch'}`;
  if (!a) {
    box.append(el('strong', 'Watching'), el('p', `The first check found no fare for these dates. We try again every ${trk.every} hours.`));
    return box;
  }
  const top = el('div');
  top.className = 'track-advice-top';
  const badge = el('span', TRK_VERDICT[a.verdict] || 'Watching');
  badge.className = 'track-badge';
  top.append(badge, el('strong', a.headline));
  const why = el('p', a.why);
  box.append(top, why);
  if (a.factors && a.factors.length) {
    const list = el('ul');
    list.className = 'track-factors';
    a.factors.forEach((f) => {
      const li = el('li', f.text);
      if (f.url) {
        const link = el('a', f.site || 'source');
        link.href = f.url;
        link.target = '_blank';
        link.rel = 'noopener';
        li.append(' ', link);
      }
      list.appendChild(li);
    });
    box.appendChild(list);
  }
  const by = el('small', a.by === 'ai' ? `AI call, with the news · ${trkAgo(a.at)}` : `From the price line · ${trkAgo(a.at)}`);
  by.className = 'track-by';
  box.appendChild(by);
  return box;
}

function trkCard(w) {
  const card = dashCard('track-card');
  card.dataset.watchId = String(w.id);
  const seen = trkSeen();
  if (w.advice && w.advice.verdict === 'buy') card.classList.add('is-buy');
  if (w.advice && w.advice.verdict === 'buy' && w.notified_at && seen[w.id] !== w.notified_at) card.classList.add('is-fresh');

  const x = el('button', '×');
  x.type = 'button';
  x.className = 'track-x';
  x.setAttribute('aria-label', 'Stop watching');
  x.title = 'Stop watching';
  x.addEventListener('click', async () => {
    x.disabled = true;
    await authCall('DELETE', `watches/${w.id}`);
    trkLoad();
  });

  const froms = [...new Set(w.spec.passengers.map((p) => p.from))];
  const people = w.spec.passengers.map((p) => p.name).filter(Boolean);
  card.append(x, dashTag(`${froms.join(' + ')} → ${w.spec.destination}`), el('h3', w.spec.destination));
  card.appendChild(dashSub(`${people.length === w.people ? people.join(', ') : `${w.people} passenger${w.people === 1 ? '' : 's'}`} · ${trkDraftDates(w.spec.dates)}`));

  const now = w.now;
  const change = w.change_day_eur;

  // three figures: the price now, the best seen since watching, and the price to book at (tap to change)
  const stats = el('div');
  stats.className = 'track-stats';
  const stat = (label, cls) => {
    const box = el('div');
    box.className = `track-stat ${cls}`;
    box.appendChild(el('span', label));
    stats.appendChild(box);
    return box;
  };
  const nowBox = stat('Now', 'is-now');
  if (now) {
    nowBox.appendChild(el('strong', money(now.total_eur)));
    const chip = el('small', change === null || change === undefined ? 'new' : change === 0 ? 'flat today' : `${change < 0 ? '▼' : '▲'} ${money(Math.abs(change))} today`);
    chip.className = `track-chip${change < 0 ? ' is-down' : change > 0 ? ' is-up' : ''}`;
    nowBox.appendChild(chip);
  } else nowBox.appendChild(el('strong', '—'));
  const seenPrices = (w.points || []).map((p) => p.total_eur).filter((v) => Number.isFinite(v));
  const best = seenPrices.length ? Math.min(...seenPrices) : null;
  const bestBox = stat('Best seen', 'is-best');
  bestBox.appendChild(el('strong', best === null ? '—' : money(best)));
  const bestAt = best === null ? null : (w.points || []).find((p) => p.total_eur === best);
  bestBox.appendChild(el('small', bestAt ? trkAgo(bestAt.at) || 'since watching' : 'since watching'));
  const goalBox = stat('Book at', 'is-goal');
  const goal = el('button', w.target_eur !== null && w.target_eur !== undefined ? money(w.target_eur) : 'Set');
  goal.type = 'button';
  goal.className = 'track-goal-btn';
  goal.setAttribute('aria-label', 'Change the price to book at');
  goal.addEventListener('click', () => {
    const input = el('input');
    input.type = 'number';
    input.min = '1';
    input.step = '10';
    input.className = 'track-goal-input';
    input.placeholder = 'AI';
    if (w.target_eur !== null && w.target_eur !== undefined) input.value = String(Math.round(w.target_eur * currency.rate));
    let done = false;
    const save = async () => {
      if (done) return;
      done = true;
      const value = input.value.trim() === '' ? null : Math.max(1, Number(input.value) || 0) / currency.rate;
      await authCall('PATCH', `watches/${w.id}`, { target_eur: value });
      trkLoad();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    input.addEventListener('blur', save);
    goal.replaceWith(input);
    input.focus();
  });
  goalBox.append(goal, el('small', w.target_eur !== null && w.target_eur !== undefined
    ? (now && now.total_eur <= w.target_eur ? 'reached' : now ? `${money(now.total_eur - w.target_eur)} to go` : 'everyone')
    : 'empty: the AI decides'));
  if (w.target_eur !== null && w.target_eur !== undefined && now && now.total_eur <= w.target_eur) goalBox.classList.add('is-hit');
  card.appendChild(stats);

  // the price line, like a stock app
  const hasHistory = !!(w.history && w.history.points.length);
  const span = trk.spans[w.id] !== undefined ? trk.spans[w.id] : hasHistory ? -1 : 30;
  const chart = trkChart(w.points, w.target_eur, span, w.history);
  card.appendChild(chart);

  // the rest opens below: the time span, the advice, the cheapest dates, the fares and where the prices come from
  trk.open = trk.open || {};
  const more = el('div');
  more.className = 'track-more';
  more.hidden = !trk.open[w.id];
  const toggle = el('button');
  toggle.type = 'button';
  toggle.className = 'track-expand';
  const paintToggle = () => {
    toggle.setAttribute('aria-expanded', String(!more.hidden));
    toggle.innerHTML = `<span>${more.hidden ? 'More details' : 'Less'}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
  };
  paintToggle();
  toggle.addEventListener('click', () => { more.hidden = !more.hidden; trk.open[w.id] = !more.hidden; paintToggle(); });

  const tabs = el('div');
  tabs.className = 'track-spans';
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Time span');
  TRK_SPANS.forEach(([label, days]) => {
    const b = el('button', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(days === span));
    b.addEventListener('click', () => { trk.spans[w.id] = days; trk.open[w.id] = true; card.replaceWith(trkCard(w)); });
    tabs.appendChild(b);
  });
  more.appendChild(tabs);
  more.appendChild(trkAdvice(w));
  if (now) {
    const legs = el('div');
    legs.className = 'track-legs';
    legs.appendChild(el('strong', `Cheapest dates: ${shortDate(now.depart)}${now.return ? ` – ${shortDate(now.return)}` : ' · one way'}`));
    if (w.people > 1) legs.appendChild(el('p', `${money(now.per_person_eur)} each`));
    now.legs.forEach((l) => {
      legs.appendChild(el('p', `${l.count > 1 ? `${l.count} × ` : ''}${l.from}: ${money(l.out_eur)} out${l.back_eur !== null && l.back_eur !== undefined ? ` · ${money(l.back_eur)} back` : ''}`));
    });
    more.appendChild(legs);
  }
  const link = now && now.legs[0] && now.legs[0].link;
  if (link) {
    const book = el('a', 'See the fares');
    book.href = link;
    book.target = '_blank';
    book.rel = 'noopener';
    book.className = 'pill solid track-book';
    more.appendChild(book);
  }
  const source = el('p', `${now && now.source === 'stored-fares' ? 'Prices stored by Detour' : 'Cheapest real fares'}, one way per leg, before bag fees. Checked ${trkAgo(w.checked_at) || 'soon'}; every ${trk.every} hours.`);
  source.className = 'track-source';
  more.appendChild(source);
  card.append(toggle, more);
  return card;
}

function trkDrawBoard() {
  const grid = $('track-grid');
  if (!grid) return;
  grid.replaceChildren();
  $('track-board-note').textContent = authUser() && trk.loaded ? `${trk.watches.length} of ${trk.limit} · checked every ${trk.every} hours` : '';
  if (!authUser()) {
    const card = dashCard('track-empty');
    const login = dashButton('Log in or register', () => openAccountPop());
    card.append(dashTag('Flight tracker'), el('h3', 'Log in to watch flights'), dashSub('We check every trip you watch a few times a day, draw its price line and tell you when to book.'), login);
    grid.appendChild(card);
    return;
  }
  if (!trk.loaded) { grid.appendChild(dashSub('Loading your watches…')); return; }
  if (!trk.watches.length) {
    const card = dashCard('track-empty');
    card.append(dashTag('Nothing watched yet'), el('h3', 'Start with the bar above'), dashSub('Pick who flies, where to and when, then press Review.'));
    grid.appendChild(card);
    return;
  }
  trk.watches.forEach((w) => grid.appendChild(trkCard(w)));
  trkMarkSeen();
  setTimeout(trkDot, 0);
}

function renderTrackerTool() {
  trkBuild();
  trkDrawBoard();
  trkLoad();
}

window.addEventListener('currencychange', () => { if (trk.built) trkDrawBoard(); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && trk.modal) trkCloseReview(); });
window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#plan/tracker')) trkCloseReview(); });
// A book-now call shows as a dot on the menu, even before the tracker is opened
setTimeout(() => { if (authUser() && !trk.loaded) trkLoad(); }, 4000);
