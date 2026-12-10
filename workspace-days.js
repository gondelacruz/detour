/* Detour: the itinerary page, right-hand side: the days (workspace.js has the page and the left card, workspace-trip.js the
   hotels, flights, tips and food that come under the days). */

/* Draws the right-hand side again. The page stays where it was: pressing something in the middle of the overview (a search, an add,
   a remove) rebuilds the column, and without this the browser would throw the person back to the top, because for a moment the
   column is empty. The small fade only plays when another day or another trip is shown. */
function ipRenderMain() {
  const main = ipUi.main;
  const y = window.scrollY || 0;
  const view = `${ipItem.id}|${ipState.day}`;
  const fresh = ipState.shown !== view;
  ipState.shown = view;
  main.style.minHeight = `${main.offsetHeight}px`;       // the column cannot shrink while it is rebuilt
  main.replaceChildren();
  if (fresh) {
    main.classList.remove('ip-enter');
    void main.offsetWidth;                                // so the page's small fade plays again
    main.classList.add('ip-enter');
  }
  ipRenderMainNow(main);
  if (typeof ipPeekSync === 'function') ipPeekSync();
  main.style.minHeight = '';
  if (!fresh && Math.abs((window.scrollY || 0) - y) > 1) window.scrollTo({ top: y });
}

