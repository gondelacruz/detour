/* Detour: the AI planner, a conversation that plans a whole trip (the server side is server/planner.py).

   The person writes; the server's model may use Detour's own read-only tools (cached fares, the visa table, stopovers) and answers in a
   few plain sentences. Next to the words come CARDS, and the cards are built by the server from the tools' results and drawn here: a
   price, a visa status or a fee on a card was never written by the model. Everything the server sends is shown as text, never as markup.
   Nothing starts a paid live search: a trip card has a button that opens Book flights, where live prices are one click.
   The conversation is kept on this device only (detour.planner), and the people saved in the account (name, city, passports) are only offered to the model as options: it asks who is going. */

const PLANNER_KEY = 'detour.planner';
const PLANNER_KEEP = 40;
const PLANNER_STARTERS = [
  'I want to go somewhere warm in December',
  'Help me plan a trip with my friends',
  'Can everyone in my group enter Japan?',
  'Is a stopover worth it on the way to Baku?',
];
const PLANNER_ERRORS = {
  left: 'I stopped when you left this screen. Send it again to carry on.',
  not_configured: 'The AI planner is not set up on this server yet. The other tools in the menu work as usual.',
  rate: 'That is a lot of messages. Try again in a little while.',
  budget: 'The AI planner has had its messages for today. You can still plan with the other tools.',
  slow: 'That took too long. Try again, or ask for something smaller.',
  offline: 'Could not reach Detour. Check your connection and try again.',
  upstream: 'The planner could not answer just now. Try again.',
  bad_request: 'The planner could not read that. Try different words.',
};
const PLANNER_CARDS = ['destinations', 'trip', 'visa', 'layover', 'photos'];

const plannerState = { messages: [], busy: false, ui: null, saved: {} };

function plNode(tag, className, text) {
  const node = el(tag, text);
  if (className) node.className = className;
  return node;
}

function plEuro(value) {
  return Number.isFinite(value) ? `€${Math.round(value).toLocaleString('en-GB')}` : '—';
}

/* ---------- what is kept ---------- */

// What each card needs to be drawn: a card of the right kind that lacks it is not used
const PLANNER_NEEDS = {
  destinations: (c) => Array.isArray(c.items),
  trip: (c) => Array.isArray(c.stops) && c.stops.length && Array.isArray(c.travellers) && c.cost && Array.isArray(c.cost.lines),
  visa: (c) => Array.isArray(c.rows),
  layover: (c) => Array.isArray(c.stops),
  photos: (c) => Array.isArray(c.items) && c.items.length > 0,
};

// The cards of a kind the page draws, at most six
function plannerCards(list) {
  return Array.isArray(list) ? list.filter((c) => c && PLANNER_CARDS.includes(c.type) && PLANNER_NEEDS[c.type](c)).slice(0, 6) : [];
}

// The short answers offered as buttons: two to five plain texts
function plannerChoices(list) {
  const out = Array.isArray(list) ? list.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim().slice(0, 40)) : [];
  return out.length >= 2 ? out.slice(0, 5) : [];
}

// Stored messages as they may be used: a role, some text, and only cards of a kind the page draws
function plannerClean(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    .map((m) => {
      const out = { role: m.role, text: m.text.slice(0, 2000) };
      if (m.role === 'assistant') {
        out.cards = plannerCards(m.cards);
        out.choices = plannerChoices(m.choices);
      }
      if (m.error === true) out.error = true;
      return out;
    })
    .slice(-PLANNER_KEEP);
}

// A conversation left alone this long is over: the next time the chat opens it starts empty (the old one is in the history)
const PLANNER_AT_KEY = 'detour.planner.at';
const PLANNER_STALE_MS = 6 * 60 * 60 * 1000;

function plannerLoad() {
  plannerState.messages = plannerClean(readStore(PLANNER_KEY, []));
  plannerState.saved = {};
  const meta = readStore(PLANNER_AT_KEY, null);
  plannerState.startedAt = meta && meta.started ? meta.started : 0;
  const last = meta && meta.last ? meta.last : 0;
  if (plannerState.messages.length && Date.now() - last > PLANNER_STALE_MS) {
    plannerArchive();
    plannerState.messages = [];
    plannerState.startedAt = 0;
    plannerKeep();
  }
}

function plannerKeep() {
  plannerState.messages = plannerState.messages.slice(-PLANNER_KEEP);
  try {
    localStorage.setItem(PLANNER_AT_KEY, JSON.stringify({ started: plannerState.startedAt || 0, last: Date.now() }));
    localStorage.setItem(PLANNER_KEY, JSON.stringify(plannerState.messages));      // this device only: not sent to the account
  } catch (error) {
    // Nothing to do: the conversation lasts until the page is closed
  }
}

