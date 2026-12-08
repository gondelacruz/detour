/* Detour: the conversation about the open itinerary (itinerary-ai.js asks the server, server/itinerary_chat.py checks the answer).

   On the itinerary page the bar at the bottom talks to the AI about this itinerary instead of answering general travel questions
   (once there is an itinerary). A small panel above the bar shows only the last thing the person said and the last thing the AI
   answered; an earlier exchange is gone from the panel as soon as there is a newer one, and a new chat starts empty. Everything said is
   also kept for this trip on this device (never in the account), and the expand button opens it all in a bigger window.

   A clear small request ("add a dinner overlooking the Nile") is made at once and can be undone. A bigger one comes as a card the person
   accepts or not: Accept shows as the person's own message, the AI "thinks" for a moment, makes the change and says so. The server decides
   which is which (proposal.auto); the page never makes a change the server did not mark as small. Everything the AI wrote is shown as text. */

const IP_CHAT_KEY = 'detour.itinchat';      // trip id -> [{ role: 'user' | 'assistant' | 'divider', text, at }]; not synced to the account
const IP_CHAT_KEEP = 300;                   // entries kept per trip
const IP_CHAT_TRIPS = 30;                   // trips kept
const IP_CHAT = { thinkMs: 2000 };          // how long the AI "thinks" before it changes the itinerary (tests set it to 0)

const ipChatTrips = new Map();              // trip id -> { messages, open }: the chat now (the model sees these)
const ipChatSampleLog = new Map();          // the example trips are never written to storage, so neither is what is said about them
let ipChatUi = null;                        // { panel, thread, chips, expand }
let ipChatBusy = null;                      // the trip id that is waiting for the AI
let ipChatWindow = null;                    // the history window, when it is open

const IP_CHAT_NOTE = {
  pending: 'The person has not decided yet.', applied: 'The person accepted it.', undone: 'It was made, then the person undid it.',
  declined: 'The person did not accept it.', stale: 'It could not be made because the itinerary changed.', replaced: 'A newer proposal replaced it.',
  auto: 'It was made straight away because the request was clear.',
};

function ipChatState() {
  if (!ipChatTrips.has(ipItem.id)) ipChatTrips.set(ipItem.id, { messages: [], open: false });
  return ipChatTrips.get(ipItem.id);
}

// The bar belongs to the conversation while an itinerary is open on screen
function ipChatActive() {
  return !!ipItem && /^#itinerary\//.test(window.location.hash) && !!itinGet(ipItem.id);
}

const ipChatInput = () => document.querySelector('.helper-float textarea, .helper-float input');
const ipChatWait = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

// Called by helper.js when something is typed in the bar: null when the bar is not the conversation's, true when the message was
// sent, false when it has to wait for the answer to the last one (the text stays in the bar).
function helperTakeover(text) {
  if (!ipChatActive()) return null;
  // finding somewhere to eat is not the AI's job: the restaurant window (workspace-find.js) takes what is typed while it is open
  const found = typeof ipFinderTakeover === 'function' ? ipFinderTakeover(text) : null;
  if (found !== null) return found;
  if (ipChatBusy) return false;
  ipChatSend(text);
  return true;
}

/* ---------- what was said, kept on this device ---------- */

const ipChatIsSample = (id) => !!ipItem && ipItem.id === id && !!ipItem.sample;

function ipChatArchiveAll() {
  const stored = readStore(IP_CHAT_KEY, {});
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}

// Everything said about a trip, oldest first
function ipChatArchive(id) {
  const list = ipChatSampleLog.has(id) ? ipChatSampleLog.get(id) : ipChatArchiveAll()[id];
  return Array.isArray(list)
    ? list.filter((e) => e && ['user', 'assistant', 'divider'].includes(e.role) && typeof e.text === 'string' && Number.isFinite(e.at))
    : [];
}