function ipRenderMainNow(main) {
  const doc = itinGet(ipItem.id);
  if (ipState.busy === ipItem.id) { main.appendChild(ipLoading(doc)); return; }
  if (!doc) {
    // no itinerary yet: the way to make one, then (on a phone) the trip at a glance, and a delete button at the very bottom
    main.append(ipStageBar(), ipEmpty());
    if (typeof itOn === 'function' && itOn()) { const panel = ipNode('div', 'it-panel it-p-info it-p-nodoc'); main.appendChild(panel); itInfo(panel, null); }
    else if (typeof tripDeleteButton === 'function') {
      const row = ipNode('div', 'it-delete-row');
      row.appendChild(tripDeleteButton(ipItem, () => go(String(ipState.backTo || '#review/itineraries').replace(/^#/, ''))));
      main.appendChild(row);
    }
    return;
  }
  if (ipState.day !== 'overview' && !doc.days[ipState.day]) ipState.day = 'overview';
  if (ipState.day === 'overview') ipOverview(main, doc);
  else ipDayView(main, doc, ipState.day);
}

// Another day, or the overview. Brings the photo to that day's place, and the map to that day's places.
function ipGo(key) {
  Object.assign(ipState, { day: key, adding: null, addMeal: null, undo: null, edit: false, hotelEdit: null, editing: null });
  const doc = itinGet(ipItem.id);
  if (typeof key === 'number' && doc && doc.days[key]) {
    const at = ipItem.trip.stops.findIndex((s) => s.name === doc.days[key].stop);
    if (at >= 0) ipState.stop = at;
  }
  ipRenderMain();
  ipPaintMedia();
  if (ipState.map) { ipDrawPins(true); ipStartPlacing(); }
  window.scrollTo({ top: 0 });
}

function ipFlash(itemId) {
  const row = ipUi.main.querySelector(`[data-id="${itemId}"]`);
  if (!row) return;
  if (row.scrollIntoView) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  row.classList.add('is-flash');
  setTimeout(() => row.classList.remove('is-flash'), 1400);
}

// Saves a changed itinerary; `before` is what Undo brings back (leave it out when the change needs no undo)
function ipChange(next, undoText, before) {
  if (!next) return;
  ipState.undo = undoText && before ? { text: undoText, doc: before } : null;
  itinPut(next, ipItem.sample || itinMemory.has(next.id));
  ipRenderMain();
  ipPaintMedia();
  if (ipState.map) { ipDrawPins(false); ipStartPlacing(); }
}

function ipSavedText() {
  const shared = typeof collabKeptText === 'function' ? collabKeptText(itinGet(ipItem.id)) : '';
  if (shared) return shared;
  if (ipItem.sample) return 'This is an example trip, so its itinerary is only kept until you leave the page.';
  return authUser() ? 'Saved to your account as you change it.' : 'Saved in this browser. Sign in to keep it on all your devices.';
}

/* ---------- no itinerary yet, writing one ---------- */

function ipEmpty() {
  const box = ipNode('div', 'ip-empty');
  box.append(
    ipNode('small', '', 'Itinerary'),
    el('h2', 'Plan the days'),
    el('p', 'Detour plans each day from its city guides: what to see, which areas to stay in and a few tips. It takes a moment, and you can change every part of it afterwards.'),
  );
  if (ipState.error) {
    const problem = ipNode('p', 'ip-problem', ipState.error);
    problem.setAttribute('role', 'alert');
    box.appendChild(problem);
  }
  const make = ipNode('button', 'ip-primary', ipState.error ? 'Try again' : 'Create the itinerary');
  make.type = 'button';
  make.addEventListener('click', ipCreate);
  box.appendChild(make);
  return box;
}

function ipLoading(doc) {
  const box = ipNode('div', 'ip-empty ip-loading');
  box.setAttribute('role', 'status');
  box.append(
    ipNode('span', 'ip-spin'),
    el('h2', `Writing the itinerary for ${ipItem.title}`),
    el('p', doc ? 'Your current itinerary stays as it is until the new one is ready.' : 'Reading the guides and planning the days. A city nobody has asked about before can take up to a minute.'),
  );
  return box;
}

async function ipCreate() {
  const item = ipItem;
  if (ipState.busy) return;
  Object.assign(ipState, { busy: item.id, error: '', confirm: false });
  ipRenderMain();
  const result = await itinCreate(item);
  ipState.busy = null;
  const here = ipItem && ipItem.id === item.id && ipUi.main && ipUi.main.isConnected;
  if (result.ok) {
    const old = itinGet(item.id);
    // the flights and the hotels typed in an earlier itinerary of this trip are the person's, so they carry over
    if (old) Object.assign(result.doc, { flights: old.flights, hotels: old.hotels });
    itinPut(result.doc, item.sample);
    itinMissed.clear();
    if (here) Object.assign(ipState, { day: 'overview', adding: null, undo: null, edit: false });
  } else {
    ipState.error = result.message || 'The itinerary could not be written.';
  }
  if (here) {
    ipRenderMain();
    ipPaintMedia();
    ipChatEnter();
    if (ipState.map) { ipDrawPins(true); ipStartPlacing(); }
  }
}

/* ---------- the overview ---------- */

function ipToolbar(doc) {
  const bar = ipNode('div', 'ip-toolbar');
  const text = el('div');
  text.append(el('h2', 'Day by day'), ipNode('p', 'ip-kept', ipSavedText()));
  const actions = ipNode('div', 'ip-actions');
  if (ipState.confirm) {
    actions.append(ipNode('span', 'ip-ask', 'Replace it with a new one?'));
    const yes = ipNode('button', 'ip-primary is-small', 'Write a new one');
    yes.type = 'button';
    yes.addEventListener('click', ipCreate);
    const no = ipNode('button', 'ip-ghost', 'Keep mine');
    no.type = 'button';
    no.addEventListener('click', () => { ipState.confirm = false; ipRenderMain(); });
    actions.append(yes, no);
  } else {
    const shareDoc = itinGet(ipItem.id);
    if (!ipItem.sample && typeof collabOpenSheet === 'function') {
      const share = ipNode('button', 'ip-ghost ip-share');
      share.type = 'button';
      share.append(ipIcon('people'));
      if (shareDoc && shareDoc.shared) {
        share.appendChild(collabFaces(ipItem.id));
        const status = ipNode('span', 'ip-sharestatus', collabStatusText(ipItem.id));
        status.dataset.collabStatus = ipItem.id;
        status.dataset.state = collab.state.get(ipItem.id) || 'synced';
        share.append(ipNode('span', '', 'Shared'), status);
      } else {
        share.appendChild(document.createTextNode('Share'));
      }
      share.addEventListener('click', collabOpenSheet);
      actions.appendChild(share);
    }
    const ask = ipNode('button', 'ip-ghost ip-askai');
    ask.type = 'button';
    ask.append(ipIcon('spark'), document.createTextNode('Change it with AI'));
    ask.addEventListener('click', ipAskAi);
    actions.appendChild(ask);
    const again = ipNode('button', 'ip-ghost', 'Write it again with AI');
    again.type = 'button';
    again.addEventListener('click', () => { ipState.confirm = true; ipRenderMain(); });
    actions.appendChild(again);
    const maps = ipNode('button', 'ip-ghost', 'Google My Maps');
    maps.type = 'button';
    maps.setAttribute('aria-expanded', String(ipState.myMaps));
    maps.addEventListener('click', () => { ipState.myMaps = !ipState.myMaps; ipRenderMain(); });
    actions.appendChild(maps);
  }
  bar.append(text, actions);
  return bar;
}

// The places as files Google My Maps can import: a KML (one layer a day, only places with a position) and a spreadsheet of all
function ipMyMapsPanel(doc) {
  const box = ipNode('section', 'ip-mymaps');
  const kml = itinKml(doc);
  box.appendChild(ipNode('p', '', 'Make your own map in Google My Maps with these places. Download a file here, then in My Maps choose Create a new map, then Import.'));
  const row = ipNode('div', 'ip-actions');
  const map = ipNode('button', 'ip-primary is-small', 'Download map file (KML)');
  map.type = 'button';
  map.disabled = kml.placed === 0;
  map.addEventListener('click', () => itinDownload(kml.kml, itinFileName(doc, 'kml'), 'application/vnd.google-earth.kml+xml'));
  const sheet = ipNode('button', 'ip-ghost', 'Download spreadsheet (CSV)');
  sheet.type = 'button';
  sheet.addEventListener('click', () => itinDownload(itinCsv(doc), itinFileName(doc, 'csv'), 'text/csv'));
  const open = ipLinkOut('Open Google My Maps', 'https://www.google.com/maps/d/');
  row.append(map, sheet, open);
  box.appendChild(row);
  const notes = [];
  notes.push(kml.placed ? `${kml.placed} ${kml.placed === 1 ? 'place has' : 'places have'} a position and ${kml.placed === 1 ? 'is' : 'are'} in the map file, one layer for each day.` : 'No place has a position yet. Open the map on the left so Detour can find them, or use the spreadsheet.');
  if (kml.missing && kml.placed) notes.push(`${kml.missing} more ${kml.missing === 1 ? 'has' : 'have'} none yet. Open the map to find them, or use the spreadsheet: choose its "Address to look up" column when My Maps asks which column places the rows.`);
  box.appendChild(ipNode('p', 'ip-sub', notes.join(' ')));
  return box;
}

/* Where the trip is: a line with a dot for each stage (idea, planned, booked). Pressing a dot moves the trip to that stage; the same stage
   shows in My trips. Only on the main page, not inside a day. */
function ipSetStage(stage) {
  if ((ipItem.stage || 'idea') === stage) return;
  setTripStage(ipItem, stage);
  ipItem = allTrips().find((t) => t.id === ipItem.id) || ipItem;
  ipPaintMedia();
  ipRenderMain();
}

function ipStageBar() {
  const stage = ipItem.stage || 'idea';
  const at = TRIP_STAGES.findIndex((x) => x[0] === stage);
  const bar = ipNode('section', `ip-stagebar is-${stage}`);
  bar.setAttribute('aria-label', 'Stage of the trip');
  const track = ipNode('ol', 'ip-track');
  TRIP_STAGES.forEach(([key, label], i) => {
    const li = ipNode('li', i < at ? 'is-done' : i === at ? 'is-now' : '');
    const dot = ipNode('button', 'ip-stagedot');
    dot.type = 'button';
    dot.dataset.stage = key;
    dot.setAttribute('aria-pressed', String(i === at));
    dot.title = i === at ? `This trip is ${label.toLowerCase()}` : `Mark this trip as ${label.toLowerCase()}`;
    dot.append(ipNode('i'), ipNode('span', '', label));
    dot.addEventListener('click', () => ipSetStage(key));
    li.appendChild(dot);
    track.appendChild(li);
  });
  bar.appendChild(track);
  return bar;
}

function ipOverview(main, doc) {
  main.appendChild(ipStageBar());
  main.appendChild(ipToolbar(doc));
  if (ipState.myMaps) main.appendChild(ipMyMapsPanel(doc));
  main.appendChild(ipDays(doc));
  main.appendChild(ipHotels(doc));
  const tips = ipTips(doc);
  if (tips) main.appendChild(tips);
  const food = ipFood(doc);
  if (food) main.appendChild(food);
  main.appendChild(ipTransport(doc));
  if (typeof ipWallet === 'function') main.appendChild(ipWallet(doc));
  const foot = ipFootnote(doc);
  if (foot) main.appendChild(foot);
}

function ipDateText(doc, index, long = false) {
  const date = itinDayDate(doc, index);
  if (!date) return '';
  return date.toLocaleDateString('en-GB', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
}

// "Hotel: Nile View" or what to try when nothing is added yet; the last day has no night to sleep
function ipStayLine(doc, stopName, isLast) {
  if (isLast) return null;
  const line = ipNode('span', 'ip-stay');
  line.appendChild(ipIcon('bed'));
  const hotel = itinHotel(doc, stopName);
  if (hotel) {
    line.append(document.createTextNode('Staying at '), ipNode('strong', '', hotel.name));
  } else {
    const area = doc.stay.find((s) => s.stop === stopName);
    line.classList.add('is-open');
    line.appendChild(document.createTextNode(area ? `No hotel added yet · try ${area.area}` : 'No hotel added yet'));
  }
  return line;
}

function ipTransportLine(f, withDate) {
  const line = ipNode('span', 'ip-fl');
  const mode = itinModeOf(f);
  line.appendChild(ipIcon(mode));
  const plane = mode === 'plane';
  const name = f.code || itinModeName(mode).replace(/^./, (c) => c.toUpperCase());
  const airline = plane ? itinAirline(f.code) : '';
  const route = f.from || f.to ? `${f.from || '?'}${f.dep ? ` ${f.dep}` : ''} → ${f.to || '?'}${f.arr ? ` ${f.arr}${f.arr_days ? ` +${f.arr_days}` : ''}` : ''}` : 'Route not added';
  const who = f.who && f.who.length ? ` · ${f.who.join(', ')}` : '';
  line.append(ipNode('strong', '', name), document.createTextNode(` ${airline ? `${airline} · ` : ''}${route}${withDate ? ` · ${f.date}` : ''}${who}`));
  return line;
}

function ipDays(doc) {
  const list = ipNode('ol', 'ip-days');
  const stays = itinStayDates(doc);
  const short = (iso) => parseIso(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  let run = -1;
  doc.days.forEach((day, i) => {
    if (i === 0 || doc.days[i - 1].stop !== day.stop) {
      run += 1;
      // the stays follow the runs of days (Dubai, Oman, back to Dubai); an itinerary whose places were listed otherwise is read by name
      const info = stays.length === itinStopsOf(doc).length && stays[run] && stays[run].name === day.stop ? stays[run] : stays.find((s) => s.name === day.stop);
      const head = ipNode('li', 'ip-city');
      head.appendChild(el('h3', itinTown(day.stop)));
      const bits = [];
      if (info && info.nights) bits.push(`${info.nights} ${info.nights === 1 ? 'night' : 'nights'}`);
      if (info && info.checkin) bits.push(`${short(info.checkin)} – ${short(info.checkout)}`);
      if (bits.length) head.appendChild(ipNode('span', '', bits.join(' · ')));
      list.appendChild(head);
    }
    const row = ipNode('li', 'ip-day');
    const btn = ipNode('button', 'ip-dayrow');
    btn.type = 'button';
    btn.dataset.day = String(i);
    const body = ipNode('span', 'ip-body');
    body.append(ipNode('span', 'ip-date', ipDateText(doc, i) || itinTown(day.stop)), ipNode('span', 'ip-name', day.title));
    itinTransportOn(doc, i).forEach((f) => body.appendChild(ipTransportLine(f)));
    const real = day.items.filter(ITIN_REAL);
    if (real.length) {
      const places = ipNode('span', 'ip-places');
      real.slice(0, 4).forEach((it) => {
        const line = ipNode('span', `ip-pl ws-k-${it.kind}`);
        line.append(ipNode('i'), ipNode('b', '', it.name));
        if (it.area) line.appendChild(ipNode('em', '', it.area));
        if (typeof ipPeekWire === 'function') ipPeekWire(line, it, itinTown(day.stop), false);       // pointing at a place shows its pictures
        places.appendChild(line);
      });
      if (real.length > 4) places.appendChild(ipNode('span', 'ip-more', `and ${real.length - 4} more`));
      body.appendChild(places);
    }
    const stay = ipStayLine(doc, day.stop, i === doc.days.length - 1);
    if (stay) body.appendChild(stay);
    const go = ipNode('span', 'ip-go');
    go.appendChild(ipIcon('arrow'));
    btn.append(ipNode('span', 'ip-num', String(i + 1).padStart(2, '0')), body, go);
    btn.addEventListener('click', () => ipGo(i));
    btn.addEventListener('mouseenter', () => ipHighlight(i));
    btn.addEventListener('mouseleave', () => ipHighlight(null));
    row.appendChild(btn);
    list.appendChild(row);
  });
  return list;
}

// Dims the pins of the other days while one is pointed at
function ipHighlight(day) {
  ipMapState.pins.forEach((p) => {
    const node = p.marker.getElement && p.marker.getElement();
    if (node) node.classList.toggle('is-dim', day !== null && p.day !== day);
  });
}
