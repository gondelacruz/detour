/* The helper on every screen: a see-through "AI" bubble above a bar. What is typed goes to the server's model
   (POST /api/assistant), which answers a short travel question and may offer ONE button that opens a screen: Book flights
   with a place filled in, or another screen. Nothing happens until the person presses the button, and the place on a button
   is looked up in Detour's own places first (so it can only be a place Detour knows). The model's words are shown as text,
   never as markup. Plan my trip uses createReply for its own bubble (plan.js); every other screen uses bindHelperBar. */

// What a button can do: the screen it opens and, for two of them, the field its place goes into.
const HELPER_ACTIONS = {
  book_flights: { hash: 'plan/flights', open: 'Open Book flights', to: 'Book flights to', field: 'to-input' },
  find_layover: { hash: 'plan/layover', open: 'Open Find me a layover', to: 'Find a layover to', field: 'lay-dest' },
  plan_trip: { hash: 'plan/plan-my-trip', open: 'Open Plan my trip' },
  find_destinations: { hash: 'plan/destinations', open: 'Open Find destinations' },
  meet_halfway: { hash: 'plan/meet', open: 'Open Meet half way' },
  visa_map: { hash: 'plan/visa', open: 'Open the Visa map' },
  dashboard: { hash: 'plan/dashboard', open: 'Open the Dashboard' },
};

const REPLY_HTML =
  '<div class="ai-reply-head">' +
  '<svg class="ai-reply-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z"/></svg>' +
  '<span>AI</span>' +
  '<button class="ai-reply-close" type="button" aria-label="Close the answer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>' +
  '</div><p class="ai-reply-text"></p><div class="ai-reply-actions"></div>';

// A place the helper named: one Detour has (a city of the list, or one found earlier), else the best match of the server's
// airport search; null when there is none.
async function helperPlace(name) {
  const known = cityNamed(name) || findPlaceIn(name);
  if (known) return known;
  const found = await searchPlaces(name);
  return found.length ? rememberPlace(found[0]) : null;
}

// What a button will say and do, or null when the page does not know that kind of button.
async function describeAction(action) {
  const spec = action && HELPER_ACTIONS[action.type];
  if (!spec) return null;
  const place = spec.field && action.place ? await helperPlace(action.place) : null;
  return { spec, place, label: place ? `${spec.to} ${place.name}` : spec.open };
}

function runAction({ spec, place }) {
  go(spec.hash);
  if (place && spec.field) {
    const input = document.getElementById(spec.field);
    if (input) input.value = place.name;
  }
}

// The bubble on an element made from REPLY_HTML. show(text, { thinking, action }) and hide(). A button appears once its place has
// been looked up, and only if the bubble still shows the same answer by then.
function createReply(root, onClose) {
  const textEl = root.querySelector('.ai-reply-text');
  const actionsEl = root.querySelector('.ai-reply-actions');
  let token = 0;

  function hide() {
    token += 1;
    root.hidden = true;
    textEl.textContent = '';
    actionsEl.replaceChildren();
    root.classList.remove('is-thinking');
  }

  async function offer(action, mine) {
    const found = await describeAction(action);
    if (!found || mine !== token) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ai-reply-action';
    button.textContent = found.label;
    button.addEventListener('click', () => {
      runAction(found);
      hide();
    });
    actionsEl.append(button);
  }

  function show(message, options = {}) {
    token += 1;
    const mine = token;
    textEl.textContent = message;
    actionsEl.replaceChildren();
    root.classList.toggle('is-thinking', !!options.thinking);
    root.hidden = false;
    if (options.action) offer(options.action, mine);
    for (const spec of options.buttons || []) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ai-reply-action';
      button.textContent = spec.label;
      button.addEventListener('click', () => { hide(); spec.run(); });
      actionsEl.append(button);
    }
  }

  root.querySelector('.ai-reply-close').addEventListener('click', () => {
    hide();
    if (onClose) onClose();
  });
  return { show, hide, root };
}

/* A trip the person tells about (theirs, or friends coming to stay): { kind, place, from, to, who } from the server. The bubble asks whether to put it in the calendar (a saved trip with
   those dates) and, with the first button, to write the itinerary too. */
function helperVisitQuestion(visit) {
  const who = (visit.who || []).join(' and ');
  const news = who ? `${who} ${visit.who.length > 1 ? 'are' : 'is'} coming to ${visit.place}. ` : `Your trip to ${visit.place} is ${visit.from} to ${visit.to}. `;
  return `${news}Should I add it to your calendar and plan an itinerary?`;
}

function helperVisitButtons(visit) {
  return [
    { label: 'Add to calendar and plan itinerary', run: () => helperVisitSave(visit, true) },
    { label: 'Calendar only', run: () => helperVisitSave(visit, false) },
  ];
}