/* ---------- the travellers and the server ---------- */

// The people planning together, from the account: each needs a city and a passport
function plannerTravellers() {
  if (typeof commonTravellers !== 'function') return [];
  return commonTravellers()
    .filter((t) => t.name && String(t.name).trim())                   // the person using the app counts even when no city or passport is saved yet
    .slice(0, 8)
    .map((t) => ({
      name: String(t.name).trim().slice(0, 40),
      origin: t.origin && t.origin.name ? t.origin.name : '',
      passports: Array.isArray(t.nationalities) ? t.nationalities.slice(0, 4).map((n) => n.name) : [],
      you: t.you === true,
    }));
}

// { ok: true, say, cards } or { ok: false, code }
// The saved itineraries the chat may change: the three newest, each whole (the server keeps nothing)
function plannerItineraries() {
  if (typeof itinAll !== 'function') return [];
  return Object.values(itinAll())
    .filter((d) => d && typeof d.id === 'string' && Array.isArray(d.days) && d.days.length)
    .sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))
    .filter((d) => JSON.stringify(d).length < 250000)
    .slice(0, 3);
}

async function plannerAsk(messages, travellers, itineraries = []) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 110000);
  const unwatch = typeof screenWatch === 'function' ? screenWatch(controller) : () => {};
  try {
    const response = await fetch('/api/planner/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages, travellers, itineraries, units: typeof units === 'object' ? units : null }), signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = body && typeof body.detail === 'object' && body.detail ? body.detail : {};
      return { ok: false, code: detail.code || 'upstream', message: typeof detail.message === 'string' ? detail.message.slice(0, 200) : '' };
    }
    return { ok: true, say: String(body.say || ''), cards: plannerCards(body.cards), choices: plannerChoices(body.choices) };
  } catch (error) {
    if (controller.left) return { ok: false, code: 'left' };
    return { ok: false, code: error.name === 'AbortError' ? 'slow' : 'offline' };
  } finally {
    clearTimeout(timer);
    unwatch();
  }
}

// What was shown under an answer, in a few words, so the model knows it and does not show it again
function plannerCardWords(card) {
  const euro = (v) => (Number.isFinite(v) ? `€${Math.round(v)}` : '');
  try {
    switch (card.type) {
      case 'trip': return `trip card: ${card.stops.map((s) => `${s.name} (${s.nights} nights)`).join(' → ')}, ${card.nights} nights${card.depart ? `, ${card.depart} to ${card.return}` : ', no dates yet'}, ${euro(card.cost.total_eur)} per person, from ${(card.travellers || []).map((t) => `${t.name} in ${t.origin}`).join(', ')}`;
      case 'destinations': return `places card (${card.nights} nights): ${card.items.map((i) => `${i.name} ${euro(i.avg_pp_eur)}`).join(', ')}`;
      case 'compare': return `comparison table (${card.nights} nights, everything included): ${card.items.map((c) => `${c.stops[0].name} ${euro(c.cost.total_eur)}`).join(', ')}`;
      case 'itinerary': return `itinerary card for ${card.stops.map((s) => `${s.name} (${s.nights} nights)`).join(', ')}${card.focus ? `, ${card.focus}` : ''}: ${card.doc.days.map((d, i) => `day ${i + 1} ${d.title}`).join('; ')}`;
      case 'visa': return `visa card: ${card.country}`;
      case 'layover': return `stopover card: ${card.origin} to ${card.destination}`;
      case 'photos': return `pictures: ${card.items.map((i) => i.name).join(', ')}`;
      case 'hotels': return `hotels card for ${card.city} ${card.check_in} to ${card.check_out}: ${card.items.map((h) => `${h.name} ${euro(h.per_night)}/night`).join(', ')}`;
      case 'restaurants': return `restaurants card for ${card.city}${card.what ? ` (${card.what})` : ''}: ${card.items.map((r) => r.name).join(', ')}`;
      case 'flights': return `live flights card ${card.origin} to ${card.destination} on ${card.depart}: ${card.options.map((o) => `${o.carrier} ${euro(o.price)}`).join(', ')}`;
      case 'meet': return `meet half way card (${card.nights} nights): ${card.items.map((i) => `${i.name} most anyone pays ${euro(i.worst_pp_eur)}`).join(', ')}`;
      case 'climate': return `weather card for ${card.place}${card.month ? ` (${card.months && card.month ? 'month ' + card.month : ''})` : ''}`;
      case 'climate_compare': return `weather compared for ${card.month_names.join(', ')}: ${card.items.map((i) => `${i.name} ${i.months.map((m) => `${dayAvg(m)}°C`).join('/')}`).join(', ')}`;
      case 'climate_picks': return `weather picks for ${card.month_name}${card.what ? ` (${card.what})` : ''}: ${card.items.map((i) => `${i.name} ${dayAvg(i)}°C`).join(', ')}`;
      case 'itin_edit': return `proposed change to the saved itinerary "${card.title}": ${card.summary} (${card.status || 'waiting for the person to accept'})`;
      case 'actions': return `buttons to: ${card.items.map((i) => i.label).join(', ')}`;
      case 'research': return `research card on ${card.place}${card.stay ? `: people stay ${card.stay.days}` : ''}${card.route ? `; classic route ${card.route}` : ''}${card.nearby ? `; close by ${card.nearby.map((n) => n.name).join(', ')}` : ''}${card.add_city ? `; adding ${card.add_city.city}: ${card.add_city.verdict}` : ''}`;
      case 'legs': return `travel day card from ${card.origin} on ${card.day}: ${card.items.map((i) => `${i.name}${i.cheapest ? ` ${euro(i.cheapest.price)}` : ' no flights'}`).join(', ')}`;
      case 'trip_next': return 'the trip was saved in My trips';
      default: return '';
    }
  } catch (error) {
    return '';
  }
}