function ipChatLog(id, role, text) {
  const list = ipChatArchive(id);
  if (role === 'divider' && (!list.length || list[list.length - 1].role === 'divider')) return;      // nothing to separate
  list.push({ role, text: String(text || '').slice(0, 900), at: Date.now() });
  const kept = list.slice(-IP_CHAT_KEEP);
  if (ipChatIsSample(id) || ipChatSampleLog.has(id)) {
    ipChatSampleLog.set(id, kept);
    return;
  }
  const all = ipChatArchiveAll();
  all[id] = kept;
  const ids = Object.keys(all);
  if (ids.length > IP_CHAT_TRIPS) {
    const last = (key) => (Array.isArray(all[key]) && all[key].length ? all[key][all[key].length - 1].at || 0 : 0);
    ids.sort((a, b) => last(a) - last(b)).slice(0, ids.length - IP_CHAT_TRIPS).forEach((key) => { delete all[key]; });
  }
  writeStore(IP_CHAT_KEY, all);
}

function ipChatPush(id, state, message) {
  message.at = Date.now();
  state.messages.push(message);
  if (!message.error) {
    const pending = message.proposal && message.status === 'pending' && message.proposal.summary;
    ipChatLog(id, message.role, pending ? `${message.text}\nSuggested: ${message.proposal.summary}` : message.text);
  }
  return message;
}

/* ---------- the panel ---------- */

function ipChatIconButton(label, icon, onClick) {
  const button = ipNode('button', 'ip-chat-icon');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.title = label;
  button.appendChild(ipIcon(icon));
  button.addEventListener('click', onClick);
  return button;
}

function ipChatPanel() {
  if (ipChatUi && ipChatUi.panel.isConnected) return ipChatUi;
  const host = document.querySelector('.helper-float .helper-bar');
  if (!host) return null;
  const panel = ipNode('section', 'ip-chat');
  panel.hidden = true;
  panel.setAttribute('aria-label', 'AI, about this itinerary');
  const head = ipNode('header', 'ip-chat-head');
  const fresh = ipNode('button', 'ip-textbtn', 'New chat');
  fresh.type = 'button';
  fresh.addEventListener('click', ipChatNew);
  const expand = ipChatIconButton('Open the whole conversation', 'expand', () => ipChatOpenWindow(expand));
  expand.classList.add('ip-chat-expand');
  const close = ipChatIconButton('Close the conversation', 'close', () => { ipChatState().open = false; ipChatRender(); });
  head.append(ipIcon('spark'), ipNode('strong', '', 'AI'), ipNode('small', '', 'Big changes wait for your OK'), fresh, expand, close);
  const thread = ipNode('div', 'ip-chat-thread');
  thread.setAttribute('role', 'log');
  thread.setAttribute('aria-live', 'polite');
  const chips = ipNode('div', 'ip-chat-chips');
  panel.append(head, thread, chips);
  host.insertBefore(panel, host.firstChild);
  const input = ipChatInput();
  if (input) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !ipChatWindow && ipChatActive() && ipChatState().open) { ipChatState().open = false; ipChatRender(); }
    });
  }
  ipChatUi = { panel, thread, chips, expand };
  return ipChatUi;
}

// A new chat: nothing of the last one is shown, and the AI starts without it (it stays in the history window)
function ipChatNew() {
  if (ipChatBusy) return;
  const state = ipChatState();
  if (state.messages.length) ipChatLog(ipItem.id, 'divider', '');
  state.messages = [];
  ipChatRender();
  const input = ipChatInput();
  if (input) input.focus();
}

// The page opened, or another itinerary: the bar's hint, and the conversation of that trip if it was open
function ipChatEnter() {
  const input = ipChatInput();
  if (input && ipChatActive()) {
    if (!input.dataset.was) input.dataset.was = input.placeholder;
    input.placeholder = 'Tell the AI what to change, for example: make day 3 more relaxed';
  }
  ipChatRender();
}

function ipChatLeave() {
  const input = ipChatInput();
  if (input && input.dataset.was) {
    input.placeholder = input.dataset.was;
    delete input.dataset.was;
  }
  ipChatCloseWindow(false);
  if (ipChatUi) ipChatUi.panel.hidden = true;
}

