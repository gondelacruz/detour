/* Detour: the conversation about the open itinerary (itinerary-ai.js asks the server, server/itinerary_chat.py checks the answer).

   On the itinerary page the bar at the bottom talks to the AI about this itinerary instead of answering general travel questions
   (once there is an itinerary). A panel above the bar shows the conversation: the AI asks a short question when a request is vague
   (with answers to tap), then proposes changes as a card the person applies or not. Nothing changes until Apply, and Undo puts it back
   while nothing else has changed. The conversation is kept in memory for the visit, per trip. Everything the AI wrote is shown as text. */

const ipChatTrips = new Map();     // trip id -> { messages, open }
let ipChatUi = null;               // { panel, thread, chips }
let ipChatBusy = null;             // the trip id that is waiting for an answer

const IP_CHAT_NOTE = {
  pending: 'The person has not decided yet.', applied: 'The person applied it.', undone: 'The person applied it, then undid it.',
  declined: 'The person did not apply it.', stale: 'It could not be applied because the itinerary changed.', replaced: 'A newer proposal replaced it.',
};

function ipChatState() {
  if (!ipChatTrips.has(ipItem.id)) ipChatTrips.set(ipItem.id, { messages: [], open: false });
  return ipChatTrips.get(ipItem.id);
}

// The bar belongs to the conversation while an itinerary is open on screen
function ipChatActive() {
  return !!ipItem && /^#itinerary\//.test(window.location.hash) && !!itinGet(ipItem.id);
}

const ipChatInput = () => document.querySelector('.helper-float input');

// Called by helper.js when something is typed in the bar: null when the bar is not the conversation's, true when the message was
// sent, false when it has to wait for the answer to the last one (the text stays in the bar).
function helperTakeover(text) {
  if (!ipChatActive()) return null;
  if (ipChatBusy) return false;
  ipChatSend(text);
  return true;
}

function ipChatPanel() {
  if (ipChatUi && ipChatUi.panel.isConnected) return ipChatUi;
  const host = document.querySelector('.helper-float .helper-bar');
  if (!host) return null;
  const panel = ipNode('section', 'ip-chat');
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Detour AI, about this itinerary');
  const head = ipNode('header', 'ip-chat-head');
  const fresh = ipNode('button', 'ip-textbtn', 'New chat');
  fresh.type = 'button';
  fresh.addEventListener('click', () => { ipChatState().messages = []; ipChatRender(); });
  const close = ipNode('button', 'ip-chat-close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close the conversation');
  close.appendChild(ipIcon('close'));
  close.addEventListener('click', () => { ipChatState().open = false; ipChatRender(); });
  head.append(ipIcon('spark'), ipNode('strong', '', 'Detour AI'), ipNode('small', '', 'Nothing changes until you press Apply'), fresh, close);
  const thread = ipNode('div', 'ip-chat-thread');
  thread.setAttribute('role', 'log');
  thread.setAttribute('aria-live', 'polite');
  const chips = ipNode('div', 'ip-chat-chips');
  panel.append(head, thread, chips);
  host.insertBefore(panel, host.firstChild);
  const input = ipChatInput();
  if (input) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && ipChatActive() && ipChatState().open) { ipChatState().open = false; ipChatRender(); }
    });
  }
  ipChatUi = { panel, thread, chips };
  return ipChatUi;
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
  if (ipChatUi) ipChatUi.panel.hidden = true;
}

function ipAskAi() {
  ipChatState().open = true;
  ipChatRender();
  const input = ipChatInput();
  if (input) input.focus();
}

/* ---------- sending ---------- */