// A message as the server gets it: the words, and for an answer what was shown under it
function plannerTurn(m) {
  const turn = { role: m.role, text: m.text };
  if (m.role === 'assistant' && Array.isArray(m.cards) && m.cards.length) {
    const shown = m.cards.map(plannerCardWords).filter(Boolean).map((w) => w.slice(0, 290));
    if (shown.length) turn.shown = shown.slice(0, 4);
  }
  return turn;
}

// Sends what the person wrote (or retries after an error) and shows the answer
async function plannerSend(text) {
  const state = plannerState;
  const said = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
  if (state.busy || !said) return;
  state.messages = state.messages.filter((m) => !m.error);
  state.messages.push({ role: 'user', text: said });
  if (!state.startedAt) state.startedAt = Date.now();
  state.busy = true;
  plannerKeep();
  plannerRender('send');
  const result = await plannerAsk(state.messages.slice(-20).map(plannerTurn), plannerTravellers(), plannerItineraries());
  state.busy = false;
  if (result.ok && result.say.trim()) {
    state.messages.push({ role: 'assistant', text: result.say.slice(0, 2000), cards: result.cards, choices: result.choices });
    // a very small change the server marked as such is made at once (the card says so and offers Undo)
    result.cards.forEach((card) => { if (card.type === 'itin_edit' && card.auto && !card.status && typeof plEditApply === 'function') plEditApply(card, true); });
    result.cards.forEach((card) => { if (card.type === 'trip_next') plannerTripNext(card); });
  } else {
    state.messages.push({ role: 'assistant', text: result.message || PLANNER_ERRORS[result.code] || PLANNER_ERRORS.upstream, error: true });
  }
  plannerKeep();
  plannerRender('keep');
}

/* ---------- past conversations (the clock icon): kept on this device, the newest first ---------- */

const PLANNER_HISTORY_KEY = 'detour.planner.history';
const PLANNER_HISTORY_KEEP = 20;

function plannerHistory() {
  const list = readStore(PLANNER_HISTORY_KEY, []);
  return Array.isArray(list) ? list.filter((h) => h && typeof h.at === 'number' && Array.isArray(h.messages)) : [];
}

function plannerHistoryWrite(list) {
  try {
    localStorage.setItem(PLANNER_HISTORY_KEY, JSON.stringify(list.slice(0, PLANNER_HISTORY_KEEP)));
  } catch (error) {
    // Nothing to do: the list lasts until the page is closed
  }
}

// The conversation on screen goes into the list (when it has something in it)
function plannerArchive() {
  const messages = plannerState.messages.filter((m) => !m.error);
  if (!messages.some((m) => m.role === 'user')) return;
  const first = messages.find((m) => m.role === 'user');
  const list = plannerHistory().filter((h) => h.at !== plannerState.startedAt);
  list.unshift({ at: plannerState.startedAt || Date.now(), title: first.text.slice(0, 80), messages: messages.slice(-PLANNER_KEEP) });
  plannerHistoryWrite(list);
}

function plannerNew() {
  if (plannerState.busy) return;
  plannerArchive();
  plannerState.messages = [];
  plannerState.saved = {};
  plannerState.startedAt = 0;
  plannerKeep();
  plannerRender('open');
}

// A new conversation from the start screen's bar, whatever was said before (it stays in the history)
function plannerFresh() {
  if (plannerState.busy) return;
  if (!plannerState.ui) plannerLoad();
  plannerArchive();
  plannerState.messages = [];
  plannerState.saved = {};
  plannerState.startedAt = 0;
  plannerKeep();
  if (plannerState.ui) plannerRender('open');
}