// Opens the conversation. `prefill` puts the start of a request in the bar (the pencil on a place does)
function ipAskAi(prefill) {
  ipChatState().open = true;
  ipChatRender();
  const input = ipChatInput();
  if (!input) return;
  if (typeof prefill === 'string' && prefill) {
    input.value = prefill;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  input.focus();
  try { input.setSelectionRange(input.value.length, input.value.length); } catch (error) { /* a field that has no caret */ }
}

/* ---------- sending ---------- */

// The conversation as the server wants it. A proposal's state goes with it, so the AI knows whether it was made.
function ipChatForModel(state) {
  const out = [];
  state.messages.forEach((m) => {
    if (m.error) return;
    let text = m.text;
    if (m.role === 'assistant' && m.proposal) {
      const note = m.auto && m.status === 'applied' ? IP_CHAT_NOTE.auto : IP_CHAT_NOTE[m.status] || '';
      text += `\n[Proposal: ${m.proposal.summary.replace(/[.\s]+$/, '')}. ${note}]`;
    }
    out.push({ role: m.role, text: text.slice(0, 900) });
  });
  return out.slice(-12);
}

function ipChatProblem(result) {
  if (result.code === 'not_configured') return 'The AI is not switched on for this site yet. You can still change the itinerary by hand.';
  if (result.code === 'rate' || result.code === 'budget') return result.message || 'The AI is busy. Try again later, or change the itinerary by hand.';
  if (result.code === 'slow') return 'That took too long. Try again.';
  if (result.code === 'bad_request') return result.message || 'I could not read this itinerary.';
  return 'I could not reach the AI just now. Try again in a moment.';
}

async function ipChatSend(text) {
  const id = ipItem.id;
  const state = ipChatState();
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 600);
  const doc = itinGet(id);
  if (!clean || ipChatBusy || !doc) return;
  ipChatPush(id, state, { role: 'user', text: clean });
  state.open = true;
  ipChatBusy = id;
  ipChatRender();
  const started = Date.now();
  const day = ipState.day === 'overview' ? null : ipState.day + 1;
  const result = await itinAiAsk(doc, ipChatForModel(state), day);
  if (!result.ok) {
    ipChatBusy = null;
    ipChatPush(id, state, { role: 'assistant', error: true, text: ipChatProblem(result) });
  } else if (result.proposal && result.proposal.auto) {
    // a clear, small request: it is made now, after the AI has "thought" for a moment, and can be undone
    await ipChatWait(IP_CHAT.thinkMs - (Date.now() - started));
    ipChatBusy = null;
    state.messages.forEach((m) => { if (m.status === 'pending') m.status = 'replaced'; });
    const message = { role: 'assistant', text: result.say || 'Done.', suggestions: result.suggestions, proposal: result.proposal, status: 'pending', rev: doc.rev || 0, auto: true };
    const done = ipChatApplyOps(id, message, false);
    if (done) {
      Object.assign(message, { status: 'applied', suggestions: [], undo: done.undo });
      if (done.skipped) message.text += ` ${done.skipped === 1 ? 'One part' : `${done.skipped} parts`} no longer fit, so I left that out.`;
    } else {
      Object.assign(message, { status: 'stale', suggestions: [], text: 'I could not make that change because the itinerary has changed since. Tell me again what you would like.' });
    }
    ipChatPush(id, state, message);
    if (done && ipItem && ipItem.id === id) ipChatRefreshPage(done.added);
  } else {
    ipChatBusy = null;
    const message = { role: 'assistant', text: result.say || 'Here is what I would change.', suggestions: result.suggestions };
    if (result.proposal) {
      state.messages.forEach((m) => { if (m.status === 'pending') m.status = 'replaced'; });
      Object.assign(message, { proposal: result.proposal, status: 'pending', rev: doc.rev || 0, suggestions: [] });
    }
    ipChatPush(id, state, message);
  }
  if (ipItem && ipItem.id === id) ipChatRender();
}

/* ---------- making the changes ---------- */

function ipChatRefreshPage(added) {
  ipState.undo = null;
  ipRenderMain();
  ipPaintMedia();
  if (ipState.map) { ipDrawPins(false); ipStartPlacing(); }
  if (added && added.length && ipState.day !== 'overview') ipFlash(added[0]);
}

/* The trip follows its itinerary's places: a road trip to Oman added in the chat makes the trip "Dubai · Oman", with its nights, in
   the title, My trips and the calendar. Only when the places changed; a place Detour knows keeps its picture and position. */
