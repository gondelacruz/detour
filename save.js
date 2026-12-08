/* Save: one bookmark button for everything that is searched (a flight, a city, a trip, an itinerary idea). Pressing it opens a small pop-up
   that says what saving does, with two ways to keep it:
   - Save to My trips: the trip goes to Review my plans (on the calendar with dates, under Ideas without), to plan its itinerary and book;
   - Track prices: the flights go to the flight tracker (Plan a trip), where the review pop-up asks to confirm them.
   openSaveSheet(anchor, o) is the pop-up. o: { title, saved(): bool, save(), unsave() (optional), watch(): a tracker draft or null, after() }.
   saveButton(options) is the button for a trip in the shape itineraryButton takes: { stops, nights, from, travellers } or a function giving it. */

const SAVE_ICON = '<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4.2L6 20V5a1 1 0 0 1 1-1z"/>';
const SAVE_CHART_ICON = '<path d="M4 19h16"/><path d="M5 15l4-4 3 3 6-7"/><path d="M15 7h3v3"/>';
let saveSheetNode = null;
let saveSheetAnchor = null;

function closeSaveSheet() {
  if (saveSheetNode) saveSheetNode.remove();
  saveSheetNode = null;
  saveSheetAnchor = null;
}

document.addEventListener('pointerdown', (event) => {
  if (!saveSheetNode) return;
  const path = event.composedPath();
  if (!path.includes(saveSheetNode) && !path.includes(saveSheetAnchor)) closeSaveSheet();
}, true);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeSaveSheet(); });
window.addEventListener('hashchange', closeSaveSheet);
window.addEventListener('resize', closeSaveSheet);

function saveSvg(path) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
}

// The pop-up beside the button: below it, or above when there is no room under it
function placeSaveSheet(node, anchor) {
  if (!anchor.isConnected && node.style.top) return;      // the card under it was drawn again: the pop-up stays where it is
  const r = anchor.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const w = Math.min(330, vw - 24);
  node.style.width = `${w}px`;
  node.style.left = `${Math.max(12, Math.min(r.right - w, vw - w - 12))}px`;
  const h = node.offsetHeight;
  const below = r.bottom + 8;
  node.style.top = `${below + h > vh - 12 && r.top - h - 8 > 12 ? r.top - h - 8 : Math.max(12, Math.min(below, vh - h - 12))}px`;
}

function openSaveSheet(anchor, o) {
  if (saveSheetNode && saveSheetAnchor === anchor) { closeSaveSheet(); return; }
  closeSaveSheet();
  const node = el('div');
  node.className = 'save-sheet';
  node.setAttribute('role', 'dialog');
  node.setAttribute('aria-label', 'Save');
  saveSheetNode = node;
  saveSheetAnchor = anchor;
  document.body.appendChild(node);

  const draw = () => {
    const saved = !!o.saved();
    node.replaceChildren();
    const tag = el('p', 'Save');
    tag.className = 'save-tag';
    const title = el('h4', o.title || 'This trip');
    const lead = el('p', 'Two ways to keep it. You can do both.');
    lead.className = 'save-lead';

    const option = (icon, name, text, on, onClick) => {
      const b = el('button');
      b.type = 'button';
      b.className = `save-opt${on ? ' is-on' : ''}`;
      const words = el('div');
      words.append(el('strong', name), el('span', text));
      b.innerHTML = saveSvg(icon);
      b.appendChild(words);
      b.addEventListener('click', onClick);
      return b;
    };

    const trip = option(SAVE_ICON, saved ? 'Saved in My trips' : 'Save to My trips',
      saved ? 'It is in Review my plans. Open it to plan the itinerary, invite people or book.'
        : 'Keeps it in Review my plans: on your calendar when it has dates, under Ideas when it does not. From there you plan its itinerary, invite people and book.',
      saved, () => {
        if (saved) { closeSaveSheet(); go('review/trips'); return; }
        o.save();
        if (o.after) o.after();
        if (saveSheetNode === node) draw();
      });

    const draft = o.watch ? o.watch() : null;
    const track = option(SAVE_CHART_ICON, 'Track prices',
      draft ? 'Adds a card to the flight tracker. Detour checks the price every 6 hours and tells you when it is the moment to book.'
        : 'There are no flights to track for this one.',
      false, () => {
        if (!draft) return;
        closeSaveSheet();
        saveTrack(draft);
      });
    track.disabled = !draft;

    node.append(tag, title, lead, trip, track);
    if (saved && o.unsave) {
      const undo = el('button', 'Remove from My trips');
      undo.type = 'button';
      undo.className = 'save-undo';
      undo.addEventListener('click', () => {
        o.unsave();
        if (o.after) o.after();
        if (saveSheetNode === node) draw();
      });
      node.appendChild(undo);
    }
    placeSaveSheet(node, anchor);
  };
  draw();
}