async function helperVisitSave(visit, plan) {
  const place = await helperPlace(visit.place);
  const days = Math.round((new Date(`${visit.to}T12:00:00`) - new Date(`${visit.from}T12:00:00`)) / 86400000);
  const stop = place ? { name: place.name, country: place.country, wiki: place.wiki, lat: place.lat, lon: place.lon } : { name: visit.place };
  const trip = saveIdeaTrip({ stops: [stop], nights: Math.max(1, days), dates: { from: visit.from, to: visit.to } });
  if (!trip) return;
  helperChat.turns = [];               // done: the next thing typed starts a new conversation
  go(plan ? `itinerary/${encodeURIComponent(trip.id)}` : 'review/trips');
  if (!plan) return;
  for (let i = 0; i < 40; i += 1) {       // the itinerary page draws a moment after the address changes
    if (typeof ipItem !== 'undefined' && ipItem && ipItem.id === trip.id && typeof ipCreate === 'function') { ipCreate(); return; }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// What to say when the helper cannot answer.
function helperProblem(result) {
  if (result.code === 'not_configured') return 'The helper is not switched on for this site yet.';
  if (result.code === 'rate' || result.code === 'budget') return result.message || 'The helper is busy. Try again later.';
  return 'I could not reach the helper just now. Try again in a moment.';
}

/* The text box of a bar grows with what is typed (up to six lines) and the bar grows with it, upwards on the floating bar, so the whole
   message stays in view. Enter sends it; Shift+Enter starts a new line (and Enter while an input method is composing, as in Chinese, only
   confirms the word). A box that is not a textarea is left alone. */
const HELPER_BOX_LINES = 6;

function helperTextBox(form, box) {
  if (!form || !box || box.tagName !== 'TEXTAREA' || box.dataset.grows) return;
  box.dataset.grows = '1';
  box.rows = 1;
  const grow = () => {
    box.style.height = 'auto';
    if (!box.scrollHeight) return;                       // not on screen (or no layout): the box keeps its natural height
    const style = window.getComputedStyle(box);
    const line = parseFloat(style.lineHeight) || 24;
    const room = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const most = line * HELPER_BOX_LINES + room;
    box.style.height = `${Math.min(box.scrollHeight, most)}px`;
    box.style.overflowY = box.scrollHeight > most ? 'auto' : 'hidden';
  };
  box.addEventListener('input', grow);
  box.addEventListener('focus', grow);
  box.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  });
  form.addEventListener('submit', () => setTimeout(grow, 0));       // what was sent has left the box: back to one line
  form.classList.add('has-textarea');
}

/* The recent conversation on the bars (every screen shares it, so a question asked on one screen can be answered on the next):
   [{ role, text }], oldest first. It starts again after HELPER_FORGET of quiet, or once a trip it was about is saved. */
const HELPER_FORGET = 30 * 60 * 1000;
const helperChat = { turns: [], at: 0 };

function helperRecent() {
  if (Date.now() - helperChat.at > HELPER_FORGET) helperChat.turns = [];
  return helperChat.turns.slice(-12);
}

function helperRemember(asked, said) {
  helperRecent();
  helperChat.turns.push({ role: 'user', text: asked.slice(0, 300) }, { role: 'assistant', text: String(said || '').slice(0, 300) });
  helperChat.turns = helperChat.turns.slice(-12);
  helperChat.at = Date.now();
}

/* Makes a bar ask the helper. `screen` is the screen's id (or a function that gives it), `facts` an optional function that
   gives a short line about what is on the form. The bubble floats just above the bar. */
function bindHelperBar(form, input, screen, facts) {
  const screenOf = typeof screen === 'function' ? screen : () => screen;
  helperTextBox(form, input);
  const wrap = document.createElement('div');
  wrap.className = 'helper-bar';
  form.parentNode.insertBefore(wrap, form);
  const root = document.createElement('div');
  root.className = 'ai-reply';
  root.hidden = true;
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.innerHTML = REPLY_HTML;
  wrap.append(root, form);
  const bubble = createReply(root, () => input.focus());
  let busy = false;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    // the AI planner is a conversation of its own: the usual bar at the bottom is where it is typed
    if (screenOf() === 'ai-planner' && typeof plannerTake === 'function') {
      if (plannerTake(text)) { input.value = ''; bubble.hide(); }
      return;
    }
    // an itinerary on screen takes the bar for its own conversation (workspace-chat.js): true sent, false wait, null not its bar
    const taken = typeof helperTakeover === 'function' ? helperTakeover(text) : null;
    if (taken !== null) {
      if (taken) { input.value = ''; bubble.hide(); }
      return;
    }
    input.value = '';
    const asked = screenOf();
    busy = true;
    bubble.show('Thinking…', { thinking: true });
    // Explore the map answers on the map itself: countries marked in blue, and the dates set to the month asked about
    const onMap = asked === 'visa' && typeof exploreAsk === 'function';
    const onDash = asked === 'dashboard' && typeof dashAsk === 'function';     // the dashboard: a request for a card adds it
    const onTrack = asked === 'tracker' && typeof trackAsk === 'function';     // the flight tracker: sets up or changes a watch
    if (onMap || onDash || onTrack) {
      const said = await (onMap ? exploreAsk(text) : onDash ? dashAsk(text) : trackAsk(text));
      busy = false;
      if (screenOf() !== asked) return;
      if (said) { bubble.show(said); return; }
      busy = true;
    }
    const result = await askAssistant(asked, text, facts ? facts() : '', '', helperRecent());
    busy = false;
    if (result.ok) helperRemember(text, result.visit ? helperVisitQuestion(result.visit) : result.say);
    if (screenOf() !== asked) return;                    // the person moved to another screen while it thought
    if (!result.ok) bubble.show(helperProblem(result));
    else if (result.visit) bubble.show(helperVisitQuestion(result.visit), { buttons: helperVisitButtons(result.visit) });
    else bubble.show(result.say || 'I did not understand that. Try different words.', { action: result.action });
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') bubble.hide();
  });
  window.addEventListener('hashchange', () => bubble.hide());
  return bubble;
}