// Start over: the conversation is kept in the history and the person is back at the start of Plan my trip
function plannerStartOver() {
  if (plannerState.busy) return;
  plannerNew();
  location.hash = '#plan/plan-my-trip';
  if (typeof startPlan === 'function') startPlan();
}

// Open an earlier conversation, so it can be carried on
function plannerOpenHistory(entry) {
  if (plannerState.busy) return;
  plannerArchive();
  plannerState.messages = plannerClean(entry.messages);
  plannerState.saved = {};
  plannerState.startedAt = entry.at;
  plannerKeep();
  plannerRender('open');
}

function plannerHistoryMenu(button) {
  const old = document.querySelector('.pl-history');
  if (old) { old.remove(); return; }
  const menu = plNode('div', 'pl-history');
  // on a phone the history is a screen of its own, with a way back to the chat
  const head = plNode('div', 'pl-history-head');
  const back = plNode('button', 'pl-history-back');
  back.type = 'button';
  back.setAttribute('aria-label', 'Back to the chat');
  back.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  back.addEventListener('click', () => menu.remove());
  head.append(back, plNode('h3', '', 'Earlier conversations'));
  menu.appendChild(head);
  const list = plannerHistory();
  if (!list.length) menu.appendChild(plNode('p', 'pl-history-empty', 'Your earlier conversations will be here.'));
  list.forEach((entry) => {
    const item = plNode('button', 'pl-history-item');
    item.type = 'button';
    item.append(plNode('strong', '', entry.title || 'Conversation'), plNode('small', '', new Date(entry.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })));
    item.addEventListener('click', () => { menu.remove(); plannerOpenHistory(entry); });
    menu.appendChild(item);
  });
  const phone = window.matchMedia('(max-width: 760px)').matches;
  (phone ? document.body : button.parentNode).appendChild(menu);
  const close = (event) => {
    if (menu.contains(event.target) || button.contains(event.target)) return;
    menu.remove();
    document.removeEventListener('click', close, true);
  };
  setTimeout(() => document.addEventListener('click', close, true), 0);
  window.addEventListener('hashchange', () => menu.remove(), { once: true });
}

/* ---------- saving a trip from its card ---------- */

function plannerTripKey(card) {
  return JSON.stringify([card.stops.map((s) => [s.name, s.nights]), card.nights]);
}

// The saved trip made from this card earlier, if any (in the saved or the booked trips)
function plannerSavedTrip(card) {
  const key = plannerTripKey(card);
  const all = [...(typeof savedStore !== 'undefined' ? savedStore.list : []), ...(typeof bookedTrips !== 'undefined' ? bookedTrips : [])];
  return all.find((t) => t && t.plannerKey === key) || null;
}

/* The same shape Plan my trip makes (so My trips, the itinerary and the deck read it as they read any trip), kept as an idea. The price is
   the card's own: per person, with the flights from each traveller's city. */
function plannerSaveTrip(card) {
  const found = plannerSavedTrip(card);
  if (found) return found;
  const trip = plannerTripOf(card);
  const same = findSameTrip(trip);
  if (same) return same;
  savedStore.list.unshift(trip);
  storeSavedTrips(savedStore.list);
  return trip;
}

// The booking page for a trip card: its flights and stays, with the card's dates (a trip already saved from it is booked as it is)
function plannerBookTrip(card) {
  const trip = plannerSavedTrip(card) || plannerTripOf(card);
  if (card.depart) trip.dates = { from: card.depart, to: card.return || '' };
  pendingBooking = trip;
  go('book');
}

// The latest trip card in the conversation, up to a message
function plannerLatestTrip(upTo = plannerState.messages.length) {
  for (let i = Math.min(upTo, plannerState.messages.length) - 1; i >= 0; i -= 1) {
    const cards = plannerState.messages[i].cards || [];
    for (let k = cards.length - 1; k >= 0; k -= 1) if (cards[k].type === 'trip') return cards[k];
  }
  return null;
}

// "Save it" or "book it", said to the AI: done with the latest trip card, once, when the answer arrives
function plannerTripNext(card) {
  const trip = plannerLatestTrip();
  if (!trip) return;
  if (card.action === 'save') {
    const saved = plannerSaveTrip(trip);
    if (trip.depart) saved.dates = { from: trip.depart, to: trip.return || '' };
    storeSavedTrips(savedStore.list);
    if (typeof bookToast === 'function') bookToast(`Saved ${trip.stops.map((st) => st.name).join(' → ')} in My trips.`, [{ label: 'Open My trips', run: () => go('review/trips') }]);
  }
  // "book": the server answers with the trip's flights as a card in the chat (and a button to Book flights); nothing opens by itself
}