function ipFollowPlaces(id, doc) {
  const trip = savedStore.list.find((t) => t.id === id) || (typeof bookedTrips !== 'undefined' ? bookedTrips.find((t) => t.id === id) : null);
  if (!trip || !doc || !Array.isArray(doc.stops)) return;
  const names = itinPlaceNames(doc.stops);
  if (names.join('|') === trip.stops.map((s) => itinTown(s.name)).join('|')) return;
  trip.stops = names.map((name) => {
    const had = trip.stops.find((t) => itinTown(t.name) === name);
    if (had) return had;
    const known = (typeof cityNamed === 'function' && cityNamed(name)) || (typeof findPlaceIn === 'function' && findPlaceIn(name)) || null;
    return known ? { name, country: known.country, wiki: known.wiki, lat: known.lat, lon: known.lon } : { name, country: name };
  });
  let day = 1;
  trip.days = [];
  itinStopsOf(doc).forEach((run, k) => {
    const nights = doc.stops[k] ? doc.stops[k].nights : run.days.length;
    if (nights < 1) return;
    const stop = trip.stops.find((t) => itinTown(t.name) === itinTown(run.stop)) || { name: run.stop };
    trip.days.push({ from: day, to: day + nights - 1, city: { name: stop.name, wiki: stop.wiki } });
    day += nights;
  });
  if (savedStore.list.includes(trip)) storeSavedTrips(savedStore.list);
  else writeStore(BOOKED_KEY, bookedTrips);
  if (ipItem && ipItem.id === id) {
    ipItem = allTrips().find((t) => t.id === id) || ipItem;
    ipState.stop = Math.min(ipState.stop, trip.stops.length - 1);
    ipPaintMedia();
  }
}

/* Makes the operations of a proposal message in the saved itinerary. `strict`: only when nothing has changed since the proposal was
   made (a card the person accepts). Returns { undo, skipped, added }, or null when nothing could be made. */
function ipChatApplyOps(id, message, strict) {
  const doc = itinGet(id);
  if (!doc || (strict && (doc.rev || 0) !== message.rev)) return null;
  const result = itinAiApply(doc, message.proposal.ops);
  if (result.doc === doc) return null;
  const saved = itinPut(result.doc, (ipItem && ipItem.sample) || itinMemory.has(id));
  ipFollowPlaces(id, saved);
  return { undo: { before: doc, appliedRev: saved.rev, state: 'ready', of: message }, skipped: result.skipped, added: result.added };
}

/* Accept / Not now on a card: the person's choice shows as their message, the AI thinks for a moment, then makes the change and says
   so (or says it left everything as it was). */
async function ipChatDecide(message, accept) {
  if (ipChatBusy) return;
  const id = ipItem.id;
  const state = ipChatState();
  ipChatPush(id, state, { role: 'user', text: accept ? 'Accept' : 'Not now' });
  ipChatBusy = id;
  ipChatRender();
  await ipChatWait(accept ? IP_CHAT.thinkMs : Math.min(IP_CHAT.thinkMs, 700));
  ipChatBusy = null;
  let added = null;
  if (!accept) {
    message.status = 'declined';
    ipChatPush(id, state, { role: 'assistant', text: 'No problem, I left everything as it was. What would you like instead?', suggestions: [] });
  } else {
    const done = ipChatApplyOps(id, message, true);
    if (done) {
      message.status = 'applied';
      added = done.added;
      const rest = done.skipped ? ` Part of it no longer fit, so I left ${done.skipped === 1 ? 'one change' : `${done.skipped} changes`} out.` : '';
      ipChatPush(id, state, { role: 'assistant', text: `I changed the schedule accordingly.${rest} Anything else?`, suggestions: [], undo: done.undo });
    } else {
      message.status = 'stale';
      ipChatPush(id, state, { role: 'assistant', text: 'The itinerary changed after I suggested that, so I did not make it. Tell me again what you would like and I will take a fresh look.', suggestions: [] });
    }
  }
  if (ipItem && ipItem.id === id) {
    if (added) ipChatRefreshPage(added);
    ipChatRender();
  }
}

function ipChatUndo(message) {
  const undo = message.undo;
  if (!undo || undo.state !== 'ready') return;
  const id = ipItem.id;
  const now = itinGet(id);
  if (now && (now.rev || 0) === undo.appliedRev) {
    itinPut({ ...undo.before, rev: now.rev }, ipItem.sample || itinMemory.has(id));     // the number only goes up, so nothing old looks current
    ipFollowPlaces(id, undo.before);
    undo.state = 'undone';
    undo.of.status = 'undone';
    ipChatRefreshPage();
  }
  ipChatRender();
}