// Track prices: the flight tracker opens with the review pop-up filled in, so the person checks who, where and when, then says OK
function saveTrack(draft) {
  if (typeof closeItinerary === 'function') closeItinerary();
  if (typeof closeTripDrawer === 'function') closeTripDrawer();
  go('plan/tracker');
  setTimeout(() => {
    if (typeof trkBuild !== 'function') return;
    trkBuild();
    trkFillBar(draft);
    trkOpenReview(draft);
  }, 80);
}

/* ---------- a trip's flights as a tracker draft ---------- */

function saveIso(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function saveAddDays(iso, n) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return saveIso(d);
}

// Who flies: the trip's travellers with their cities; with none, you from your profile (or where the dashboard says you are)
function savePassengers(travellers) {
  const named = (travellers || []).map((t) => ({
    name: (t && t.name) || '',
    from: t && t.origin ? (typeof t.origin === 'string' ? t.origin : t.origin.name || '') : '',
  })).filter((p) => p.name || p.from);
  if (named.length) return named.slice(0, 9);
  const you = typeof commonTravellers === 'function' ? commonTravellers().find((t) => t.you) : null;
  const home = (you && you.origin && you.origin.name) || (typeof dashState !== 'undefined' && dashState.origin ? dashState.origin.name : '');
  return [{ name: (you && you.name) || '', from: home }];
}

/* { stops, nights, from (YYYY-MM-DD or null), to, travellers } -> a draft for the tracker: flights to the first stop and back, on the trip's
   dates, or any time in the next two months for that many nights when it has none. */
function tripWatchDraft({ stops, nights, from = null, to = null, travellers = [] }) {
  const first = (stops || []).find((s) => s && s.name);
  if (!first) return null;
  const n = Math.max(1, Number(nights) || 4);
  let dates;
  if (from) {
    dates = { mode: 'set', depart: from, return: to || saveAddDays(from, n) };
  } else {
    const start = saveAddDays(saveIso(new Date()), 14);
    dates = { mode: 'dynamic', from: start, to: saveAddDays(start, 61), min_nights: n, out_days: [true, true, true, true, true, true, true], back_days: [true, true, true, true, true, true, true], one_way: false };
  }
  return { passengers: savePassengers(travellers), destination: first.name, dates, target_eur: null, filters: { direct: false, max_hours: null } };
}

// A trip in the shape Review my plans keeps, as a draft
function savedTripWatch(trip) {
  if (!trip) return null;
  return tripWatchDraft({ stops: trip.stops, nights: trip.nights, from: trip.dates && trip.dates.from, to: trip.dates && trip.dates.to, travellers: trip.travellers });
}

function saveTripTitle(stops, nights) {
  const names = (stops || []).filter((s) => s && s.name).map((s) => (typeof placeLabel === 'function' ? placeLabel(s.name) : s.name));
  return `${names.join(' → ')}${nights ? ` · ${nights} ${nights === 1 ? 'night' : 'nights'}` : ''}`;
}

/* ---------- the button ---------- */

function saveIdeaOptions(opts) {
  return { stops: opts.stops, nights: Math.max(1, Number(opts.nights) || 4), travellers: opts.travellers || [], dates: opts.from ? { from: opts.from, to: opts.to || '' } : null };
}

function ideaIsSaved(opts) {
  const idea = saveIdeaOptions(opts);
  return typeof findSameTrip === 'function' && !!findSameTrip(idea);
}

function paintSaveButton(button, saved, label) {
  button.classList.toggle('is-on', saved);
  button.setAttribute('aria-pressed', String(saved));
  button.innerHTML = saveSvg(SAVE_ICON);
  if (label) button.appendChild(el('span', saved ? 'Saved' : label));
}

// The bookmark for a trip found on a screen: options as itineraryButton takes them. label null gives just the icon.
function saveButton(options, label = 'Save') {
  const button = el('button');
  button.type = 'button';
  button.className = `save-btn${label ? '' : ' is-icon'}`;
  button.setAttribute('aria-label', 'Save');
  button.title = 'Save to My trips or track its prices';
  const read = () => (typeof options === 'function' ? options() : options);
  const repaint = () => { const opts = read(); paintSaveButton(button, !!opts && ideaIsSaved(opts), label); };
  repaint();
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const opts = read();
    if (!opts || !opts.stops || !opts.stops.length) return;
    openSaveSheet(button, {
      title: saveTripTitle(opts.stops, opts.nights),
      saved: () => ideaIsSaved(opts),
      save: () => saveIdeaTrip(saveIdeaOptions(opts)),
      watch: () => tripWatchDraft(opts),
      after: repaint,
    });
  });
  return button;
}

// A row holding the itinerary button and the save button side by side, for the cards that had only the first
function tripButtons(options, itineraryLabel) {
  const row = el('div');
  row.className = 'save-row';
  row.append(itineraryButton(options, itineraryLabel), saveButton(options));
  return row;
}