function plannerTripOf(card) {
  const known = new Map(plannerTravellers().map((t) => [t.name, t]));
  const travellers = card.travellers.map((t) => ({ name: t.name, origin: t.origin, passports: (known.get(t.name) || { passports: [] }).passports }));
  const people = Math.max(1, card.people || 0);
  const perPerson = Math.round(card.cost.total_eur);
  let day = 1;
  const days = card.stops.map((s) => {
    const entry = { from: day, to: day + s.nights - 1, city: { name: s.name, wiki: s.wiki, highlights: (cityNamed(s.name) || {}).highlights || [] } };
    day += s.nights;
    return entry;
  });
  const origins = card.travellers.map((t) => ({ name: t.origin, flights: t.flight_eur || 0 }));
  const trip = {
    id: `ai-${card.stops.map((s) => s.name).join('-')}-${Math.random().toString(36).slice(2, 7)}`,
    plannerKey: plannerTripKey(card),
    origin: [...new Set(origins.map((o) => o.name))].join(', '),
    origins,
    nationalities: [...new Set(travellers.flatMap((t) => t.passports))],
    stops: card.stops.map((s) => ({ name: s.name, country: s.country, wiki: s.wiki, lat: s.lat, lon: s.lon })),
    nights: card.nights,
    dates: null,
    search: { id: String(Date.now()), made: new Date().toISOString(), label: 'Made with the AI planner' },
    travellers,
    people,
    flights: origins.reduce((sum, o) => sum + o.flights, 0),
    flightBasis: card.travellers.length && card.travellers.every((t) => t.flight_basis === 'cached') ? 'cached' : 'estimate',
    flightsAsOf: null,
    perPerson,
    total: perPerson * people,
    days,
  };
  if (card.depart) trip.dates = { from: card.depart, to: card.return || '' };
  return trip;
}

/* ---------- the cards ---------- */

// Save: the pop-up with Save to My trips and Track prices, for a trip card
function plSaveAction(card, saved, kind = '') {
  const b = plAction(saved ? 'Saved' : 'Save', (event) => openSaveSheet(event.currentTarget, {
    title: saveTripTitle(card.stops, card.nights),
    saved: () => !!plannerSavedTrip(card),
    save: () => plannerSaveTrip(card),
    watch: () => savedTripWatch(plannerTripOf(card)),
    after: () => { const on = !!plannerSavedTrip(card); b.lastChild.textContent = on ? 'Saved' : 'Save'; b.classList.toggle('is-done', on); },
  }), `${kind} pl-save${saved ? ' is-done' : ''}`);
  b.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 24 24" aria-hidden="true">${SAVE_ICON}</svg>`);
  const words = el('span', b.lastChild.textContent);
  b.lastChild.remove();
  b.appendChild(words);
  return b;
}