// The conversation as the server wants it. A proposal's state goes with it, so the AI knows whether it was applied.
function ipChatForModel(state) {
  const out = [];
  state.messages.forEach((m) => {
    if (m.error) return;
    let text = m.text;
    if (m.role === 'assistant' && m.proposal) text += `\n[Proposal: ${m.proposal.summary.replace(/[.\s]+$/, '')}. ${IP_CHAT_NOTE[m.status] || ''}]`;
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
  state.messages.push({ role: 'user', text: clean });
  state.open = true;
  ipChatBusy = id;
  ipChatRender();
  const day = ipState.day === 'overview' ? null : ipState.day + 1;
  const result = await itinAiAsk(doc, ipChatForModel(state), day);
  ipChatBusy = null;
  if (result.ok) {
    const message = { role: 'assistant', text: result.say || 'Here is what I would change.', suggestions: result.suggestions };
    if (result.proposal) {
      state.messages.forEach((m) => { if (m.status === 'pending') m.status = 'replaced'; });
      Object.assign(message, { proposal: result.proposal, status: 'pending', rev: doc.rev || 0, suggestions: [] });
    }
    state.messages.push(message);
  } else {
    state.messages.push({ role: 'assistant', error: true, text: ipChatProblem(result) });
  }
  if (ipItem && ipItem.id === id) ipChatRender();
}

/* ---------- applying ---------- */

function ipChatRefreshPage(added) {
  ipState.undo = null;
  ipRenderMain();
  ipPaintMedia();
  if (ipState.map) { ipDrawPins(false); ipStartPlacing(); }
  if (added && added.length && ipState.day !== 'overview') ipFlash(added[0]);
}

function ipChatApply(message) {
  const id = ipItem.id;
  const doc = itinGet(id);
  if (!doc || (doc.rev || 0) !== message.rev) { message.status = 'stale'; ipChatRender(); return; }
  const result = itinAiApply(doc, message.proposal.ops);
  if (result.doc === doc) { message.status = 'stale'; ipChatRender(); return; }
  const saved = itinPut(result.doc, ipItem.sample || itinMemory.has(id));
  Object.assign(message, { status: 'applied', before: doc, appliedRev: saved.rev, skipped: result.skipped });
  ipChatRefreshPage(result.added);
  ipChatRender();
}

function ipChatUndo(message) {
  const id = ipItem.id;
  const now = itinGet(id);
  if (now && (now.rev || 0) === message.appliedRev) {
    itinPut({ ...message.before, rev: now.rev }, ipItem.sample || itinMemory.has(id));     // the number only goes up, so nothing old looks current
    message.status = 'undone';
    ipChatRefreshPage();
  }
  ipChatRender();
}

/* ---------- drawing the conversation ---------- */

function ipChatStarters() {
  if (ipState.day === 'overview') return ['Make one day more relaxed', 'Add more food and markets', 'Swap something I do not care for'];
  const n = ipState.day + 1;
  return [`Make day ${n} more relaxed`, 'Add something for the evening', 'A pool afternoon', 'Drop something from this day'];
}

function ipChatIntro() {
  const box = ipNode('div', 'ip-msg is-ai ip-intro');
  box.append(
    ipNode('p', '', 'Tell me what you would like to change, in your own words: "make day 3 calmer", "I do not care for the market". I will ask if I need to know more, then suggest changes for you to apply.'),
    ipNode('small', '', 'Places I add are marked AI. Nobody has checked them, so check that a place is open before you plan around it.'),
  );
  return box;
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
  } else {
    text.textContent = `Rename day ${op.day}`;
    meta.textContent = `"${op.title}"`;
  }
  li.append(text, meta);
  return li;
}

function ipChatProposal(message) {
  const doc = itinGet(ipItem.id);
  const card = ipNode('div', 'ip-proposal');
  card.appendChild(ipNode('h4', '', message.proposal.summary || 'Suggested changes'));
  const list = ipNode('ul', 'ip-ops');
  message.proposal.ops.forEach((op) => list.appendChild(ipChatOp(op, doc)));
  card.appendChild(list);
  const row = ipNode('div', 'ip-proposal-actions');
  const note = (text) => row.appendChild(ipNode('span', 'ip-proposal-note', text));
  if (message.status === 'pending') {
    if (doc && (doc.rev || 0) !== message.rev) {
      note('The itinerary changed since. Ask again for a fresh suggestion.');
    } else {
      const apply = ipNode('button', 'ip-primary is-small', 'Apply changes');
      apply.type = 'button';
      apply.addEventListener('click', () => ipChatApply(message));
      const later = ipNode('button', 'ip-ghost', 'Not now');
      later.type = 'button';
      later.addEventListener('click', () => { message.status = 'declined'; ipChatRender(); });
      row.append(apply, later);
    }
  } else if (message.status === 'applied') {
    note(message.skipped ? `Applied, except ${message.skipped} that no longer fit.` : 'Applied.');
    if (doc && (doc.rev || 0) === message.appliedRev) {
      const undo = ipNode('button', 'ip-ghost', 'Undo');
      undo.type = 'button';
      undo.addEventListener('click', () => ipChatUndo(message));
      row.appendChild(undo);
    }
  } else {
    note({ declined: 'Not applied.', undone: 'Applied, then undone.', stale: 'Could not be applied: the itinerary changed.', replaced: 'Replaced by a newer suggestion.' }[message.status] || '');
  }
  card.appendChild(row);
  return card;
}

function ipChatRender() {
  const ui = ipChatPanel();
  if (!ui || !ipItem) return;
  const state = ipChatState();
  const show = ipChatActive() && state.open;
  ui.panel.hidden = !show;
  if (!show) return;
  ui.thread.replaceChildren();
  if (!state.messages.length) ui.thread.appendChild(ipChatIntro());
  state.messages.forEach((m) => {
    ui.thread.appendChild(ipNode('div', `ip-msg ${m.role === 'user' ? 'is-user' : 'is-ai'}${m.error ? ' is-error' : ''}`, m.text));
    if (m.proposal) ui.thread.appendChild(ipChatProposal(m));
  });
  const waiting = ipChatBusy === ipItem.id;
  if (waiting) {
    const dots = ipNode('div', 'ip-msg is-ai ip-thinking', 'Thinking…');
    dots.setAttribute('role', 'status');
    ui.thread.appendChild(dots);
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