/* ---------- drawing the panel ---------- */

function ipChatStarters() {
  if (ipState.day === 'overview') return ['Make one day more relaxed', 'Add more food and markets', 'Swap something I do not care for'];
  const n = ipState.day + 1;
  return [`Make day ${n} more relaxed`, 'Add something for the evening', 'A pool afternoon', 'Drop something from this day'];
}

function ipChatOp(op, doc) {
  const li = ipNode('li', `ip-op is-${op.op}`);
  const nameOf = () => {
    const found = doc && doc.days.flatMap((d) => d.items).find((i) => i.id === op.id);
    return found ? found.name : op.name || 'a place';
  };
  const text = ipNode('span', 'ip-op-text');
  const meta = ipNode('span', 'ip-op-meta');
  if (op.op === 'add') {
    text.textContent = `Add ${op.item.name}`;
    meta.textContent = `Day ${op.day} · ${op.item.when || 'Afternoon'}`;
    if (op.item.ai) {
      const badge = ipNode('span', 'ip-ai', 'AI');
      badge.title = 'Suggested by an AI model and not checked by a person.';
      meta.appendChild(badge);
    }
  } else if (op.op === 'remove') {
    text.textContent = `Remove ${nameOf()}`;
    const at = doc ? itinAiDayOf(doc, op.id) : -1;
    meta.textContent = `Day ${at >= 0 ? at + 1 : op.day || '?'}`;
  } else if (op.op === 'move') {
    text.textContent = `Move ${nameOf()}`;
    meta.textContent = [op.day ? `to day ${op.day}` : '', op.when ? `to ${op.when.toLowerCase()}` : ''].filter(Boolean).join(' · ');
  } else if (op.op === 'place') {
    text.textContent = `Spend ${op.from === op.to ? `day ${op.from}` : `days ${op.from}–${op.to}`} in ${op.name}`;
    meta.textContent = 'adds it to the trip';
  } else {
    text.textContent = `Rename day ${op.day}`;
    meta.textContent = `"${op.title}"`;
  }
  li.append(text, meta);
  return li;
}

// The card of a change that waits for the person's OK
function ipChatProposal(message) {
  const doc = itinGet(ipItem.id);
  const card = ipNode('div', 'ip-proposal');
  card.appendChild(ipNode('h4', '', message.proposal.summary || 'Suggested changes'));
  const list = ipNode('ul', 'ip-ops');
  message.proposal.ops.forEach((op) => list.appendChild(ipChatOp(op, doc)));
  card.appendChild(list);
  const row = ipNode('div', 'ip-proposal-actions');
  if (doc && (doc.rev || 0) !== message.rev) {
    row.appendChild(ipNode('span', 'ip-proposal-note', 'The itinerary changed since. Ask again for a fresh suggestion.'));
  } else {
    const accept = ipNode('button', 'ip-primary is-small', 'Accept');
    accept.type = 'button';
    accept.addEventListener('click', () => ipChatDecide(message, true));
    const later = ipNode('button', 'ip-ghost', 'Not now');
    later.type = 'button';
    later.addEventListener('click', () => ipChatDecide(message, false));
    row.append(accept, later);
  }
  card.appendChild(row);
  return card;
}

// "Undo" under a message that changed the itinerary, for as long as nothing else has changed it
function ipChatUndoRow(message) {
  const undo = message.undo;
  const doc = itinGet(ipItem.id);
  const row = ipNode('div', 'ip-applied-row');
  if (undo.state === 'undone') {
    row.appendChild(ipNode('span', 'ip-proposal-note', 'Undone.'));
  } else if (doc && (doc.rev || 0) === undo.appliedRev) {
    const button = ipNode('button', 'ip-textbtn', 'Undo');
    button.type = 'button';
    button.addEventListener('click', () => ipChatUndo(message));
    row.appendChild(button);
  } else {
    return null;
  }
  return row;
}

function ipChatThinking() {
  const box = ipNode('div', 'ip-msg is-ai ip-thinking');
  box.setAttribute('role', 'status');
  box.append(ipIcon('spark'), ipNode('span', 'ip-thinking-text', 'Thinking…'));
  return box;
}