function plAction(label, onClick, kind = '') {
  const button = plNode('button', `pl-act ${kind}`.trim(), label);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

function plCardHead(title, sub) {
  const head = plNode('header', 'pl-card-head');
  head.append(plNode('h3', '', title), plNode('small', '', sub));
  return head;
}

function plChip(text, group) {
  return plNode('span', `pl-chip is-${group || 'unknown'}`, text);
}

function plThumb(wiki) {
  const thumb = plNode('div', 'pl-thumb');
  thumb.setAttribute('aria-hidden', 'true');
  if (typeof loadPhoto === 'function') loadPhoto(wiki).then((url) => { if (url) thumb.style.backgroundImage = `url("${url}")`; });
  return thumb;
}

function plTrip(card) {
  const box = plNode('section', 'pl-card pl-trip');
  box.appendChild(plCardHead(card.stops.map((s) => s.name).join(' → '), `${card.nights} nights · ${card.people ? `${card.people} ${card.people === 1 ? 'traveller' : 'travellers'}` : 'no travellers yet'} · euros per person`));
  const stops = plNode('ul', 'pl-stops');
  card.stops.forEach((s) => {
    const item = plNode('li', 'pl-stop');
    const text = plNode('div', 'pl-who-row');
    text.append(plNode('strong', '', s.name), plNode('small', '', `${s.country} · ${s.nights} ${s.nights === 1 ? 'night' : 'nights'}`));
    item.append(plThumb(s.wiki), text);
    stops.appendChild(item);
  });
  box.appendChild(stops);

  const lines = plNode('ul', 'pl-lines');
  (card.cost.lines || []).forEach((line) => {
    const item = plNode('li', 'pl-line');
    const what = plNode('div');
    what.append(plNode('strong', '', line.label), plNode('small', '', line.detail || ''));
    item.append(what, costChip(line.basis || 'unknown', line.source || ''), plNode('span', 'pl-amount', Number.isFinite(line.eur) ? plEuro(line.eur) : '—'));
    lines.appendChild(item);
  });
  box.appendChild(lines);
  const total = plNode('div', 'pl-total');
  total.append(plNode('span', '', card.cost.complete ? 'Total per person' : 'Total per person, so far'), plNode('strong', '', plEuro(card.cost.total_eur)));
  box.appendChild(total);
  if ((card.cost.unpriced || []).length) box.appendChild(plNode('p', 'pl-warn', `Not in the total yet: ${card.cost.unpriced.join(', ')}.`));

  const flights = (card.travellers || []).filter((t) => t.flight_eur !== null && t.flight_eur !== undefined);
  if (flights.length) {
    const list = plNode('ul', 'pl-notes');
    flights.forEach((t) => list.appendChild(plNode('li', '', `${t.name} from ${t.origin}: ${plEuro(t.flight_eur)} in flights (${t.flight_basis === 'cached' ? 'cached fares' : 'estimate'})`)));
    box.appendChild(list);
  }
  const visas = (card.visa || []).flatMap((v) => v.items.map((i) => `${v.name || 'Traveller'} · ${i.country}: ${i.label}${Number.isFinite(i.eur) && i.eur > 0 ? `, about ${plEuro(i.eur)}` : ''}`));
  if (visas.length) {
    const list = plNode('ul', 'pl-notes');
    visas.forEach((text) => list.appendChild(plNode('li', '', text)));
    box.appendChild(list);
  }

  const actions = plNode('div', 'pl-actions');
  const saved = plannerSavedTrip(card);
  actions.appendChild(plSaveAction(card, saved, 'is-primary'));
  actions.appendChild(plAction('Make an itinerary', () => { const trip = plannerSaveTrip(card); go(`itinerary/${encodeURIComponent(trip.id)}`); }));
  actions.appendChild(plAction('Check live flight prices', () => runAction({ spec: HELPER_ACTIONS.book_flights, place: { name: card.stops[0].name } })));
  box.appendChild(actions);
  box.appendChild(plNode('p', 'pl-note', 'Flights are cached fares or estimates. The live price is one click away in Book flights.'));
  return box;
}

function plVisa(card) {
  const box = plNode('section', 'pl-card pl-visa');
  box.appendChild(plCardHead(`Entering ${card.country}`, card.destination !== card.country ? card.destination : 'by passport'));
  const list = plNode('ul', 'pl-rows');
  (card.rows || []).forEach((r) => {
    const row = plNode('li', 'pl-row is-visa');
    const who = plNode('div', 'pl-who-row');
    who.append(plNode('strong', '', r.name), plNode('small', '', `${r.passport} passport`));
    const detail = [r.days ? `up to ${r.days} days` : '', r.fee_eur ? `about ${plEuro(r.fee_eur)}` : ''].filter(Boolean).join(' · ');
    row.append(who, plChip(r.label || 'No visa data', r.group), plNode('small', 'pl-detail', detail || r.detail || ''));
    list.appendChild(row);
  });
  box.append(list, plNode('p', 'pl-note', card.note || ''));
  return box;
}

function plLayover(card) {
  const box = plNode('section', 'pl-card pl-layover');
  box.appendChild(plCardHead(`${card.origin} → ${card.destination}`, `Stops of ${card.nights === 0 ? 'a few hours' : `${card.nights} ${card.nights === 1 ? 'night' : 'nights'}`} · one way · euros per person`));
  if (Number.isFinite(card.direct_eur)) box.appendChild(plNode('p', 'pl-detail', `Direct flight: ${plEuro(card.direct_eur)} (one ticket).`));
  const list = plNode('ul', 'pl-rows');
  (card.stops || []).forEach((s) => {
    const row = plNode('li', 'pl-row is-layover');
    const who = plNode('div', 'pl-who-row');
    who.append(plNode('strong', '', s.name), plNode('small', '', s.ticket));
    const price = plNode('div', 'pl-price');
    price.append(plNode('strong', '', plEuro(s.flights_eur)), plNode('small', '', Number.isFinite(s.extra_eur) ? `${s.extra_eur >= 0 ? '+' : '−'}${plEuro(Math.abs(s.extra_eur))} all in vs direct` : 'two flights'));
    const chips = plNode('div', 'pl-chips');
    chips.append(plChip(`${s.risk} risk`, `risk-${s.risk}`), costChip(s.priced_on === 'real' ? 'cached' : 'estimate'));
    row.append(who, price, chips);
    list.appendChild(row);
  });
  box.appendChild(list);
  box.appendChild(plNode('p', 'pl-note', (card.notes || []).join(' ')));
  return box;
}

// Pictures of places the person asked to see: each is looked up when the card is drawn (pictures.js) and pressing one shows the next
function plPhotos(card) {
  const box = plNode('section', 'pl-card pl-photos');
  box.appendChild(plCardHead(card.items.length === 1 ? card.items[0].name : 'Pictures', 'From Wikipedia'));
  const list = plNode('ul', 'pl-figs');
  card.items.slice(0, 4).forEach((item) => {
    const fig = plNode('li', 'pl-fig');
    const shot = plNode('button', 'pl-fig-photo is-wait');
    shot.type = 'button';
    shot.setAttribute('aria-label', `${item.name}: next picture`);
    const count = plNode('span', 'pl-fig-count');
    count.hidden = true;
    shot.appendChild(count);
    const caption = plNode('figcaption');
    caption.append(plNode('strong', '', item.name), plNode('small', '', item.town || ''));
    fig.append(shot, caption);
    list.appendChild(fig);
    const look = typeof loadPlacePictures === 'function' ? loadPlacePictures(item.name, item.town || '') : Promise.resolve({ images: [] });
    look.then((found) => {
      shot.classList.remove('is-wait');
      const images = (found && found.images) || [];
      if (!images.length) {
        shot.classList.add('is-empty');
        shot.disabled = true;
        shot.append('No picture found');
        return;
      }
      let at = 0;
      const draw = () => {
        shot.style.backgroundImage = `url("${images[at]}")`;
        count.hidden = images.length < 2;
        count.textContent = `${at + 1}/${images.length}`;
      };
      draw();
      shot.addEventListener('click', () => { at = (at + 1) % images.length; draw(); });
      if (!found.exact) caption.appendChild(plNode('small', '', `No page about this place: pictures of ${found.title || item.town || 'the town'}`));
    });
  });
  box.appendChild(list);
  return box;
}

const PLANNER_DRAW = { trip: plTrip, visa: plVisa, layover: plLayover, photos: plPhotos };

/* ---------- the page ---------- */

const PL_SPARKLE = '<svg class="ai-reply-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z"/></svg>';

// The box of the AI's words: the same look as the answer that floats above the bar on every other screen
function plAiBox(textNode) {
  const box = plNode('div', 'pl-ai');
  const head = plNode('div', 'ai-reply-head');
  head.innerHTML = PL_SPARKLE;
  head.appendChild(plNode('span', '', 'AI'));
  box.append(head, textNode);
  return box;
}

function plannerMessage(m) {
  if (m.role === 'user') {
    const row = plNode('article', 'pl-msg is-user');
    row.appendChild(plNode('p', 'pl-text', m.text));          // text only, never markup
    return row;
  }
  const row = plNode('article', `pl-msg is-ai${m.error ? ' is-error' : ''}`);
  row.appendChild(plAiBox(plNode('p', 'ai-reply-text pl-text', m.text)));
  if (Array.isArray(m.cards) && m.cards.length) {
    const cards = plNode('div', 'pl-cards');
    m.cards.forEach((card) => {
      try {
        cards.appendChild(PLANNER_DRAW[card.type](card));
      } catch (error) {
        // a card that cannot be drawn (an old one from another version) is left out
      }
    });
    if (cards.childElementCount) row.appendChild(cards);
  }
  if (m.error) row.appendChild(plAction('Try again', () => { const last = [...plannerState.messages].reverse().find((x) => x.role === 'user'); if (last) { plannerState.messages = plannerState.messages.filter((x) => !x.error); plannerState.messages.pop(); plannerSend(last.text); } }));
  return row;
}

/* The newest question of the person is kept at the top of the screen and its answer under it. Older messages are above and can be
   scrolled to; below the answer there is only as much room as it takes for the question to sit at the top, never more. */
const PL_TOP = 14;

function plannerFit() {
  const ui = plannerState.ui;
  if (!ui) return;
  ui.spacer.style.height = '0px';
  const users = ui.thread.querySelectorAll('.pl-msg.is-user');
  const last = users[users.length - 1];
  if (!last) return;
  const pad = parseFloat(getComputedStyle(ui.thread).paddingBottom) || 0;
  const need = last.offsetTop - PL_TOP + ui.thread.clientHeight - (ui.spacer.offsetTop + pad);
  ui.spacer.style.height = `${Math.max(0, Math.round(need))}px`;
}

function plannerToLastQuestion() {
  const ui = plannerState.ui;
  const users = ui.thread.querySelectorAll('.pl-msg.is-user');
  const last = users[users.length - 1];
  ui.thread.scrollTop = last ? Math.max(0, last.offsetTop - PL_TOP) : 0;
}

// mode: 'send' (a question was sent: it goes to the top), 'keep' (an answer came: the place stays), 'open' (the page opened)
function plannerRender(mode = 'keep') {
  const ui = plannerState.ui;
  if (!ui) return;
  const before = ui.thread.scrollTop;
  ui.thread.replaceChildren();
  if (!plannerState.messages.length) {
    const intro = plNode('div', 'pl-intro');
    const user = typeof authUser === 'function' ? authUser() : null;
    const first = user && user.name ? String(user.name).trim().split(/\s+/)[0] : '';
    const hello = plNode('article', 'pl-msg is-ai pl-hello');
    hello.appendChild(plAiBox(plNode('p', 'ai-reply-text pl-text', `Hi${first ? ` ${first}` : ''}, let me know how I can help`)));
    intro.appendChild(hello);
    const starters = plNode('div', 'pl-starters');
    PLANNER_STARTERS.forEach((text) => starters.appendChild(plAction(text, () => plannerSend(text), 'is-starter')));
    intro.appendChild(starters);
    ui.thread.appendChild(intro);
  }
  plannerState.messages.forEach((m) => ui.thread.appendChild(plannerMessage(m)));
  const last = plannerState.messages[plannerState.messages.length - 1];
  if (plannerState.busy) {
    const wait = plNode('article', 'pl-msg is-ai is-wait');
    wait.setAttribute('role', 'status');
    const text = plNode('p', 'ai-reply-text pl-text', 'Thinking…');
    wait.appendChild(plAiBox(text));
    ui.thread.appendChild(wait);
  }
  const quick = !plannerState.busy && last && last.role === 'assistant' && !last.error ? plannerChoices(last.choices) : [];
  if (quick.length) {
    const choices = plNode('div', 'pl-choices');
    choices.setAttribute('aria-label', 'Quick answers');
    quick.forEach((text) => choices.appendChild(plAction(text, () => plannerSend(text), 'is-choice')));
    ui.thread.appendChild(choices);
  }
  ui.spacer = plNode('div', 'pl-spacer');
  ui.spacer.setAttribute('aria-hidden', 'true');
  ui.thread.appendChild(ui.spacer);
  plannerFit();
  if (mode === 'keep') ui.thread.scrollTop = before;
  else plannerToLastQuestion();
}

function plannerBuild(root) {
  root.replaceChildren();
  const top = plNode('div', 'pl-top');
  top.append(plNode('h2', 'pl-title', 'Plan my trip'));
  const actions = plNode('div', 'pl-top-actions');
  const history = plNode('button', 'pl-clock');
  history.type = 'button';
  history.setAttribute('aria-label', 'Earlier conversations');
  history.title = 'Earlier conversations';
  history.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
  history.addEventListener('click', () => plannerHistoryMenu(history));
  const startOver = plAction('Start over', plannerStartOver);
  startOver.className = 'pill';
  const privacy = plNode('a', 'pl-privacy pl-info');
  privacy.href = '#privacy';
  privacy.setAttribute('aria-label', 'How your messages are used');
  privacy.title = 'How your messages are used';
  privacy.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.01"/></svg>';
  // + : a new, empty conversation (the one on screen goes into the history)
  const fresh = plNode('button', 'pl-clock pl-new');
  fresh.type = 'button';
  fresh.setAttribute('aria-label', 'New conversation');
  fresh.title = 'New conversation';
  fresh.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>';
  fresh.addEventListener('click', () => { document.querySelector('.pl-history')?.remove(); plannerNew(); });
  actions.append(privacy, startOver, fresh, history);
  top.append(actions);
  const thread = plNode('div', 'pl-thread');
  thread.setAttribute('role', 'log');
  thread.setAttribute('aria-live', 'polite');
  root.append(top, thread);
  plannerState.ui = { root, thread, spacer: null };
  window.addEventListener('resize', plannerFit);
}

// What is typed in the usual AI bar (helper.js) while this screen is open: true when it was sent, false when it has to wait for the
// answer to the last message (the text stays in the bar)
function plannerTake(text) {
  if (plannerState.busy) return false;
  plannerSend(text);
  return true;
}

// The AI planner tool of Plan a trip is opened
function showPlanner() {
  const root = document.getElementById('planner-root');
  if (!root) return;
  if (!plannerState.ui) {
    plannerLoad();
    plannerBuild(root);
  }
  plannerRender('open');
}

// The new app (v2, at /v2/) hands a general question over: its AI bar keeps it for one page load, and this opens the planner's
// conversation with it
(function plannerTakeFromV2() {
  let text = '';
  try { text = sessionStorage.getItem('detour.v2.ask') || ''; sessionStorage.removeItem('detour.v2.ask'); } catch (_) { return; }
  text = text.trim().slice(0, 1000);
  if (!text) return;
  window.addEventListener('load', () => {
    plannerFresh();
    location.hash = '#plan/ai-planner';
    let tries = 0;
    const send = () => {
      tries += 1;
      if (plannerState.ui && plannerTake(text)) return;
      if (tries < 60) setTimeout(send, 80);
    };
    setTimeout(send, 80);
  });
})();