// The screen the address shows, as the server knows it: dashboard, flights, destinations, layover, meet, visa, trips,
// itineraries, tracker, account, book or home (plan-my-trip has its own questions).
function helperScreen() {
  const [key, sub] = window.location.hash.replace('#', '').split('/');
  if (key === 'plan') return PLAN_TOOLS.includes(sub) ? sub : 'plan-my-trip';
  if (key === 'review') return REVIEW_ITEMS.includes(sub) ? sub : 'trips';
  if (key === 'itinerary') return 'itineraries';
  if (key === 'account' || key === 'book') return key;
  return 'home';
}

// These screens have a bar of their own; every other screen gets one floating at the bottom.
const HELPER_OWN_BAR = ['plan-my-trip', 'flights', 'destinations', 'layover', 'meet', 'visa'];

/* Where the floating bar goes: the same width as Plan my trip's bar, the page's content box less the same side margin
   (CSS: --bar-inset, clamp(16px, 4vw, 48px)). rect is the page's box; null when the page has no size yet (then CSS decides). */
function helperFloatBox(rect, viewportWidth) {
  if (!rect || !(rect.width > 0) || !(viewportWidth > 0)) return null;
  const inset = Math.min(48, Math.max(16, viewportWidth * 0.04));
  const left = Math.round(rect.left + inset);
  const right = Math.round(viewportWidth - rect.right + inset);
  if (left < 0 || right < 0 || viewportWidth - left - right < 200) return null;
  return { left, right };
}

function startGlobalHelper() {
  const dock = document.createElement('div');
  dock.className = 'helper-float';
  dock.hidden = true;
  dock.innerHTML =
    '<form class="ai-bar" autocomplete="off">' +
    '<textarea rows="1" placeholder="Ask anything about your trip" aria-label="Ask the AI" autocomplete="off"></textarea>' +
    '<button class="ai-send" type="submit" aria-label="Send"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>' +
    '</form>';
  document.body.append(dock);
  bindHelperBar(dock.querySelector('form'), dock.querySelector('textarea'), helperScreen);

  // Lines up with the page's panel (beside the side menu, wherever it is) so the bar is as wide as the one in Plan my trip
  function place() {
    if (dock.hidden) return;
    const view = document.querySelector('[data-view]:not([hidden])');
    const area = view && (view.querySelector('.panel') || view);
    const box = area ? helperFloatBox(area.getBoundingClientRect(), document.documentElement.clientWidth) : null;
    dock.style.left = box ? `${box.left}px` : '';
    dock.style.right = box ? `${box.right}px` : '';
    placePrivacyLink();
  }

  function refresh() {
    const own = HELPER_OWN_BAR.includes(helperScreen());
    dock.hidden = own;
    document.body.classList.toggle('has-helper-float', !own);
    place();
  }
  window.addEventListener('hashchange', refresh);
  window.addEventListener('resize', place);
  if (typeof ipChatEnter === 'function' && typeof ipItem !== 'undefined' && ipItem) ipChatEnter();    // the page opened before this bar existed
  // the side menu folds and opens with a short animation: follow the panel while it moves
  if (typeof ResizeObserver === 'function') {
    const watcher = new ResizeObserver(place);
    document.querySelectorAll('[data-view] .panel, [data-view].page, [data-view].home-intro').forEach((node) => watcher.observe(node));
  }
  refresh();
}

/* On a laptop's home page the privacy link sits just under the AI bar, starting on the same line as its
   "Ask anything about your trip" text. */
function placePrivacyLink() {
  const foot = document.querySelector('.site-foot');
  if (!foot) return;
  const wide = window.matchMedia('(min-width: 901px) and (min-height: 561px)').matches;
  const box = wide && document.body.dataset.screen === 'home'
    && [...document.querySelectorAll('.ai-bar textarea, .ai-bar input')].find((b) => b.offsetParent);
  if (!box || !box.offsetParent) {
    foot.style.left = '';
    return;
  }
  const rect = box.getBoundingClientRect();
  foot.style.left = `${Math.round(rect.left + parseFloat(getComputedStyle(box).paddingLeft || 0))}px`;
}
window.addEventListener('resize', placePrivacyLink);
window.addEventListener('hashchange', () => setTimeout(placePrivacyLink, 60));
window.addEventListener('load', placePrivacyLink);
setTimeout(placePrivacyLink, 300);