// The last thing the person said and what the AI answered to it (nothing after a new chat)
function ipChatShown(state) {
  let at = state.messages.length - 1;
  while (at >= 0 && state.messages[at].role !== 'user') at -= 1;
  if (at < 0) return { user: null, ai: null };
  const after = state.messages.slice(at + 1).filter((m) => m.role === 'assistant');
  return { user: state.messages[at], ai: after.length ? after[after.length - 1] : null };
}

function ipChatRender() {
  const ui = ipChatPanel();
  if (!ui || !ipItem) return;
  const state = ipChatState();
  const show = ipChatActive() && state.open;
  ui.panel.hidden = !show;
  if (!show) return;
  const waiting = ipChatBusy === ipItem.id;
  const shown = ipChatShown(state);
  ui.expand.hidden = !ipChatArchive(ipItem.id).some((e) => e.role !== 'divider');
  ui.thread.replaceChildren();
  if (shown.user) ui.thread.appendChild(ipNode('div', 'ip-msg is-user', shown.user.text));
  if (waiting) {
    ui.thread.appendChild(ipChatThinking());
  } else if (shown.ai) {
    const m = shown.ai;
    ui.thread.appendChild(ipNode('div', `ip-msg is-ai${m.error ? ' is-error' : ''}`, m.text));
    if (m.proposal && m.status === 'pending') ui.thread.appendChild(ipChatProposal(m));
    const row = m.undo ? ipChatUndoRow(m) : null;
    if (row) ui.thread.appendChild(row);
  }
  ui.thread.scrollTop = ui.thread.scrollHeight;
  ui.chips.replaceChildren();
  const last = state.messages[state.messages.length - 1];
  const options = !state.messages.length ? ipChatStarters() : (last && last.role === 'assistant' && last.suggestions) || [];
  if (!waiting) {
    options.forEach((label) => {
      const chip = ipNode('button', 'ip-chip', label);
      chip.type = 'button';
      chip.addEventListener('click', () => ipChatSend(label));
      ui.chips.appendChild(chip);
    });
  }
}

/* ---------- the whole history, in a bigger window ---------- */

function ipChatStamp(at) {
  return new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function ipChatCloseWindow(restoreFocus = true) {
  if (!ipChatWindow) return;
  const { overlay, opener, onKey } = ipChatWindow;
  document.removeEventListener('keydown', onKey, true);
  overlay.remove();
  ipChatWindow = null;
  if (restoreFocus && opener && opener.isConnected) opener.focus();
}

function ipChatOpenWindow(opener) {
  if (!ipItem) return;
  ipChatCloseWindow(false);
  const entries = ipChatArchive(ipItem.id);
  const overlay = ipNode('div', 'ip-history-overlay');
  const box = ipNode('section', 'ip-history');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', 'Conversation history');
  const head = ipNode('header', 'ip-history-head');
  const titles = ipNode('div');
  titles.append(ipNode('h2', '', 'Conversation history'), ipNode('p', '', ipItem.title));
  const close = ipChatIconButton('Close the history', 'close', () => ipChatCloseWindow());
  head.append(titles, close);
  const list = ipNode('div', 'ip-history-list');
  if (!entries.length) {
    list.appendChild(ipNode('p', 'ip-history-empty', 'Nothing here yet. What you and the AI say about this itinerary is kept here, on this device.'));
  }
  let fresh = true;
  entries.forEach((e) => {
    if (e.role === 'divider') { fresh = true; return; }
    if (fresh) {
      list.appendChild(ipNode('div', 'ip-history-divider', `Conversation · ${ipChatStamp(e.at)}`));
      fresh = false;
    }
    const row = ipNode('div', `ip-history-row ${e.role === 'user' ? 'is-user' : 'is-ai'}`);
    row.append(ipNode('div', `ip-msg ${e.role === 'user' ? 'is-user' : 'is-ai'}`, e.text), ipNode('small', '', ipChatStamp(e.at)));
    list.appendChild(row);
  });
  const note = ipNode('p', 'ip-history-note', 'Kept on this device only, not in your account. Places the AI adds are marked AI: nobody has checked them, so check that a place is open before you plan around it.');
  box.append(head, list, note);
  overlay.appendChild(box);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) ipChatCloseWindow(); });
  const onKey = (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); ipChatCloseWindow(); }
  };
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(overlay);
  ipChatWindow = { overlay, opener, onKey };
  list.scrollTop = list.scrollHeight;
  close.focus();
}
