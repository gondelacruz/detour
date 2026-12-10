/* Plan my trip: a chat asks about the trip, each passenger gets a row for their name,
   passports and starting city, then trips come up one at a time to swipe. The text box at
   the bottom always works, so the options are never the only way to answer. Liked trips
   are kept in this browser. */

// Liked trips last only for the current plan; they are not stored between visits.
try {
  localStorage.removeItem('detour.liked');
} catch (error) {
  // Storage can be blocked; nothing to clear.
}
const REGIONS = ['Europe', 'Middle East', 'Asia', 'Africa'];
const MAX_TRAVELLERS = 9;

const liked = { list: [] };

/* ---------- chat ---------- */

const planLog = $('plan-log');
const planFacts = $('plan-facts');
const planQ = $('plan-question');
const planBubble = createReply($('plan-reply'), () => planText.focus());   // the bubble above the bar (helper.js)
const planAnswer = $('plan-answer');
const planIntro = $('plan-intro');
const planActions = $('plan-actions');
const planStart = $('plan-start');
const planStartOver = $('plan-start-over');
const planSeeLiked = $('plan-see-liked');
const planResults = $('plan-results');
const planBar = $('plan-bar');
const planComposer = $('plan-composer');
const planText = $('plan-text');
const PLAN_PLACEHOLDER = planText.getAttribute('placeholder') || '';
helperTextBox(planComposer, planText);
const planLiked = $('plan-liked');
const planCompare = $('plan-compare');

const plan = {
  stage: 'dates',
  travellers: [],     // one per passenger: { name, origin: place, nationalities: [country] }
  range: { from: '', to: '' },
  nights: 7,
  dated: false,
  dyn: { on: false, minNights: null, minNightsSet: false, out: dynNewLeg(), back: dynNewLeg() },   // Dynamic dates (the same picker as Book flights)
  countries: 2,
  budget: { style: 'comfortable', max: null, of: 'trip' },   // how the trips are priced and chosen: cheap / comfortable / luxury, and a cap per person
  avoid: [],          // countries the person does not want (said to the AI)
  cheaperFor: '',     // a passenger whose flights should be cheaper (said to the AI)
  place: null,        // a city or country the user named
  region: null,
  countryPick: null,  // the countries picked on the region map, or null
  paxRender: null,    // redraws the passenger rows after a typed answer
  deck: [],
  built: false,       // the trips for these answers exist
  facts: {},          // the decisions so far, for the line under the title
};


// Keeps a message in view when it arrives or is answered.


// A new section starts at the top of the chat; the messages before it stay above.




// What the chat bar says back (the helper's answer, a hint after a typed answer): a see-through bubble above the bar.
// The text is set as text, never as markup: the helper's words come from a model.
function botSay(text, thinking = false, action = null) {
  if (!text) {
    hideReply();
    return;
  }
  planBubble.show(text, { thinking, action });
}

function hideReply() {
  planBubble.hide();
}

// The decisions so far, in one line under the title: when, who and where. Only the important ones.
function setFact(key, text) {
  plan.facts[key] = text;
  renderFacts();
}

function renderFacts() {
  const line = ['when', 'who', 'where', 'budget'].map((key) => plan.facts[key]).filter(Boolean).join(' · ');
  planFacts.textContent = line;
  planFacts.hidden = !line;
}

function closeCurrent() {
  planAnswer.replaceChildren();
  hideReply();
}

// One question at a time: the question sits in the middle and its answers beneath it.
function ask(prompt, build) {
  closeCurrent();
  planQ.textContent = prompt;
  if (build) planAnswer.appendChild(build());
}

const OPTION_ICONS = {
  calendar: '<path d="M4 6h16v14H4zM4 10h16M9 3v4M15 3v4"/>',
  compass: '<circle cx="12" cy="12" r="8"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  moon: '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/>',
  sparkle: '<path d="M12 4l1.8 4.7L18.5 10.5l-4.7 1.8L12 17l-1.8-4.7L5.5 10.5l4.7-1.8z"/>',
  pin: '<path d="M12 21s6-5.4 6-10.5a6 6 0 1 0-12 0C6 15.6 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.2"/>',
};

function iconFor(label) {
  const t = label.toLowerCase();
  if (t.startsWith('yes')) return 'calendar';
  if (t.startsWith('not yet')) return 'compass';
  if (/weekend|week/.test(t)) return 'moon';
  if (/surprise/.test(t)) return 'sparkle';
  if (/region|east|europe|africa|asia|any/.test(t)) return 'globe';
  return 'pin';
}

// The answers to a question, as large tiles with a small picture each.
function optionRow(labels, onPick) {
  const row = el('div');
  row.className = 'opt-row opt-tiles';
  labels.forEach((label) => {
    const button = el('button');
    button.type = 'button';
    button.className = 'opt opt-tile';
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${OPTION_ICONS[iconFor(label)]}</svg>`;
    button.append(el('span', label));
    button.addEventListener('click', () => onPick(label));
    row.appendChild(button);
  });
  return row;
}






// Asks a question. A question starts a new section, so it moves to the top of the chat.




// Matches typed text to a city or country: an exact name, or one unique partial match.
function matchPlace(text) {
  const q = text.trim().toLowerCase();
  if (!q) return null;
  const exact = findPlaceIn(q);
  if (exact) return exact;
  const hits = PLACES.filter((p) => p.name.toLowerCase().includes(q));
  return hits.length === 1 ? hits[0] : null;
}

function matchCountry(text) {
  const q = text.trim().toLowerCase();
  if (!q) return null;
  const exact = COUNTRIES.find((c) => c.name.toLowerCase() === q);
  if (exact) return exact;
  const hits = COUNTRIES.filter((c) => c.name.toLowerCase().includes(q));
  return hits.length === 1 ? hits[0] : null;
}

// Small tiles with just a number, for a choice that needs no words
function numberRow(numbers, onPick, onSurprise = null) {
  const row = el('div');
  row.className = 'opt-row opt-nums';
  numbers.forEach((n) => {
    const button = el('button', String(n));
    button.type = 'button';
    button.className = 'opt-num';
    button.setAttribute('aria-label', `${n} ${n === 1 ? 'country' : 'countries'}`);
    button.addEventListener('click', () => onPick(n));
    row.appendChild(button);
  });
  if (onSurprise) {
    const surprise = el('button', 'Surprise me');
    surprise.type = 'button';
    surprise.className = 'opt-num opt-surprise';
    surprise.addEventListener('click', onSurprise);
    row.appendChild(surprise);
  }
  return row;
}

/* ---------- passengers: name, passports and starting city, one row each ---------- */

function passportSummary(traveller) {
  return traveller.nationalities.length ? traveller.nationalities.map((c) => c.name).join(', ') : 'Add passports';
}

function renumber(list = plan.travellers) {
  list.forEach((t, i) => {
    if (/^Passenger \d+$/.test(t.name)) t.name = `Passenger ${i + 1}`;
  });
}


// A short list of the saved travellers under a button; a tap on one fills the passenger in
let knownBox = null;
function openKnownTravellers(anchor, people, onPick) {
  if (knownBox) knownBox.remove();
  const box = el('div');
  box.className = 'pax-suggest pax-known-list';
  const head = el('p', 'Your travellers');
  head.className = 'pax-suggest-head';
  box.appendChild(head);
  if (!people.length) {
    const none = el('p', 'No saved travellers yet. Add them under Account.');
    none.className = 'pax-suggest-head';
    box.appendChild(none);
  }
  people.forEach((t) => {
    const row = el('button');
    row.type = 'button';
    const text = el('span');
    text.className = 'pax-suggest-text';
    const detail = [t.nationalities.map((c) => c.name).join(', ') || 'No passport saved', t.origin ? `lives in ${t.origin.name}` : ''].filter(Boolean).join(' · ');
    text.append(el('strong', t.you ? `${t.name} (you)` : t.name), el('small', detail));
    row.append(avatarFor(t.name, t.tone, 'sm'), text);
    row.addEventListener('click', () => {
      box.remove();
      knownBox = null;
      onPick({ name: t.name, nationalities: t.nationalities.slice(), origin: t.origin });
    });
    box.appendChild(row);
  });
  document.body.appendChild(box);
  knownBox = box;
  const r = anchor.getBoundingClientRect();
  box.hidden = false;
  box.style.left = `${Math.max(8, Math.min(r.right - 300, window.innerWidth - 316))}px`;
  box.style.top = `${r.bottom + 8}px`;
  const away = (event) => {
    if (box.contains(event.target)) return;
    box.remove();
    knownBox = null;
    document.removeEventListener('pointerdown', away, true);
  };
  setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
}

function paxRow(traveller, isFirst, onRemove, roster = plan.travellers, onChange = () => {}, placement = 'auto') {
  const item = el('div');
  item.className = 'pax-item';

  const bar = el('div');
  bar.className = 'sbar sbar-pax';

  // Name
  const nameSeg = el('label');
  nameSeg.className = 'sbar-seg';
  const nameLabel = el('span', 'Passenger');
  nameLabel.className = 'sbar-label';
  const nameInput = el('input');
  nameInput.type = 'text';
  nameInput.value = traveller.name;
  nameInput.autocomplete = 'off';
  nameInput.setAttribute('aria-label', 'Passenger name');
  nameInput.addEventListener('input', () => {
    traveller.name = nameInput.value;
    onChange();
  });
  nameInput.addEventListener('blur', () => {
    if (!nameInput.value.trim()) {
      traveller.name = `Passenger ${roster.indexOf(traveller) + 1}`;
      nameInput.value = traveller.name;
    }
  });
  nameSeg.append(nameLabel, nameInput);
  // On a phone the suggestions under the name box close as the keyboard opens: this button lists the saved travellers instead
  const known = el('button');
  known.type = 'button';
  known.className = 'pax-known';
  known.setAttribute('aria-label', 'Pick from your travellers');
  known.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="9" r="3.2"/><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6"/><circle cx="17" cy="9.8" r="2.4"/><path d="M16.5 14.6c2.3.1 3.7 1.4 4.3 3.9"/></svg>';
  known.addEventListener('click', (event) => {
    event.stopPropagation();
    const taken = roster.filter((t) => t !== traveller).map((t) => t.name);
    const people = typeof commonTravellers === 'function' ? commonTravellers().filter((t) => !taken.includes(t.name)) : [];
    openKnownTravellers(known, people, (picked) => {
      traveller.name = picked.name;
      traveller.nationalities = picked.nationalities;
      traveller.origin = picked.origin;
      nameInput.value = picked.name;
      fromInput.value = picked.origin ? picked.origin.name : '';
      renderPass();
      onChange();
    });
  });
  nameSeg.appendChild(known);
  // Saved travellers: picking one fills the name, passports and where they fly from, all still editable
  if (typeof attachTravellerSuggest === 'function') {
    attachTravellerSuggest(nameInput, (picked) => {
      traveller.name = picked.name;
      traveller.nationalities = picked.nationalities;
      traveller.origin = picked.origin;
      nameInput.value = picked.name;
      fromInput.value = picked.origin ? picked.origin.name : '';
      renderPass();
      onChange();
    }, () => roster.filter((t) => t !== traveller).map((t) => t.name));
  }

  // Passports: the button opens a panel under this row
  const passSeg = el('div');
  passSeg.className = 'sbar-seg';
  const passLabel = el('span', 'Passports');
  passLabel.className = 'sbar-label';
  const passBtn = el('button');
  passBtn.type = 'button';
  passBtn.className = 'sbar-trigger';
  passBtn.setAttribute('aria-expanded', 'false');
  const passValue = el('span');
  passValue.className = 'sbar-value';
  passBtn.appendChild(passValue);
  passSeg.append(passLabel, passBtn);

  const panel = el('div');
  panel.className = 'pax-panel';
  panel.hidden = true;
  const search = el('input');
  search.type = 'search';
  search.className = 'flag-search';
  search.placeholder = 'Search a country';
  search.setAttribute('aria-label', 'Search countries');
  const list = el('div');
  list.className = 'pax-countries';
  const foot = el('div');
  foot.className = 'pax-panel-foot';
  const count = el('span');
  count.className = 'sbar-label';
  foot.append(count);
  panel.append(search, list, foot);

  function renderPass() {
    // the words for the wide rows; a flag (and "+2" for more) for the one-line cards of Plan my trip
    const words = el('span', passportSummary(traveller));
    words.className = 'pass-text';
    const flags = el('span');
    flags.className = 'pass-flags';
    const held = traveller.nationalities;
    if (held.length) {
      flags.appendChild(flagImage(held[0].code));
      if (held.length > 1) flags.appendChild(el('b', `+${held.length - 1}`));
      flags.title = passportSummary(traveller);
    } else {
      flags.appendChild(el('em', 'Add'));
    }
    passValue.replaceChildren(words, flags);
    count.textContent = traveller.nationalities.length
      ? `${traveller.nationalities.length} selected`
      : 'Pick every passport this passenger holds';
    const q = search.value.trim().toLowerCase();
    const scroll = list.scrollTop;
    list.replaceChildren();
    COUNTRIES.filter((c) => !q || c.name.toLowerCase().includes(q)).forEach((country) => {
      const on = traveller.nationalities.includes(country);
      const option = el('button');
      option.type = 'button';
      option.className = 'menu-option';
      option.setAttribute('aria-pressed', String(on));
      option.append(flagImage(country.code), el('span', country.name), el('small', on ? '✓' : ''));
      option.addEventListener('click', () => {
        traveller.nationalities = on
          ? traveller.nationalities.filter((c) => c !== country)
          : [...traveller.nationalities, country];
        onChange();
        renderPass();
      });
      list.appendChild(option);
    });
    list.scrollTop = scroll;
  }

  // The panel opens above the passport button, so the page never has to scroll to reach it
  function setPanel(open) {
    panel.hidden = !open;
    passBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      renderPass();
      lift(panel, passSeg, { align: 'left', placement, width: 236 });
    } else {
      drop(panel);
    }
  }
  passBtn.addEventListener('click', () => setPanel(panel.hidden));
  const closeOnOutside = (event) => {
    if (!item.isConnected) {
      document.removeEventListener('click', closeOnOutside);
      return;
    }
    if (!panel.hidden && !passSeg.contains(event.target) && !panel.contains(event.target)) setPanel(false);
  };
  document.addEventListener('click', closeOnOutside);
  search.addEventListener('input', renderPass);

  // Flies from: the same suggestions as the flight search
  const fromSeg = el('div');
  fromSeg.className = 'sbar-seg';
  const fromLabel = el('span', 'Flies from');
  fromLabel.className = 'sbar-label';
  const fromInput = el('input');
  fromInput.type = 'text';
  fromInput.placeholder = 'City or country';
  fromInput.autocomplete = 'off';
  fromInput.setAttribute('aria-label', 'Passenger flies from');
  fromInput.value = traveller.origin ? traveller.origin.name : '';
  const fromMenu = el('div');
  fromMenu.className = 'pop pop-menu align-left';
  fromMenu.hidden = true;
  fromMenu.dataset.placement = placement;
  fromSeg.append(fromLabel, fromInput, fromMenu);
  const fromCombo = setupPlaceCombo(fromSeg, fromInput, fromMenu);
  const syncOrigin = () => {
    traveller.origin = fromCombo.resolve();
    onChange();
  };
  fromInput.addEventListener('input', syncOrigin);
  fromInput.addEventListener('blur', syncOrigin);
  // The place combo opens the suggestions and lifts them above the page (see ui.js)
  fromMenu.addEventListener('click', () => {
    setTimeout(syncOrigin, 0);
  });

  const remove = el('button');
  remove.type = 'button';
  remove.className = 'sbar-remove';
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'Remove passenger');
  remove.addEventListener('click', () => onRemove(traveller));

  bar.append(nameSeg, passSeg, fromSeg, remove);
  item.append(bar, panel);
  renderPass();
  return item;
}

function addPassenger() {
  if (plan.travellers.length >= MAX_TRAVELLERS) {
    botSay(`Up to ${MAX_TRAVELLERS} passengers can be planned together.`);
    return;
  }
  plan.travellers.push({ name: `Passenger ${plan.travellers.length + 1}`, origin: null, nationalities: [] });
  if (plan.paxRender) plan.paxRender();
}

function paxContinue() {
  const missing = plan.travellers.filter((t) => !t.origin);
  if (missing.length) {
    const names = plan.travellers.length === 1 ? 'you' : missing.map((t) => t.name).join(', ');
    botSay(`Add where ${names} ${missing.length === 1 && plan.travellers.length === 1 ? 'fly' : 'flies'} from.`);
    return;
  }
  closeCurrent();
  const count = plan.travellers.length;
  setFact('who', `${count} ${count === 1 ? 'passenger' : 'passengers'}`);
  advance('dest');
}

function paxControl() {
  const box = el('div');
  box.className = 'pax pax-compact';
  const rows = el('div');
  rows.className = 'pax-rows';
  const actions = el('div');
  actions.className = 'opt-row';
  // under the passengers, an empty card with a dashed border makes room for the next one
  const add = el('button');
  add.type = 'button';
  add.className = 'pax-add-card';
  add.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  add.appendChild(el('span', 'Add passenger'));
  const cont = el('button', 'Continue');
  cont.type = 'button';
  cont.className = 'pill solid';

  // The last passenger is cleared rather than removed, so there is always a row to fill in
  function removePassenger(traveller) {
    if (plan.travellers.length === 1) {
      traveller.name = 'Passenger 1';
      traveller.origin = null;
      traveller.nationalities = [];
    } else {
      plan.travellers = plan.travellers.filter((t) => t !== traveller);
      renumber();
    }
    render();
  }

  function render() {
    rows.replaceChildren();
    plan.travellers.forEach((t, i) => rows.appendChild(paxRow(t, i === 0, removePassenger)));
    if (plan.travellers.length < MAX_TRAVELLERS) rows.appendChild(add);
  }

  add.addEventListener('click', () => {
    addPassenger();
    // the new passenger's name is ready to type
    const names = rows.querySelectorAll('.pax-item input[aria-label="Passenger name"]');
    const last = names[names.length - 1];
    if (last) { last.focus(); last.select(); }
  });
  cont.addEventListener('click', paxContinue);
  actions.append(cont);
  box.append(rows, actions);
  plan.paxRender = render;
  render();
  return box;
}

// A passenger list for the map pages: rows with name, passports and origin, and an add button.
// Removing a passenger at the minimum clears their data instead, as on Plan my trip.
function paxEditor(list, { min = 1, max = MAX_TRAVELLERS, onChange = () => {}, placement = 'auto' } = {}) {
  const box = el('div');
  box.className = 'pax';
  const rows = el('div');
  rows.className = 'pax-rows';
  const add = el('button', '+ Add passenger');
  add.type = 'button';
  add.className = 'pill';

  function newPassenger() {
    return { name: `Passenger ${list.length + 1}`, origin: null, nationalities: [] };
  }

  function remove(traveller) {
    if (list.length > min) {
      list.splice(list.indexOf(traveller), 1);
      renumber(list);
    } else {
      traveller.name = `Passenger ${list.indexOf(traveller) + 1}`;
      traveller.origin = null;
      traveller.nationalities = [];
    }
    render();
    onChange();
  }

  function render() {
    dropPopsWithin(rows);
    rows.replaceChildren();
    list.forEach((t, i) => rows.appendChild(paxRow(t, i === 0, remove, list, onChange, placement)));
  }

  add.addEventListener('click', () => {
    if (list.length >= max) return;
    list.push(newPassenger());
    render();
    onChange();
  });

  while (list.length < min) list.push(newPassenger());
  box.append(rows, add);
  render();
  return { node: box, render, remove };
}

/* ---------- the questions ---------- */

function advance(stage) {
  plan.stage = stage;
  renderStage();
}

// On a phone "See liked trips" and "Start over" sit under one settings icon
const planMenuBtn = $('plan-menu-btn');
const planMenu = $('plan-menu');
function setPlanMenu(open) {
  planMenu.hidden = !open;
  planMenuBtn.setAttribute('aria-expanded', String(open));
  if (open) $('plan-menu-liked').hidden = planSeeLiked.hidden;
}
planMenuBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  setPlanMenu(planMenu.hidden);
});
$('plan-menu-liked').addEventListener('click', () => { setPlanMenu(false); planSeeLiked.click(); });
$('plan-menu-over').addEventListener('click', () => { setPlanMenu(false); planStartOver.click(); });
document.addEventListener('click', (event) => {
  if (!planMenu.hidden && !planMenu.contains(event.target)) setPlanMenu(false);
});

function updateSeeLiked() {
  planSeeLiked.textContent = `See liked trips (${liked.list.length})`;
}

// The trip dates are set: a start and an end, or a start with no return date in mind
function finishDates() {
  if (plan.stage !== 'dated') return;
  // Dynamic dates: a window to fly in (or none), the least nights and the days of the week. The trips are priced like a flexible trip.
  if (plan.dyn.on) {
    const window = plan.range.from && plan.range.to ? { from: plan.range.from, to: plan.range.to } : null;
    const nights = plan.dyn.minNightsSet ? plan.dyn.minNights : dynDefaultNights(window || { from: '2000-01-01', to: '2000-01-31' });
    plan.dated = false;
    plan.nights = nights;
    if (!window) plan.range = { from: '', to: '' };
    setFact('when', window ? `Any day, ${shortDate(window.from)} – ${shortDate(window.to)}, ${nights}+ nights` : `Any day, ${nights}+ nights`);
    closeCurrent();
    advance('pax');
    return;
  }
  if (!plan.range.from) return;
  const { from, to } = plan.range;
  plan.dated = true;
  plan.nights = nightsBetween(from, to) || 7;
  setFact('when', to ? `${shortDate(from)} – ${shortDate(to)}` : `From ${shortDate(from)}, no return`);
  closeCurrent();
  advance('pax');
}

// The way back: every stage shown, in order, so the back arrow can return to the one before
const planTrail = [];
let planShown = null;
let planGoingBack = false;
function trackStage(stage) {
  if (stage === planShown) return;
  const seen = planTrail.indexOf(stage);
  if (seen >= 0) planTrail.length = seen;            // back at a stage already passed: what came after it is dropped
  else if (planShown && !planGoingBack) planTrail.push(planShown);
  planShown = stage;
}
function planBack() {
  if (!planTrail.length) return;
  const to = planTrail.pop();
  if (plan.stage === 'results' && to !== 'liked' && to !== 'compare') {
    // back to a question from the cards: the next answer builds a fresh deck
    plan.built = false;
    plan.deck = [];
    plan.buildToken = (plan.buildToken || 0) + 1;
  }
  planGoingBack = true;
  plan.stage = to;
  renderStage();
  planGoingBack = false;
}
window.planBack = planBack;

function renderStage() {
  hideReply();           // an answer belongs to the question it was asked at
  trackStage(plan.stage);
  const panelEl = document.querySelector('[data-tool-panel="plan-my-trip"]');
  if (panelEl) panelEl.dataset.stage = plan.stage;
  // Each stage shows one thing: the intro, one question, the trip cards, the liked trips or the compare table.
  const stage = plan.stage;
  const intro = stage === 'intro';
  const results = stage === 'results';
  const inLiked = stage === 'liked';
  const inCompare = stage === 'compare';
  const asking = !intro && !results && !inLiked && !inCompare;

  planIntro.hidden = !intro;
  planActions.hidden = intro;
  planSeeLiked.hidden = !results;
  updateSeeLiked();
  planLog.hidden = !asking;
  // The trip so far shows in one line under the title
  renderFacts();
  planResults.hidden = !results;
  planLiked.hidden = !inLiked;
  planCompare.hidden = !inCompare;
  planBar.hidden = inCompare;
  // on the start screen the bar is the AI assistant's door, like the AI bar on every other screen
  const hint = intro ? 'Ask anything about your trip' : inLiked ? 'Ask the AI to change a trip, e.g. Tokyo instead of Osaka' : PLAN_PLACEHOLDER;
  planText.dataset.longPlaceholder = hint;           // mobile.js keeps this one on a laptop, and the short one on a phone
  if (!window.matchMedia('(max-width: 760px)').matches) planText.placeholder = hint;

  plan.paxRender = null;

  switch (plan.stage) {
    case 'dates':
      ask('Do you already have dates?', () =>
        optionRow(['Yes, I have dates', 'Not yet, I am flexible'], (label) => {
          closeCurrent();
          if (label.startsWith('Yes')) {
            plan.range = { from: '', to: '' };
            advance('dated');
          } else {
            advance('flex');
          }
        })
      );
      break;

    case 'dated':
      ask('Pick your dates.', () => {
        const wrap = el('div');
        wrap.className = 'dated-box';
        const pane = el('div');
        pane.className = 'pop-cal inline-cal dated-pane';
        const calendarBox = el('div');
        pane.appendChild(calendarBox);
        // Only Done finishes this stage. A start alone means no return date.
        const actions = el('div');
        actions.className = 'dated-actions';
        const back = el('button', 'Back');
        back.type = 'button';
        back.className = 'pill';
        const done = el('button', 'Done');
        done.type = 'button';
        done.className = 'pill solid';
        const ready = () => { done.disabled = !(plan.dyn.on || plan.range.from); };
        ready();
        back.addEventListener('click', () => {
          setFact('when', '');
          advance('dates');
        });
        done.addEventListener('click', () => finishDates());
        // Set dates or Dynamic dates, as on Book flights; the calendar then picks the window
        dynPicker({ pop: pane, calBox: calendarBox, range: plan.range, state: plan.dyn, wrap: pane, inline: true, onChange: ready, close: () => finishDates() });
        makeRangeCalendar(calendarBox, plan.range, ready);
        actions.append(back, done);
        wrap.append(pane, actions);

        return wrap;
      });
      break;

    case 'flex':
      ask('Roughly how long is the trip?', () =>
        optionRow(['A long weekend', 'About a week', 'Two weeks'], (label) => {
          closeCurrent();
          plan.dated = false;
          plan.nights = label === 'A long weekend' ? 3 : label === 'About a week' ? 7 : 14;
          setFact('when', `Flexible, ${label.toLowerCase()}`);
          advance('pax');
        })
      );
      break;

    case 'pax':
      if (!plan.travellers.length) {
        plan.travellers.push({ name: 'Passenger 1', origin: null, nationalities: [] });
      }
      ask('Who is travelling?', () => paxControl());
      break;

    case 'dest':
      ask('Do you have a destination or region in mind?', () =>
        optionRow(['Pick a region', 'No, surprise me'], (label) => {
          closeCurrent();
          if (label === 'Pick a region') advance('region');
          else {
            setFact('where', 'Surprise me');
            advance('countries');
          }
        })
      );
      break;

    case 'region':
      ask('Which region?', () =>
        optionRow(REGIONS.concat(['Any region']), (label) => {
          closeCurrent();
          setFact('where', label);
          plan.region = label === 'Any region' ? null : label;
          advance(plan.region ? 'regionmap' : 'countries');
        })
      );
      break;

    case 'regionmap':
      ask(`Which countries in ${plan.region} do you want to visit?`, () =>
        buildRegionPicker(
          plan.region,
          (picked) => {
            closeCurrent();
            plan.countryPick = picked;
            advance('countries');
          }
        )
      );
      break;

    case 'countries':
      ask('How many countries do you want to visit?', () =>
        numberRow([1, 2, 3, 4, 5, 6], (count) => {
          closeCurrent();
          plan.countries = count;
          advance('budget');
        }, () => {
          closeCurrent();
          plan.countries = 1 + Math.floor(Math.random() * 4);
          advance('budget');
        })
      );
      break;

    case 'budget':
      ask('What is your budget?', () => budgetControl());
      break;

    case 'results':
      if (plan.built) {
        showDeck();
      } else {
        showDeckThinking();
      }
      if (!plan.built && !plan.building) {
        // The prices come from the server, so the deck is built in the background and shown when it is ready.
        plan.building = true;
        let startedOver = false;
        buildDeck()
          .then((done) => {
            if (done) plan.built = true;
            else startedOver = true;
          })
          .catch((error) => console.error('Could not build the trips', error))
          .finally(() => {
            plan.building = false;
            if (plan.stage !== 'results') return;
            if (plan.built) showDeck();
            else if (startedOver) renderStage(); // the plan was reset while this loaded: build the new one
            else {
              const fail = el('div');
              fail.className = 'swipe-end';
              fail.appendChild(el('p', 'The trips could not be put together just now: the prices did not load.'));
              const again = el('button', 'Try again');
              again.type = 'button';
              again.className = 'pill solid';
              again.addEventListener('click', () => renderStage());
              fail.appendChild(again);
              planResults.replaceChildren(fail);
            }
          });
      }
      break;

    case 'liked':
      renderLikedView();
      break;

    case 'compare':
      renderCompare();
      break;

    default:
      break;
  }
}

/* ---------- typed answers (the text box at the bottom) ---------- */

const HELP = {
  dates: 'Type "yes" or "not yet", or pick an option above.',
  dated: 'Pick a start date and an end date. Or pick one date and click outside the calendar if you have no return date yet.',
  flex: 'Pick a length above, or type "weekend", "week" or "two weeks".',
  pax: 'Type a city to set where a passenger flies from, "Spain passport" to add one, "add passenger", or "continue".',
  dest: 'Type a city or country, or pick an option above.',
  region: 'Pick a region above, or type its name.',
  countries: 'Type a number from 1 to 6.',
  budget: 'Pick an option, or type "cheap", "comfortable", "luxury", "max 800" or "flights max 300".',
  regionmap: 'Tap countries on the map, then press Confirm. You can also type "confirm".',
};

const TYPED = {
  dates(t) {
    const q = t.toLowerCase();
    if (/^(yes|i have|have)\b/.test(q)) {
      closeCurrent();
      plan.range = { from: '', to: '' };
      advance('dated');
      return true;
    }
    if (/\b(not yet|flexible|unsure|no)\b/.test(q)) {
      closeCurrent();
      advance('flex');
      return true;
    }
    return false;
  },

  dated() {
    return false;
  },

  flex(t) {
    const q = t.toLowerCase();
    let nights = 0;
    if (/weekend/.test(q)) nights = 3;
    else if (/two weeks|2 weeks|fortnight|14/.test(q)) nights = 14;
    else if (/week|\b7\b/.test(q)) nights = 7;
    if (!nights) return false;
    closeCurrent();
    plan.dated = false;
    plan.nights = nights;
    setFact('when', `Flexible, ${nights} nights`);
    advance('pax');
    return true;
  },

  pax(t) {
    const q = t.toLowerCase().trim();
    if (/^(continue|done|submit|next|that'?s all|that is all)$/.test(q)) {
      paxContinue();
      return true;
    }
    if (/^(add|another|one more|add passenger)\b/.test(q)) {
      addPassenger();
      return true;
    }

    // "Spain passport" or "passports: Spain, Italy" adds passports
    const passport = t.match(/^passports?:?\s+(.+)$/i) || t.match(/^(.+?)\s+passports?$/i);
    if (passport) {
      const found = passport[1].split(/,| and /i).map((p) => matchCountry(p)).filter(Boolean);
      if (!found.length) return false;
      const target = plan.travellers.find((p) => !p.nationalities.length) || plan.travellers[plan.travellers.length - 1];
      found.forEach((c) => {
        if (!target.nationalities.includes(c)) target.nationalities.push(c);
      });
      if (plan.paxRender) plan.paxRender();
      botSay(`Added ${found.map((c) => c.name).join(', ')} as passports for ${target.name}.`);
      return true;
    }

    // A city sets where the first passenger without a starting city flies from
    const place = matchPlace(t);
    const target = plan.travellers.find((p) => !p.origin);
    if (place && target) {
      target.origin = place;
      if (plan.paxRender) plan.paxRender();
      botSay(`${target.name} flies from ${place.name}. Add passports or another passenger, or press Continue.`);
      return true;
    }
    return false;
  },

  dest(t) {
    const q = t.toLowerCase();
    if (/\b(surprise|any|skip|not sure)\b|^no\b/.test(q)) {
      closeCurrent();
      setFact('where', 'Surprise me');
      advance('countries');
      return true;
    }
    if (/region/.test(q)) {
      closeCurrent();
      advance('region');
      return true;
    }
    const place = matchPlace(t);
    if (!place) return false;
    closeCurrent();
    plan.place = place;
    setFact('where', place.name);
    advance('countries');
    return true;
  },

  region(t) {
    const q = t.toLowerCase();
    if (/\bany\b/.test(q)) {
      closeCurrent();
      plan.region = null;
      advance('countries');
      return true;
    }
    const region = REGIONS.find((r) => q.includes(r.toLowerCase()));
    if (!region) return false;
    closeCurrent();
    plan.region = region;
    setFact('where', region);
    advance('regionmap');
    return true;
  },

  regionmap(t) {
    const q = t.toLowerCase();
    if (/\b(confirm|done|yes|continue)\b/.test(q)) {
      if (activePicker) activePicker.confirm();
      return true;
    }
    return false;
  },

  countries(t) {
    if (/\b(surprise|any|you choose|whatever)\b/i.test(t)) {
      closeCurrent();
      plan.countries = 1 + Math.floor(Math.random() * 4);
      advance('budget');
      return true;
    }
    const n = parseInt(t, 10);
    if (!(n >= 1 && n <= 6)) return false;
    closeCurrent();
    plan.countries = n;
    advance('budget');
    return true;
  },

  budget(t) {
    const q = t.toLowerCase();
    const amount = q.replace(/[,.](?=\d{3})/g, '').match(/(\d{2,6})\s*(k\b)?/);
    if (amount) {
      const max = Number(amount[1]) * (amount[2] ? 1000 : 1);
      setBudget({ style: plan.budget.style, max, of: /flight|fly|ticket/.test(q) ? 'flights' : 'trip' });
      return true;
    }
    if (/cheap|budget|backpack|low cost|as little|tight|student/.test(q)) { setBudget({ style: 'cheap', max: null, of: 'trip' }); return true; }
    if (/comfort|mid|normal|middle|average|not too/.test(q)) { setBudget({ style: 'comfortable', max: null, of: 'trip' }); return true; }
    if (/lux|expensive|splurge|treat|fancy|high end|5 star|five star|money is no/.test(q)) { setBudget({ style: 'luxury', max: null, of: 'trip' }); return true; }
    if (/\b(skip|any|whatever|no budget|don.t mind)\b/.test(q)) { setBudget({ style: 'comfortable', max: null, of: 'trip' }); return true; }
    return false;
  },
};

/* ---------- the budget question: a style (how the stays are priced and the trips ordered) or a cap per person ---------- */

const BUDGET_STYLES = [
  ['cheap', 'Cheap', 'Hostels and the lowest fares first', '<circle cx="12" cy="12" r="8.5"/><path d="M14.8 8.6a3.8 3.8 0 1 0 0 6.8M7.5 11h6M7.5 13.2h6"/>'],
  ['comfortable', 'Comfortable', 'Good hotels, sensible prices', '<path d="M3 18V7M3 14h18v4M21 14v-2.5A2.5 2.5 0 0 0 18.5 9H11v5M7 11.5a1.5 1.5 0 1 0 0-.01"/>'],
  ['luxury', 'Treat ourselves', 'The nicest stays, price is secondary', '<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18M9 4l3 16 3-16"/>'],
];
const BUDGET_CAP_ICON = '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="15" cy="7" r="1.9"/><circle cx="9" cy="12" r="1.9"/><circle cx="17" cy="17" r="1.9"/>';
const BUDGET_STAY = { cheap: 0.7, comfortable: 1, luxury: 2.1 };   // a night's stay compared with Detour's usual (mid-range) price

function budgetText(b) {
  if (b.max) return `Up to ${euro(b.max)} per person${b.of === 'flights' ? ' for the flights' : ''}`;
  return (BUDGET_STYLES.find((x) => x[0] === b.style) || BUDGET_STYLES[1])[1];
}

function setBudget(budget) {
  plan.budget = budget;
  setFact('budget', budgetText(budget));
  closeCurrent();
  advance('results');
}

function budgetControl() {
  const box = el('div');
  box.className = 'budget-box';
  const row = el('div');
  row.className = 'opt-row opt-tiles';
  BUDGET_STYLES.forEach(([style, label, note, icon]) => {
    const b = el('button');
    b.type = 'button';
    b.className = 'opt opt-tile budget-tile';
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
    b.append(el('strong', label), el('small', note));
    b.addEventListener('click', () => setBudget({ style, max: null, of: 'trip' }));
    row.appendChild(b);
  });
  const capBtn = el('button');
  capBtn.type = 'button';
  capBtn.className = 'opt opt-tile budget-tile';
  capBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${BUDGET_CAP_ICON}</svg>`;
  capBtn.append(el('strong', 'Set a max budget'), el('small', 'For the whole trip or just the flights'));
  row.appendChild(capBtn);

  const cap = el('div');
  cap.className = 'budget-cap';
  cap.hidden = true;
  const field = el('label');
  field.className = 'budget-amount';
  const sign = el('span', '€');
  const input = el('input');
  input.type = 'number';
  input.inputMode = 'numeric';
  input.min = '50';
  input.step = '50';
  input.placeholder = '800';
  input.setAttribute('aria-label', 'Most you want to spend, per person, in euros');
  field.append(sign, input, el('small', 'per person'));
  const seg = el('div');
  seg.className = 'budget-seg';
  let of = 'trip';
  const segBtns = [['trip', 'Whole trip'], ['flights', 'Flights only']].map(([key, label]) => {
    const b = el('button', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(key === of));
    b.addEventListener('click', () => { of = key; segBtns.forEach((x) => x.setAttribute('aria-pressed', String(x === b))); });
    return b;
  });
  seg.append(...segBtns);
  const go = el('button', 'Continue');
  go.type = 'button';
  go.className = 'pill solid';
  go.disabled = true;
  input.addEventListener('input', () => { go.disabled = !(Number(input.value) >= 50); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !go.disabled) go.click(); });
  go.addEventListener('click', () => setBudget({ style: plan.budget.style || 'comfortable', max: Math.round(Number(input.value)), of }));
  cap.append(field, seg, go);
  capBtn.addEventListener('click', () => {
    cap.hidden = false;
    capBtn.classList.add('is-on');
    input.focus();
  });
  box.append(row, cap);
  return box;
}

// The helper: what a question's typed forms do not understand goes to the server's model, which turns it into one of the
// forms (or answers a short question). The answer goes back through the same handler, so a wrong guess changes nothing.
let helperOn = null;      // null until the server has said whether the helper is set up
let helperBusy = false;

async function askHelper(stage, text) {
  if (helperOn === false || helperBusy) {
    botSay(HELP[stage] || 'Pick one of the options above.');
    return;
  }
  helperBusy = true;
  botSay('Thinking…', true);
  const who = plan.travellers.map((t) => t.name).join(', ');
  const facts = stage === 'results' ? `Passengers: ${who}. ${planFacts.textContent}` : planFacts.textContent;
  const result = await askAssistant(stage, text, facts, plan.region || '');
  helperBusy = false;
  if (plan.stage !== stage) return;                      // the person moved on while it thought
  if (!result.ok) {
    if (result.code === 'not_configured') helperOn = false;
    const why = result.code === 'rate' || result.code === 'budget' ? `${result.message} ` : '';
    botSay(`${why}${HELP[stage] || 'Pick one of the options above.'}`);
    return;
  }
  helperOn = true;
  if (stage === 'results' && result.tune && applyTune(result.tune)) {
    botSay(result.say || 'Looking for different trips.');
    return;
  }
  const handler = TYPED[stage];
  const used = result.answer && handler ? handler(result.answer) : false;
  // the handler may have moved to the next question, which clears the note: the helper's sentence goes under the new one
  botSay(result.say || (used ? '' : HELP[stage] || 'Pick one of the options above.'), false, result.action);
}

// What the helper understood from "not a fan of Egypt, something closer to Asia": the answers change and the trips are made again.
function applyTune(tune) {
  let changed = false;
  if (Array.isArray(tune.avoid_countries) && tune.avoid_countries.length) {
    const names = tune.avoid_countries.map((n) => (matchCountry(n) || { name: n }).name);
    plan.avoid = [...new Set(plan.avoid.concat(names))];
    changed = true;
  }
  if (tune.region && REGIONS.includes(tune.region)) {
    plan.region = tune.region;
    plan.countryPick = null;
    plan.place = null;
    setFact('where', tune.region);
    changed = true;
  }
  if (tune.cheaper_for) {
    const who = plan.travellers.find((t) => t.name.toLowerCase() === String(tune.cheaper_for).toLowerCase());
    if (who) {
      plan.cheaperFor = who.name;
      changed = true;
    }
  }
  if (Number.isInteger(tune.countries) && tune.countries >= 1 && tune.countries <= 6) {
    plan.countries = tune.countries;
    changed = true;
  }
  if (tune.surprise) {
    plan.countries = 1 + Math.floor(Math.random() * 4);
    changed = true;
  }
  if (!changed) return false;
  plan.built = false;
  plan.deck = [];
  planResults.replaceChildren();
  renderStage();                                         // builds the new trips and shows them
  return true;
}

function typed(text) {
  const t = text.trim();
  if (!t) return;
  hideReply();                                           // an older answer is not left hanging over a new question

  // On the liked trips the bar is the AI's: it gets the liked trips with the question, to change one or choose between them
  if (plan.stage === 'liked') {
    const list = liked.list.concat(savedStore.list.filter((x) => !liked.list.includes(x))).slice(0, 4);
    launchPlanAi(list.length ? `${t}\n\nMy liked trips: ${list.map((trip, i) => `${i + 1}) ${tripWords(trip)}`).join('; ')}.` : t);
    return;
  }

  if (plan.stage === 'results') {
    if (/\b(start|again|restart|change)\b/i.test(t)) {
      startPlan();
      return;
    }
    askHelper('results', t);                             // "not a fan of Egypt", "cheaper for Natalie": the helper turns it into a change
    return;
  }

  const handler = TYPED[plan.stage];
  const used = handler ? handler(t) : false;
  if (!used) askHelper(plan.stage, t);
}

planText.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') hideReply();
});

// The start screen's bar opens the AI assistant: the two options slide up and away, and the assistant greets the person
let planLaunching = false;
function launchPlanAi(text = '') {
  if (planLaunching) return;
  planLaunching = true;
  planText.blur();
  planIntro.classList.add('is-leaving');
  setTimeout(() => {
    planLaunching = false;
    planIntro.classList.remove('is-leaving');
    planText.value = '';
    if (typeof plannerFresh === 'function') plannerFresh();
    location.hash = '#plan/ai-planner';
    setTimeout(() => {
      if (text && typeof plannerTake === 'function') plannerTake(text);
      else {
        const box = document.querySelector('.helper-float textarea');
        if (box) box.focus();
      }
    }, 150);
  }, 450);
}

planText.addEventListener('focus', () => {
  if (plan.stage === 'intro') launchPlanAi();
});

planComposer.addEventListener('submit', (event) => {
  event.preventDefault();
  const text = planText.value;
  if (plan.stage === 'intro') {
    if (text.trim()) launchPlanAi(text.trim());
    return;
  }
  planText.value = '';
  typed(text);
});

/* ---------- trips ---------- */

function shuffled(list) {
  return list.slice().sort(() => Math.random() - 0.5);
}

/* ---------- routes that make sense ---------- */

const ROUTE_MAX_HOP_KM = 1500;    // the longest leg between two stops of one trip (about a 2 hour flight)
const ROUTE_MAX_SPAN_KM = 2800;   // the furthest apart any two stops of one trip may be
const ROUTE_MIN_FROM_HOME_KM = 250;   // nearer than this to someone's home is not somewhere to fly to
const ROUTE_MIN_REACH = 20;       // a city beyond the hand-picked ones joins multi-stop trips when its airport reaches this many countries

function routeKm(a, b) {
  return kmBetween(a, b);
}

// The stops in the order that travels least: start with the one nearest home, then always the nearest one left
function orderStops(stops, home) {
  if (stops.length < 3 && !(home && Number.isFinite(home.lat))) return stops.slice();
  const left = stops.slice();
  const out = [];
  let at = home && Number.isFinite(home.lat) ? home : left[0];
  while (left.length) {
    left.sort((a, b) => routeKm(at, a) - routeKm(at, b));
    at = left.shift();
    out.push(at);
  }
  return out;
}

// Why a route makes no sense ('' when it does): a leg that is too long, or stops too far apart
function routeProblem(stops) {
  for (let i = 1; i < stops.length; i += 1) {
    const km = routeKm(stops[i - 1], stops[i]);
    if (km > ROUTE_MAX_HOP_KM) return `${stops[i - 1].name} to ${stops[i].name} is ${Math.round(km)} km`;
  }
  for (let i = 0; i < stops.length; i += 1) {
    for (let j = i + 1; j < stops.length; j += 1) {
      if (routeKm(stops[i], stops[j]) > ROUTE_MAX_SPAN_KM) return `${stops[i].name} and ${stops[j].name} are too far apart`;
    }
  }
  return '';
}

/* Up to `count` routes of `size` stops from the pool, each in a different country. A route grows from a starting city by
   adding the nearest city that keeps every leg short; when no city is close enough the route stays shorter (one stop is
   always a route). The anchor (a place the person named) starts every route. */
function sensibleRoutes(pool, size, count, anchor = null, home = null) {
  const routes = [];
  const starts = anchor ? [anchor] : shuffled(pool);
  const tries = anchor ? Math.max(count, 12) : starts.length;
  for (let n = 0; n < tries && routes.length < count; n += 1) {
    const start = starts[n % starts.length];
    const stops = [start];
    const countries = new Set([start.country]);
    while (stops.length < size) {
      const near = pool
        .filter((c) => !stops.includes(c) && !countries.has(c.country))
        .map((c) => ({ c, km: Math.min(...stops.map((s) => routeKm(s, c))) }))
        .filter(({ c, km }) => km <= ROUTE_MAX_HOP_KM && !routeProblem(orderStops(stops.concat(c), home)))
        .sort((a, b) => a.km - b.km);
      if (!near.length) break;
      // a little variety among the nearest few, so two routes from the same start differ
      const pick = near[Math.min(near.length - 1, Math.floor(Math.random() * Math.min(3, near.length)))].c;
      stops.push(pick);
      countries.add(pick.country);
    }
    routes.push(orderStops(stops, home));
  }
  // full-length routes first, the shorter ones (not enough places close together) after
  return routes.sort((a, b) => b.length - a.length);
}

// The server looks at every route again (the distance rules, and the AI when it is set up). Never throws: on any problem the
// trips are kept as they are. Returns the trips it agrees with, each with the reason it gave.
async function reviewRoutes(trips, home) {
  const multi = trips.filter((t) => t.stops.length > 1);
  if (!multi.length) return trips;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const response = await fetch('/api/plan/route-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin: home ? home.name : null, routes: multi.map((t) => t.stops.map((s) => s.name)) }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) return trips;
    const data = await response.json();
    const verdicts = Array.isArray(data.verdicts) ? data.verdicts : [];
    const bad = new Set(multi.filter((t, i) => verdicts[i] && verdicts[i].ok === false).map((t) => t.id));
    multi.forEach((t, i) => { if (verdicts[i] && verdicts[i].reason) t.routeReason = verdicts[i].reason; });
    const kept = trips.filter((t) => !bad.has(t.id));
    return kept.length ? kept : trips;
  } catch (error) {
    return trips;
  }
}

// One leg between two stops, by the same distance model the server uses for an estimated one-way fare
function legFare(a, b) {
  const km = routeKm(a, b);
  if (km < 50) return 0;
  return Math.round((70 + km * 0.09) / 5) * 5;
}

// Each passenger pays their own flights from their own city; the stays are shared.
function makeTrip(travellers, stops, nights, faresBy, stayFares) {
  const per = Math.max(1, Math.round(nights / stops.length));
  const stayFactor = BUDGET_STAY[(plan.budget && plan.budget.style) || 'comfortable'] || 1;
  const stays = stops.reduce((sum, c) => sum + nightlyAllIn(stayFares.get(c.name)) * stayFactor * per, 0);
  // The flights follow the route: home to the first stop, from stop to stop, and from the last stop home
  // (the fare to the last stop stands for the one back from it)
  const first = stops[0];
  const last = stops[stops.length - 1];
  const between = stops.slice(1).reduce((sum, c, i) => sum + legFare(stops[i], c), 0);
  const origins = travellers.map((t) => {
    const fares = faresBy.get(t.origin.name);
    const there = fares.get(first.name).flight;
    const back = stops.length > 1 ? fares.get(last.name).flight : 0;
    return { name: t.origin.name, flights: stops.length > 1 ? Math.round((there + back) / 2 + between) : there };
  });
  const flights = origins.reduce((sum, o) => sum + o.flights, 0);
  // How the flights were priced: a real cached fare for every leg, or at least one estimate
  const legFares = origins.flatMap((o) => [first, last].map((c) => faresBy.get(o.name).get(c.name)));
  const flightBasis = legFares.every((f) => f.kind === 'real' || f.kind === 'via_hub') ? 'cached' : 'estimate';
  const flightsAsOf = legFares.map((f) => f.snapshot_at).filter(Boolean).sort()[0] || null;
  const people = travellers.length;
  const total = flights + stays * people;
  const perPerson = Math.round(total / people);

  let day = 1;
  const days = stops.map((city, i) => {
    const length = i === stops.length - 1 ? nights - per * (stops.length - 1) : per;
    const from = day;
    day += length;
    return { from, to: day - 1, city: { name: city.name, wiki: city.wiki, highlights: city.highlights } };
  });

  const nationalities = [...new Set(travellers.flatMap((t) => t.nationalities.map((c) => c.name)))];

  return {
    id: `${origins.map((o) => o.name).join('-')}-${stops.map((c) => c.name).join('-')}-${Math.random().toString(36).slice(2, 7)}`,
    origin: origins.map((o) => o.name).join(', '),
    origins,
    nationalities,
    // Coordinates are kept so the route view can place each stop on its map.
    stops: stops.map((c) => ({ name: c.name, country: c.country, wiki: c.wiki, lat: c.lat, lon: c.lon })),
    nights,
    dates: plan.dated ? { ...plan.range } : null,
    search: plan.searchMeta,
    travellers: travellers.map((t) => ({ name: t.name, origin: t.origin.name, passports: t.nationalities.map((c) => c.name) })),
    people,
    flights,
    flightBasis,
    flightsAsOf,
    perPerson,
    total,
    days,
  };
}

// Builds the trip cards. Resolves true when the deck is ready, false if the plan was started over meanwhile.
async function buildDeck() {
  const token = (plan.buildToken = (plan.buildToken || 0) + 1);
  const travellers = plan.travellers;
  const origins = [];
  travellers.forEach((t) => {
    if (!origins.some((o) => o.name === t.origin.name)) origins.push(t.origin);
  });
  const loaded = await Promise.all(origins.map((o) => loadFares(o, Math.max(1, plan.nights || 0), plan.range.from || null)));
  if (token !== plan.buildToken) return false;
  const faresBy = new Map(origins.map((o, i) => [o.name, loaded[i].fares]));
  const stayFares = faresBy.get(origins[0].name);
  // A city only makes a trip when every origin has a fare to it (a country origin has none to its own capital).
  const hasFares = (city) => origins.every((o) => faresBy.get(o.name).has(city.name));
  const originNames = origins.map((o) => o.name);
  plan.searchMeta = {
    id: String(Date.now()),
    made: new Date().toISOString(),
    label: `From ${originNames.join(', ')} · ${travellers.length} ${travellers.length === 1 ? 'passenger' : 'passengers'}`,
  };

  const avoid = plan.avoid.map((n) => n.toLowerCase());
  // A trip of several countries needs places close together: the well-connected cities beyond the hand-picked ones
  // (Hanoi, Seoul, Split...) join the choice then, so a region with few hand-picked cities still makes real routes
  if (plan.countries > 1) await loadPool();
  if (token !== plan.buildToken) return false;
  const extra = plan.countries > 1 ? POOL_EXTRA.filter((c) => (c.reach || 0) >= ROUTE_MIN_REACH) : [];
  // a place an hour's drive from someone's home is not a trip (Abu Dhabi from Dubai)
  const tooClose = (c) => origins.some((o) => Number.isFinite(o.lat) && Number.isFinite(c.lat) && routeKm(o, c) < ROUTE_MIN_FROM_HOME_KM);
  let pool = CITIES.concat(extra).filter((c) => !originNames.includes(c.name) && hasFares(c) && !tooClose(c) && !avoid.includes(String(c.country).toLowerCase()));
  let anchor = null;
  if (plan.place) {
    if (plan.place.country) {
      anchor = cityNamed(plan.place.name);
      if (anchor && !hasFares(anchor)) anchor = null;
    } else {
      const inCountry = pool.filter((c) => c.country === plan.place.name);
      if (inCountry.length) pool = inCountry;
    }
  }
  if (plan.countryPick) {
    const picked = pool.filter((c) => plan.countryPick.includes(c.country));
    if (picked.length) pool = picked;
  } else if (plan.region) {
    const inRegion = pool.filter((c) => regionOf(c) === plan.region);
    if (inRegion.length) pool = inRegion;
  }

  // Trips of several stops are built as real routes: the stops are close to each other (no Tokyo + Almaty, no Paris → Bangkok
  // → Morocco), in one sensible order, and each is checked again (by the AI, when it is set up) before it is shown.
  const trips = [];
  const seen = new Set();
  const capped = !!(plan.budget && plan.budget.max);
  const wanted = plan.cheaperFor || capped ? 30 : 8;
  const home = origins[0];
  const routes = sensibleRoutes(pool, plan.countries, wanted * 3, anchor, home);
  for (const stops of routes) {
    if (trips.length >= wanted) break;
    const key = stops.map((c) => c.name).sort().join('|');
    if (!stops.length || seen.has(key)) continue;
    seen.add(key);
    trips.push(makeTrip(travellers, stops, plan.nights, faresBy, stayFares));
  }
  if (plan.countries > 1 && trips.some((t) => t.stops.length < plan.countries)) {
    plan.routeNote = `Some trips have fewer than ${plan.countries} countries: there were not enough places close enough together to make a sensible route.`;
  } else {
    plan.routeNote = '';
  }
  // A second opinion on each route (server: the same distance rules, and the AI when it is set up); a route it rejects is dropped
  const reviewed = await reviewRoutes(trips, home);
  if (token !== plan.buildToken) return false;
  if (reviewed.length) trips.splice(0, trips.length, ...reviewed);

  // "Find something cheaper for Natalie": the trips that cost her the least come first
  if (plan.cheaperFor) {
    const who = travellers.find((t) => t.name.toLowerCase() === plan.cheaperFor.toLowerCase());
    if (who) {
      const hers = (trip) => (trip.origins.find((o) => o.name === who.origin.name) || { flights: trip.flights }).flights;
      trips.sort((a, b) => hers(a) - hers(b));
      trips.length = Math.min(trips.length, 8);
    }
  }

  // The budget: a cap keeps the trips under it (the cheapest few, said so, when none is); cheap puts the lowest prices first
  const budget = plan.budget || {};
  plan.budgetNote = '';
  if (budget.max) {
    const cost = (trip) => (budget.of === 'flights' ? Math.round(trip.flights / trip.people) : trip.perPerson);
    const under = trips.filter((t) => cost(t) <= budget.max);    // in the usual order: the best routes that fit
    if (under.length) {
      trips.splice(0, trips.length, ...under);
    } else {
      trips.sort((a, b) => cost(a) - cost(b));
      plan.budgetNote = `No trip fits ${budgetText(budget).toLowerCase()}: these are the cheapest Detour found.`;
    }
    trips.length = Math.min(trips.length, 8);
  } else if (budget.style === 'cheap') {
    trips.sort((a, b) => a.perPerson - b.perPerson);
  }
  plan.deck = trips;
  return true;
}

/* ---------- swiping ---------- */

function hingeSection(title, node) {
  const section = el('section');
  section.className = 'hinge-section';
  section.appendChild(el('h4', title));
  section.appendChild(node);
  return section;
}

// The pictures of a trip: one per stop, then the route joining the stops with dashed lines
function tripPictures(trip) {
  return trip.stops
    .map((s) => ({ title: placeLabel(s.name), subtitle: s.country, wiki: s.wiki }))
    .concat([{ title: 'Route', subtitle: trip.stops.map((s) => placeLabel(s.name)).join(' → '), route: trip.stops }]);
}

function showTripPictures(trip) {
  const overlay = el('div');
  overlay.className = 'pics-pop';
  const sheet = el('div');
  sheet.className = 'pics-sheet';
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'pics-close';
  close.setAttribute('aria-label', 'Close');
  const album = makeAlbum(tripPictures(trip));
  sheet.append(close, album);
  overlay.appendChild(sheet);
  const shut = () => overlay.remove();
  close.addEventListener('click', shut);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) shut(); });
  document.body.appendChild(overlay);
}

// The route as a heading: each city with its country under it, small
function tripRouteHeading(trip) {
  const h = el('h3');
  h.className = 'tm-route';
  trip.stops.forEach((s, i) => {
    if (i) h.appendChild(el('span', '→')).className = 'tm-arrow';
    const stop = el('span');
    stop.className = 'tm-stop';
    // a name that already ends in its country ("Santo Domingo, Dominican Republic") keeps only the town
    const town = placeLabel(s.name).replace(new RegExp(`,\\s*${String(s.country || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '');
    stop.append(el('span', town), el('small', s.country || ''));
    h.appendChild(stop);
  });
  return h;
}

// A tall card in the middle: pictures on top, and the card scrolls down to the details.
function tripCard(trip) {
  const card = el('article');
  card.className = 'hinge-card';

  const album = makeAlbum(tripPictures(trip));
  album.classList.add('hinge-photos');

  const body = el('div');
  body.className = 'hinge-body';

  // The title and price form the grab area: drag here to swipe
  const grab = el('div');
  grab.className = 'hinge-grab';
  const eyebrow = el('p', `${trip.nights} nights`);
  eyebrow.className = 'hinge-eyebrow';
  const heading = tripRouteHeading(trip);
  const price = el('div');
  price.className = 'liked-price';
  const people = trip.people === 1 ? '1 person' : `${trip.people} people`;
  price.append(flipPrice(trip.perPerson), el('span', `average per person · ${euro(trip.total)} for ${people}`));
  grab.append(eyebrow, heading, price);
  // On a phone the pictures are not on the card: a small icon by the name opens them in a pop-up
  const pics = el('button');
  pics.type = 'button';
  pics.className = 'hinge-pics';
  pics.setAttribute('aria-label', 'See pictures');
  pics.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><circle cx="9" cy="10.5" r="1.6"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/></svg>';
  pics.addEventListener('pointerdown', (event) => event.stopPropagation());
  pics.addEventListener('click', () => showTripPictures(trip));
  grab.appendChild(pics);
  // The itinerary idea, day by day, and the save bookmark beside it, from the top of the card
  const grabRow = el('div');
  grabRow.className = 'save-row hinge-itin';
  grab.appendChild(grabRow);
  if (typeof itineraryButton === 'function') {
    const explore = itineraryButton(() => ({ tripId: trip.id, stops: trip.stops, nights: trip.nights, stopNights: itinStopNights(trip), from: trip.dates && trip.dates.from }));
    explore.classList.add('is-solid');
    grabRow.appendChild(explore);
  }
  const keep = el('button');
  keep.type = 'button';
  keep.className = 'save-btn is-icon hinge-save';
  keep.setAttribute('aria-label', 'Save');
  keep.title = 'Save to My trips or track its prices';
  const paintKeep = () => paintSaveButton(keep, savedStore.list.some((t) => t.id === trip.id), null);
  paintKeep();
  keep.addEventListener('pointerdown', (event) => event.stopPropagation());
  keep.addEventListener('click', (event) => { event.stopPropagation(); planTripSheet(keep, trip, paintKeep); });
  grabRow.appendChild(keep);
  if (typeof deckButton === 'function') {
    const deckWrap = deckButton(() => tripDeckOptions(trip));
    deckWrap.classList.add('hinge-itin');
    grab.appendChild(deckWrap);
  }
  body.appendChild(grab);

  const flights = el('ul');
  flights.className = 'liked-breakdown';
  trip.origins.forEach((o) => flights.appendChild(el('li', `Flights from ${o.name}: ${euro(o.flights)}`)));
  body.appendChild(hingeSection('Flights', flights));

  const days = el('ol');
  days.className = 'liked-days';
  trip.days.forEach((d) => {
    const row = el('li');
    const label = d.from === d.to ? `Day ${d.from}` : `Days ${d.from}–${d.to}`;
    row.append(el('strong', `${label} · ${placeLabel(d.city.name)}`), el('span', d.city.highlights.join(', ')));
    days.appendChild(row);
  });
  body.appendChild(hingeSection('Itinerary', days));

  const { pros, cons } = prosAndCons(trip);
  const columns = el('div');
  columns.className = 'liked-proscons';
  columns.append(prosColumn('Pros', pros, 'is-pro'), prosColumn('Cons', cons, 'is-con'));
  body.appendChild(hingeSection('Pros and cons', columns));

  const visa = el('ul');
  visa.className = 'liked-breakdown';
  const visaLines = trip.nationalities.length
    ? tripVisaLines(trip.travellers ? trip.travellers.map((t) => t.passports) : trip.nationalities, trip.stops.map((s) => s.country))
    : ['Add passports to see visas.'];
  visaLines.forEach((line) => visa.appendChild(el('li', line)));
  body.appendChild(hingeSection('Visas', visa));

  const dates = el(
    'p',
    trip.dates
      ? `${formatDate(trip.dates.from)} to ${formatDate(trip.dates.to)}`
      : 'No dates set.'
  );
  body.appendChild(hingeSection('Dates', dates));

  // On a phone the card opens on the picture with the name over it; the details are below, from a scroll up
  const hero = el('div');
  hero.className = 'hinge-hero-title';
  hero.append(el('p', `${trip.nights} nights`), tripRouteHeading(trip));
  const hint = el('span', 'Scroll for the details');
  hint.className = 'hinge-hero-hint';
  hero.appendChild(hint);
  album.appendChild(hero);
  card.append(album, body);
  return card;
}

// Drag from the handle (the title area) to swipe; the pictures and buttons keep their own presses.
function bindSwipe(card, decide, handle = card) {
  let startX = 0;
  let dx = 0;
  let active = false;

  handle.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    active = true;
    startX = event.clientX;
    dx = 0;
    handle.setPointerCapture(event.pointerId);
    card.classList.add('is-drag');
  });

  handle.addEventListener('pointermove', (event) => {
    if (!active) return;
    dx = event.clientX - startX;
    card.style.transform = `translateX(${dx}px) rotate(${dx / 20}deg)`;
    card.dataset.hint = dx > 60 ? 'like' : dx < -60 ? 'pass' : '';
  });

  function release() {
    if (!active) return;
    active = false;
    card.classList.remove('is-drag');
    if (Math.abs(dx) > 110) {
      fling(card, dx > 0, decide);
    } else {
      card.style.transform = '';
      card.dataset.hint = '';
    }
  }

  handle.addEventListener('pointerup', release);
  handle.addEventListener('pointercancel', release);
}

function swipe(like) {
  const top = planResults.querySelector('.hinge-card.is-top');
  if (top && !top.classList.contains('is-gone')) fling(top, like, decideTop);
}

// While the trips are put together: a note that the AI is at work, with what it is doing, so the page never looks stuck
const DECK_STEPS = ['Looking at places that fit your answers…', 'Checking fares from everyone’s city…', 'Putting stops together into sensible routes…', 'The AI is checking each route…', 'Almost there: pricing the trips…'];
function showDeckThinking() {
  if (planResults.querySelector('.deck-thinking')) return;
  planResults.replaceChildren();
  const box = el('div');
  box.className = 'deck-thinking';
  box.setAttribute('role', 'status');
  const head = el('p');
  head.className = 'deck-thinking-head';
  head.innerHTML = `${SPARKS_ICON}<span>The AI is planning your trips</span>`;
  const step = el('p', DECK_STEPS[0]);
  step.className = 'deck-thinking-step';
  const dots = el('span');
  dots.className = 'deck-thinking-dots';
  dots.innerHTML = '<i></i><i></i><i></i>';
  box.append(head, dots, step);
  planResults.appendChild(box);
  let n = 0;
  const timer = setInterval(() => {
    if (!box.isConnected) { clearInterval(timer); return; }
    n = Math.min(n + 1, DECK_STEPS.length - 1);
    step.textContent = DECK_STEPS[n];
  }, 2200);
}

function showDeck() {
  planResults.replaceChildren();
  updateSeeLiked();

  const count = el('p', plan.deck.length ? `${plan.deck.length} ${plan.deck.length === 1 ? 'trip' : 'trips'} to go` : 'No trips left');
  count.className = 'deck-count';
  if (plan.routeNote && plan.deck.length) count.title = plan.routeNote;
  if (plan.budgetNote && plan.deck.length) count.textContent += ` · ${plan.budgetNote}`;
  planResults.appendChild(count);

  // Every trip seen: straight to the liked ones
  if (!plan.deck.length) { showLiked(); return; }

  const stack = el('div');
  stack.className = 'hinge-stack';
  if (plan.deck[1]) {
    const behind = tripCard(plan.deck[1]);
    behind.classList.add('is-behind');
    stack.appendChild(behind);
  }
  const top = tripCard(plan.deck[0]);
  top.classList.add('is-top');
  stack.appendChild(top);
  bindSwipe(top, decideTop, top.querySelector('.hinge-grab'));
  planResults.appendChild(stack);

  const buttons = el('div');
  buttons.className = 'swipe-actions';
  const no = el('button');
  no.type = 'button';
  no.className = 'swipe-btn no';
  no.setAttribute('aria-label', 'Pass on this trip');
  no.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  no.addEventListener('click', () => swipe(false));
  const yes = el('button');
  yes.type = 'button';
  yes.className = 'swipe-btn yes';
  yes.setAttribute('aria-label', 'Like this trip');
  yes.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
  yes.addEventListener('click', () => swipe(true));
  buttons.append(no, yes);
  stack.appendChild(buttons);                            // the buttons sit in the card's bottom-right corner

}





function fling(card, like, decide) {
  card.classList.add('is-gone');
  card.style.transform = like ? 'translateX(720px) rotate(22deg)' : 'translateX(-720px) rotate(-22deg)';
  setTimeout(() => decide(like), 260);
}



function decideTop(like) {
  const trip = plan.deck.shift();
  if (like && trip) {
    liked.list.unshift(trip);
    }
  showDeck();
}

// Swipe with the arrow keys on the results, but not while typing in a field.
document.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
  if (event.target && event.target.closest && event.target.closest('input, textarea, select')) return;
  const panel = document.querySelector('[data-tool-panel="plan-my-trip"]');
  if (!panel || panel.hidden || plan.stage !== 'results' || !plan.deck.length) return;
  swipe(event.key === 'ArrowRight');
});



/* ---------- liked and saved trips ---------- */

const SAVED_KEY = 'detour.saved';
const MAX_COMPARE = 4;
const BOOKMARK_ICON = '<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4.2L6 20V5a1 1 0 0 1 1-1z"/>';
const SPARKS_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3l1.6 4.9L16.5 9.5l-4.9 1.6L10 16l-1.6-4.9L3.5 9.5l4.9-1.6z"/><path d="M18 14l.8 2.2 2.2.8-2.2.8L18 20l-.8-2.2-2.2-.8 2.2-.8z"/></svg>';
const COMPARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="7" height="15" rx="1.8"/><rect x="13.5" y="4.5" width="7" height="15" rx="1.8"/></svg>';
const CHECK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

// A liked trip in words, as the first message to the AI: places with nights, who flies from where, dates and price
function tripWords(trip) {
  const stops = tripStopsWithNights(trip).map((st) => `${placeLabel(st.name)} (${st.nights} ${st.nights === 1 ? 'night' : 'nights'})`).join(' → ');
  const who = (trip.travellers || []).map((t) => `${t.name} from ${t.origin}`).join(', ') || `from ${trip.origin}`;
  const when = trip.dates && trip.dates.from ? `${trip.dates.from}${trip.dates.to ? ` to ${trip.dates.to}` : ''}` : 'no dates yet';
  return `${stops}, ${who}, ${when}, about ${euro(trip.perPerson)} per person`;
}

// Edit trip / Book this trip: the AI chat opens with the trip as the first message
function tripToAi(trip, kind) {
  const text = kind === 'book' ? `Book this trip: ${tripWords(trip)}.` : `Edit this trip: ${tripWords(trip)}.`;
  launchPlanAi(text);
}

/* A trip made from a screen that is not Plan my trip (the Explore map, an itinerary): kept in My trips in the same shape.
   stops: [{ name, country, wiki, lat, lon, highlights }]; travellers: [{ name, origin: { name }, nationalities: [{ name }] }] (may be empty);
   dates: { from, to } or null. The price is the cached or estimated fares and typical daily costs when the travellers' cities are known. */
function saveIdeaTrip({ stops, nights, travellers = [], dates = null }) {
  const named = stops.filter((c) => c && c.name);
  if (!named.length) return null;
  const who = travellers.filter((t) => t.origin && t.origin.name);
  const id = `idea-${who.map((t) => t.origin.name).join('-')}-${named.map((c) => c.name).join('-')}-${nights}`;
  const found = savedStore.list.find((t) => t.id === id) || findSameTrip({ stops: named, nights, dates });
  if (found) return found;
  const per = Math.max(1, Math.round(nights / named.length));
  const first = named[0];
  const last = named[named.length - 1];
  const fareOf = (origin, city) => (typeof faresFrom === 'function' ? faresFrom(origin).get(city.name) : null);
  const origins = who.map((t) => {
    const there = fareOf(t.origin, first);
    const back = named.length > 1 ? fareOf(t.origin, last) : null;
    const flights = there && Number.isFinite(there.flight) ? Math.round(named.length > 1 && back ? (there.flight + back.flight) / 2 : there.flight) : 0;
    return { name: t.origin.name, flights };
  });
  const stayPerNight = who.length ? named.reduce((sum, c) => { const f = fareOf(who[0].origin, c); return sum + (f ? nightlyAllIn(f) : 0); }, 0) / named.length : 0;
  const people = Math.max(1, who.length);
  const flights = origins.reduce((sum, o) => sum + o.flights, 0);
  const perPerson = Math.round(flights / people + stayPerNight * nights);
  let day = 1;
  const days = named.map((city, i) => {
    const length = i === named.length - 1 ? nights - per * (named.length - 1) : per;
    const entry = { from: day, to: day + Math.max(1, length) - 1, city: { name: city.name, wiki: city.wiki, highlights: city.highlights || [] } };
    day += Math.max(1, length);
    return entry;
  });
  const trip = {
    id,
    origin: [...new Set(origins.map((o) => o.name))].join(', '),
    origins,
    nationalities: [...new Set(who.flatMap((t) => (t.nationalities || []).map((c) => c.name)))],
    stops: named.map((c) => ({ name: c.name, country: c.country, wiki: c.wiki, lat: c.lat, lon: c.lon })),
    nights,
    dates: dates && dates.from ? { ...dates } : null,
    search: { id: String(Date.now()), made: new Date().toISOString(), label: 'Saved from the map' },
    travellers: who.map((t) => ({ name: t.name, origin: t.origin.name, passports: (t.nationalities || []).map((c) => c.name) })),
    people,
    flights,
    flightBasis: 'estimate',
    flightsAsOf: null,
    perPerson,
    total: perPerson * people,
    days,
  };
  savedStore.list.unshift(trip);
  storeSavedTrips(savedStore.list);
  if (typeof bookToast === 'function') {
    bookToast(`Saved ${named.map((c) => placeLabel(c.name)).join(' → ')} in My trips.`, [{ label: 'Open My trips', run: () => { window.location.hash = '#review/trips'; } }]);
  }
  return trip;
}

// "Edit with AI" from a screen that has a trip: the AI chat opens with the trip as the first message
function editTripWithAi({ stops, nights, travellers = [], dates = null }) {
  const names = stops.map((c) => `${placeLabel(c.name)} (${nights} ${nights === 1 ? 'night' : 'nights'})`).join(' → ');
  const who = travellers.filter((t) => t.origin && t.origin.name).map((t) => `${t.name || 'Traveller'} from ${t.origin.name}`).join(', ');
  const when = dates && dates.from ? `${dates.from}${dates.to ? ` to ${dates.to}` : ''}` : 'no dates yet';
  const text = `Edit this trip: ${names}${who ? `, ${who}` : ''}, ${when}.`;
  if (typeof plannerFresh === 'function') plannerFresh();
  location.hash = '#plan/ai-planner';
  setTimeout(() => { if (typeof plannerTake === 'function') plannerTake(text); }, 150);
}

// "Plan a Spain trip with AI" (the Explore map): a new conversation that asks the AI for the whole trip around the country. It
// answers like a travel agent (the route people do, the nights in each city, trains between them), asks for what it is missing,
// then the itinerary, the price and the flights follow in the same chat.
function planCountryWithAi(country) {
  const people = (typeof visaState !== 'undefined' ? visaState.travellers : []).filter((t) => t.origin && t.origin.name);
  const who = people.map((t) => `${t.name || 'a traveller'} from ${t.origin.name}`).join(', ');
  const range = typeof exploreState !== 'undefined' && exploreState.range && exploreState.range.from ? exploreState.range : null;
  const when = range ? ` from ${range.from}${range.to ? ` to ${range.to}` : ''}` : '';
  const text = `Plan me a trip around ${country}${when}${who ? ` (${who})` : ''}: which cities are worth it and in what order, how many nights in each, and how to get between them (trains or buses where they are better than flying). Then help me with the itinerary and the flights.`;
  if (typeof plannerFresh === 'function') plannerFresh();
  location.hash = '#plan/ai-planner';
  let tries = 0;
  const send = () => {
    tries += 1;
    if (typeof plannerTake === 'function' && typeof plannerState !== 'undefined' && plannerState.ui && plannerTake(text)) return;
    if (tries < 40) setTimeout(send, 80);
  };
  setTimeout(send, 120);
}

const TRASH_ICON = '<path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l1 12.2h9l1-12.2"/>';

let pendingBooking = null;   // a liked trip chosen for the booking page

function showLiked() {
  plan.stage = 'liked';
  renderStage();
}

function loadSavedTrips() {
  return readStore(SAVED_KEY, []) || [];
}

/* Two saved trips that are the same trip: the same places in the same order and the same first day (or, without dates, the same
   nights). Saving it again from another screen (the AI bar, the map, the AI planner) reuses the one already kept. */
function sameTrip(a, b) {
  if (!a || !b || !Array.isArray(a.stops) || !Array.isArray(b.stops)) return false;
  const names = (t) => t.stops.map((s) => placeLabel(s.name).toLowerCase()).join('|');
  const from = (t) => (t.dates && t.dates.from ? String(t.dates.from).slice(0, 10) : '');
  if (names(a) !== names(b)) return false;
  return from(a) || from(b) ? from(a) === from(b) : (a.nights || 0) === (b.nights || 0);
}

function findSameTrip(trip) {
  const booked = typeof bookedTrips !== 'undefined' ? bookedTrips : [];
  return savedStore.list.find((t) => sameTrip(t, trip)) || booked.find((t) => sameTrip(t, trip)) || null;
}

function storeSavedTrips(list) {
  writeStore(SAVED_KEY, list);   // also sent to the server when someone is signed in (auth.js)
}

const savedStore = { list: loadSavedTrips() };  // saved trips (the bookmark), kept in My trips
const compareStore = { picked: [] };            // ids of liked trips chosen for the compare screen

function findLiked(id) {
  return liked.list.find((t) => t.id === id);
}

function refreshLikedViews() {
  if (plan.stage === 'compare') renderStage();
  else renderLikedView();
}

// A liked trip moves to the saved section, and back again.
function saveLikedTrip(id) {
  const trip = liked.list.find((t) => t.id === id);     // it stays in the liked list, marked as saved
  if (!trip) return;
  if (!savedStore.list.some((t) => t.id === trip.id)) savedStore.list.unshift(trip);
  storeSavedTrips(savedStore.list);
  refreshLikedViews();
  if (typeof bookToast === 'function') {
    bookToast(`Saved ${trip.stops.map((s) => placeLabel(s.name)).join(' → ')} in My trips.`, [
      { label: 'Open My trips', run: () => { window.location.hash = '#review/trips'; } },
    ]);
  }
}

function unsaveLikedTrip(id) {
  const index = savedStore.list.findIndex((t) => t.id === id);
  if (index < 0) return;
  const [trip] = savedStore.list.splice(index, 1);
  if (!liked.list.some((t) => t.id === trip.id)) liked.list.unshift(trip);
  storeSavedTrips(savedStore.list);
  refreshLikedViews();
}

// The trash icon removes a trip from whichever section it is in.
function removeTrip(id) {
  const from = liked.list.some((t) => t.id === id) ? liked.list : savedStore.list;
  const index = from.findIndex((t) => t.id === id);
  if (index < 0) return;
  from.splice(index, 1);
  storeSavedTrips(savedStore.list);
  compareStore.picked = compareStore.picked.filter((x) => x !== id);
  refreshLikedViews();
}

// The bookmark on a Plan my trip trip: the save pop-up, with Save to My trips (and back) and Track prices
function planTripSheet(anchor, trip, after) {
  openSaveSheet(anchor, {
    after,
    title: saveTripTitle(trip.stops, trip.nights),
    saved: () => savedStore.list.some((t) => t.id === trip.id),
    save: () => {
      if (liked.list.some((t) => t.id === trip.id)) saveLikedTrip(trip.id);
      else if (!savedStore.list.some((t) => t.id === trip.id)) {
        savedStore.list.unshift(trip);
        storeSavedTrips(savedStore.list);
        if (typeof bookToast === 'function') bookToast(`Saved ${saveTripTitle(trip.stops)} in My trips.`, [{ label: 'Open My trips', run: () => { window.location.hash = '#review/trips'; } }]);
      }
    },
    unsave: () => unsaveLikedTrip(trip.id),
    watch: () => savedTripWatch(trip),
  });
}

function planSaveIcon(trip, saved) {
  const b = iconButton(saved ? 'Saved in My trips' : 'Save', BOOKMARK_ICON, saved ? 'is-on' : '', (event) => { event.stopPropagation(); planTripSheet(b, trip); });
  return b;
}

function iconButton(label, path, extra, onClick) {
  const button = el('button');
  button.type = 'button';
  button.className = `tool-icon ${extra}`;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
  button.addEventListener('click', onClick);
  return button;
}

function likedCard(trip, saved) {
  const card = el('article');
  card.className = 'liked-card';

  const tools = el('div');
  tools.className = 'liked-tools';
  tools.append(
    planSaveIcon(trip, saved),
    iconButton('Remove this trip', TRASH_ICON, 'is-bin', () => removeTrip(trip.id))
  );

  const album = makeAlbum(tripPictures(trip));

  const info = el('div');
  info.className = 'liked-info';
  info.appendChild(el('h3', trip.stops.map((s) => placeLabel(s.name)).join(' → ')));

  const route = el('p', `${trip.stops.map((s) => s.country).join(' · ')} · ${trip.nights} nights`);
  route.className = 'liked-meta';
  const from = el('p', `From ${trip.origins.map((o) => o.name).join(', ')}`);
  from.className = 'liked-meta';
  const dates = el(
    'p',
    trip.dates
      ? `${formatDate(trip.dates.from)} to ${formatDate(trip.dates.to)}`
      : 'No dates set.'
  );
  dates.className = 'liked-meta';
  info.append(route, from, dates);

  const price = el('div');
  price.className = 'liked-price';
  const people = trip.people === 1 ? '1 person' : `${trip.people} people`;
  price.append(flipPrice(trip.perPerson), el('span', `average per person · ${euro(trip.total)} for ${people}`));
  info.appendChild(price);

  const breakdown = el('ul');
  breakdown.className = 'liked-breakdown';
  trip.origins.forEach((o) => breakdown.appendChild(el('li', `Flights from ${o.name}: ${euro(o.flights)}`)));
  info.appendChild(breakdown);

  const { pros, cons } = prosAndCons(trip);
  const columns = el('div');
  columns.className = 'liked-proscons';
  columns.append(prosColumn('Pros', pros, 'is-pro'), prosColumn('Cons', cons, 'is-con'));
  info.appendChild(columns);

  const days = el('ol');
  days.className = 'liked-days';
  trip.days.forEach((d) => {
    const row = el('li');
    const label = d.from === d.to ? `Day ${d.from}` : `Days ${d.from}–${d.to}`;
    row.append(el('strong', `${label} · ${placeLabel(d.city.name)}`), el('span', d.city.highlights.join(', ')));
    days.appendChild(row);
  });
  info.appendChild(days);

  const actions = el('div');
  actions.className = 'opt-row liked-actions';
  // Edit trip (with the AI), Plan itinerary, Book this trip: the booking is talked through with the AI too (dates, nights in each place)
  const edit = el('button');
  edit.type = 'button';
  edit.className = 'pill liked-edit';
  edit.innerHTML = `${SPARKS_ICON}<span>Edit trip</span>`;
  edit.addEventListener('click', () => tripToAi(trip, 'edit'));
  // Explore itinerary: the day plan opens as a pop-up here, the way it does everywhere else (no jump to the itineraries page)
  const itin = itineraryButton(() => ({ tripId: trip.id, stops: trip.stops, nights: trip.nights, stopNights: itinStopNights(trip), from: trip.dates && trip.dates.from, travellers: trip.travellers }));
  itin.className = 'pill liked-itin';
  const book = el('button', 'Book this trip');
  book.type = 'button';
  book.className = 'pill solid';
  book.addEventListener('click', () => openBookFlights({ travellers: trip.travellers, stops: trip.stops, range: trip.dates }));
  actions.append(edit, itin, book);

  // Only liked trips can be compared; saved ones wait in their own section
  if (!saved) {
    const on = compareStore.picked.includes(trip.id);
    const pick = el('button');
    pick.type = 'button';
    pick.className = `pill compare-pick${on ? ' is-on' : ''}`;
    pick.setAttribute('aria-pressed', String(on));
    pick.disabled = !on && compareStore.picked.length >= MAX_COMPARE;
    pick.title = pick.disabled ? `Compare up to ${MAX_COMPARE} trips` : 'Pick this trip to compare';
    pick.innerHTML = `${on ? CHECK_ICON : COMPARE_ICON}<span>${on ? 'Comparing' : 'Compare'}</span>`;
    pick.addEventListener('click', () => {
      if (compareStore.picked.includes(trip.id)) compareStore.picked = compareStore.picked.filter((x) => x !== trip.id);
      else compareStore.picked.push(trip.id);
      renderLikedView();
    });
    actions.appendChild(pick);
  }

  info.appendChild(actions);
  card.append(album, info, tools);
  return card;
}

function likedSection(title, list, saved, emptyText) {
  const section = el('section');
  section.className = 'liked-section';
  const head = el('header');
  head.className = 'liked-section-head';
  head.appendChild(el('h3', `${title} (${list.length})`));
  section.appendChild(head);
  if (!list.length) {
    section.appendChild(el('p', emptyText));
    return section;
  }
  const grid = el('div');
  grid.className = 'liked-cards';
  list.forEach((trip) => grid.appendChild(likedCard(trip, saved || savedStore.list.some((t) => t.id === trip.id))));
  section.appendChild(grid);
  return section;
}

function renderLikedView() {
  planLiked.replaceChildren();
  compareStore.picked = compareStore.picked.filter((id) => findLiked(id));

  const top = el('div');
  top.className = 'liked-top';
  const back = el('button', '← Back to trips');
  back.type = 'button';
  back.className = 'pill';
  back.addEventListener('click', () => advance(plan.built ? 'results' : 'dates'));
  const compareBtn = el('button', `Compare (${compareStore.picked.length})`);
  compareBtn.type = 'button';
  compareBtn.className = 'pill solid';
  compareBtn.disabled = compareStore.picked.length < 2;
  compareBtn.addEventListener('click', () => advance('compare'));
  top.append(back, compareBtn);
  planLiked.appendChild(top);

  // The trips liked for this search; a saved one stays here with a filled bookmark and is also in My trips
  planLiked.appendChild(likedSection('Liked', liked.list, false, 'Trips you like for this search wait here. Tick two or more to compare them, or save one (the bookmark) to keep it in My trips.'));
}

// Simple pros and cons, drawn from the numbers in the trip.
function prosAndCons(trip) {
  const pros = [];
  const cons = [];
  const flightShare = trip.flights / (trip.total || 1);

  if (trip.perPerson <= 500) pros.push(`Good value at about ${euro(trip.perPerson)} per person on average`);
  if (trip.perPerson >= 800) cons.push(`Higher cost at about ${euro(trip.perPerson)} per person on average`);

  if (trip.stops.length === 1) pros.push('One destination, so there is time to settle in and see it properly');
  if (trip.stops.length === 2) pros.push('Two cities, a good balance of travel and time in each');
  if (trip.stops.length >= 3) cons.push(`${trip.stops.length} stops means more days spent travelling between cities`);

  if (trip.nights >= 7) pros.push(`${trip.nights} nights leaves time to explore each stop`);
  if (trip.nights <= 3) cons.push(`${trip.nights} nights is short, so there is little time at each stop`);

  if (flightShare > 0.5) cons.push(`Flights make up ${Math.round(flightShare * 100)}% of the cost`);
  if (flightShare <= 0.3) pros.push('Flights are a small share of the cost, so the time on the ground sets the price');

  if (trip.origins.length > 1) {
    const costs = trip.origins.map((o) => o.flights);
    const gap = Math.max(...costs) - Math.min(...costs);
    if (gap > 150) cons.push(`Passengers fly from different cities, and their flights differ by ${euro(gap)}`);
    else pros.push('Passengers fly from different cities, with similar flight costs');
  }

  else cons.push('No passports added, so visa rules cannot be shown');

  if (!pros.length) pros.push('A mix of cities that suits a group trip');
  if (!cons.length) cons.push('Check flight times and baggage rules before booking');
  return { pros, cons };
}

function prosColumn(title, items, cls) {
  const box = el('div');
  box.className = `liked-col ${cls}`;
  box.appendChild(el('h4', title));
  const list = el('ul');
  items.forEach((text) => list.appendChild(el('li', text)));
  box.appendChild(list);
  return box;
}

/* ---------- saved trips (the heart), liked trips grouped by search, and compare ---------- */

// The compare screen: the chosen liked trips side by side, with the best value in each row highlighted.
function renderCompare() {
  planCompare.replaceChildren();
  const trips = compareStore.picked.map(findLiked).filter(Boolean);
  if (trips.length < 2) {
    advance('liked');
    return;
  }

  const top = el('div');
  top.className = 'liked-top';
  const back = el('button', '← Back to liked trips');
  back.type = 'button';
  back.className = 'pill';
  back.addEventListener('click', () => advance('liked'));
  const title = el('h3', `Comparing ${trips.length} trips`);
  title.className = 'liked-count';
  top.append(back, title);
  planCompare.appendChild(top);


  const wrap = el('div');
  wrap.className = 'compare-wrap';
  const grid = el('div');
  grid.className = 'compare-grid';
  grid.style.setProperty('--cols', String(trips.length));

  // Which trips hold the best value: the lowest, or the highest when wantHigh is set.
  const bestOf = (values, wantHigh) => {
    const target = wantHigh ? Math.max(...values) : Math.min(...values);
    const ties = values.filter((v) => v === target).length;
    return values.map((v) => v === target && ties < values.length);
  };

  const row = (label, makeCell, highlight = []) => {
    grid.appendChild(el('div', label)).className = 'compare-label';
    trips.forEach((trip, i) => {
      const cell = el('div');
      cell.className = `compare-cell${highlight[i] ? ' is-best' : ''}`;
      cell.appendChild(makeCell(trip));
      grid.appendChild(cell);
    });
  };
  const text = (fn) => (trip) => {
    const p = el('p', fn(trip));
    p.className = 'compare-value';
    return p;
  };
  // A price in the comparison table, on flip tiles
  const price = (fn) => (trip) => {
    const p = el('p');
    p.className = 'compare-value';
    p.appendChild(flipPrice(fn(trip)));
    return p;
  };
  const list = (items) => {
    const ul = el('ul');
    ul.className = 'compare-list';
    items.forEach((item) => ul.appendChild(el('li', item)));
    return ul;
  };

  row('Trip', (trip) => {
    const box = el('div');
    box.className = 'compare-head';
    const img = el('img');
    img.alt = trip.stops[0].name;
    img.hidden = true;
    loadPhoto(trip.stops[0].wiki).then((src) => {
      if (src) {
        img.src = src;
        img.hidden = false;
      }
    });
    const name = el('h4', trip.stops.map((s) => s.name).join(' → '));
    const actions = el('div');
    actions.className = 'compare-actions';
    const save = el('button');
    save.type = 'button';
    save.className = 'pill compare-save';
    save.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${BOOKMARK_ICON}</svg><span>Save</span>`;
    save.setAttribute('aria-label', 'Save this trip');
    save.addEventListener('click', () => planTripSheet(save, trip));
    const book = el('button', 'Book');
    book.type = 'button';
    book.className = 'pill solid';
    book.addEventListener('click', () => openBookFlights({ travellers: trip.travellers, stops: trip.stops, range: trip.dates }));
    actions.append(save, book);
    box.append(img, name, actions);
    return box;
  });

  const perPerson = trips.map((t) => t.perPerson);
  row('Average per person', price((t) => t.perPerson), bestOf(perPerson, false));
  row('Total for the group', price((t) => t.total), bestOf(trips.map((t) => t.total), false));
  row('Flights', price((t) => t.flights), bestOf(trips.map((t) => t.flights), false));
  row('Stay, food, transport', price((t) => t.total - t.flights), bestOf(trips.map((t) => t.total - t.flights), false));
  row('Nights', text((t) => `${t.nights}`), bestOf(trips.map((t) => t.nights), true));
  const small = window.matchMedia('(max-width: 760px)').matches;     // a phone shows a short table: the head already names the stops
  if (!small) row('Stops', text((t) => t.stops.map((s) => s.name).join(' → ')));
  row('Countries', text((t) => [...new Set(t.stops.map((s) => s.country))].join(' · ')));
  if (!small) row('Flies from', text((t) => t.origins.map((o) => o.name).join(', ')));
  row('Dates', text((t) => (t.dates ? `${formatDate(t.dates.from)} to ${formatDate(t.dates.to)}` : 'No dates set')));
  row('Pros', (t) => list(prosAndCons(t).pros));
  row('Cons', (t) => list(prosAndCons(t).cons));

  wrap.appendChild(grid);
  planCompare.appendChild(wrap);
}

// The flights and stays of a trip as booking links. Flights are grouped by where people fly from.
// One stop is a return flight; several stops are one-way legs (out, between stops, home).
function bookingLegs(trip) {
  const flights = [];
  const stays = [];
  const stops = trip.stops || [];
  if (!stops.length) return { flights, stays };
  const from = trip.dates && trip.dates.from;
  const dayAt = (n) => (from ? toIsoDate(new Date(parseIso(from).getTime() + n * 86400000 + 3600000 * 12)) : null);
  const groups = new Map();
  trip.travellers.forEach((t) => groups.set(t.origin, (groups.get(t.origin) || 0) + 1));
  const withDates = (params) => Object.fromEntries(Object.entries(params).filter(([, v]) => v));

  // Where each stop starts (day number 1 is the first night)
  const startDay = stops.map((_, i) => ((trip.days && trip.days[i] && trip.days[i].from) || 1) - 1);
  const endDay = stops.map((_, i) => (trip.days && trip.days[i] && trip.days[i].to) || trip.nights);

  groups.forEach((adults, origin) => {
    const who = adults > 1 ? `${adults} travellers from ${origin}` : `1 traveller from ${origin}`;
    if (stops.length === 1) {
      flights.push({ label: `${origin} ⇄ ${stops[0].name}, ${who}`, params: withDates({ origin, destination: stops[0].name, depart: dayAt(0), return: dayAt(trip.nights), adults }) });
    } else {
      flights.push({ label: `${origin} → ${stops[0].name}, ${who}`, params: withDates({ origin, destination: stops[0].name, depart: dayAt(0), adults }) });
      flights.push({ label: `${stops[stops.length - 1].name} → ${origin}, ${who}`, params: withDates({ origin: stops[stops.length - 1].name, destination: origin, depart: dayAt(trip.nights), adults }) });
    }
  });
  const everyone = trip.travellers.length || 1;
  for (let i = 0; i + 1 < stops.length; i += 1) {
    flights.push({ label: `${stops[i].name} → ${stops[i + 1].name}, ${everyone} ${everyone > 1 ? 'travellers' : 'traveller'}`, params: withDates({ origin: stops[i].name, destination: stops[i + 1].name, depart: dayAt(endDay[i]), adults: everyone }) });
  }
  stops.forEach((stop, i) => {
    const nights = endDay[i] - startDay[i];
    stays.push({ label: `${stop.name}, ${nights} ${nights === 1 ? 'night' : 'nights'}`, params: withDates({ city: stop.name, checkin: dayAt(startDay[i]), checkout: dayAt(endDay[i]), adults: everyone }) });
  });
  return { flights, stays };
}

// The places of a trip with the nights spent in each (a trip saved from Book flights has no day plan)
function tripStopsWithNights(trip) {
  if (trip.days && trip.days.length === trip.stops.length) {
    return trip.days.map((d) => ({ name: d.city.name, nights: Math.max(0, d.to - d.from + 1) }));
  }
  const per = Math.max(1, Math.round(trip.nights / trip.stops.length));
  return trip.stops.map((s, i) => ({ name: s.name, nights: i === trip.stops.length - 1 ? Math.max(0, trip.nights - per * (trip.stops.length - 1)) : per }));
}

// The booking page for a liked trip (app.js calls this when a trip is chosen to book).
function renderBookTrip(trip) {
  const body = $('book-body');
  const lede = $('book-lede');
  body.replaceChildren();
  lede.hidden = true;

  const card = el('div');
  card.className = 'book-card';

  const route = el('div');
  route.className = 'book-section';
  route.appendChild(el('h3', 'Route'));
  const stops = el('ul');
  stops.className = 'book-stops';
  [...new Set(trip.origins.map((o) => o.name))].forEach((name) => {
    const item = el('li');
    item.appendChild(el('span', `Start from ${name}`));
    stops.appendChild(item);
  });
  trip.stops.forEach((s, i) => {
    const item = el('li');
    item.append(el('span', `${i + 1}. ${s.name}`), el('small', s.country));
    stops.appendChild(item);
  });
  route.appendChild(stops);
  if (typeof deckButton === 'function') route.appendChild(deckButton(() => tripDeckOptions(trip)));
  card.appendChild(route);

  const dates = el('div');
  dates.className = 'book-section';
  dates.appendChild(el('h3', 'Dates'));
  dates.appendChild(
    el(
      'p',
      trip.dates
        ? `${formatDate(trip.dates.from)} to ${formatDate(trip.dates.to)}, ${trip.nights} nights`
        : `No dates set, ${trip.nights} nights.`
    )
  );
  card.appendChild(dates);

  const people = el('div');
  people.className = 'book-section';
  people.appendChild(el('h3', 'Travellers'));
  const list = el('ul');
  list.className = 'book-stops';
  trip.travellers.forEach((t) => {
    const item = el('li');
    item.append(el('span', `${t.name}, from ${t.origin}`), el('small', t.passports.length ? t.passports.join(', ') : 'passports not given'));
    list.appendChild(item);
  });
  people.appendChild(list);
  card.appendChild(people);

  const links = bookingLegs(trip);
  if (links.flights.length || links.stays.length) {
    const book = el('div');
    book.className = 'book-section';
    book.appendChild(el('h3', 'Book it'));
    book.appendChild(el('p', 'These open the booking page of our partners in a new tab, with your places, dates and number of people filled in. Prices there are the final ones, and Detour may earn a small commission at no cost to you.'));
    if (links.flights.length) {
      book.appendChild(el('h4', 'Flights'));
      const flightList = el('ul');
      flightList.className = 'book-links';
      links.flights.forEach((leg) => {
        const item = el('li');
        item.append(el('span', leg.label), bookingButton('Book', 'flight', leg.params));
        flightList.appendChild(item);
      });
      book.appendChild(flightList);
    }
    if (links.stays.length) {
      book.appendChild(el('h4', 'Stays'));
      const stayList = el('ul');
      stayList.className = 'book-links';
      links.stays.forEach((stay) => {
        const item = el('li');
        item.append(el('span', stay.label), bookingButton('Book', 'stay', stay.params));
        stayList.appendChild(item);
      });
      book.appendChild(stayList);
    }
    card.appendChild(book);
  }

  const cost = el('div');
  cost.className = 'book-section';
  cost.appendChild(el('h3', 'Estimated cost'));
  const totals = el('div');
  totals.className = 'book-totals';
  totals.append(
    statBox('Flights, all passengers', euro(trip.flights)),
    statBox('Trip, avg per person, no visa', euro(trip.perPerson)),
    statBox('Trip, total, no visa', euro(trip.total))
  );
  cost.appendChild(totals);
  const flightEach = trip.people ? trip.flights / trip.people : 0;
  const flightBasis = trip.flightBasis || 'estimate';
  cost.appendChild(costBreakdownSlot(() => loadTripCostOnce(
    tripStopsWithNights(trip),
    { eur: flightEach, basis: flightBasis, source: flightBasis === 'live' ? 'Google Flights' : 'Cheapest tickets seen in recent searches', checked_at: trip.flightsAsOf || undefined, detail: trip.people > 1 ? 'Average of everyone\'s flights' : '' },
    trip.travellers.map((t) => ({ name: t.name, passports: t.passports, origin: t.origin }))
  ), 'Final prices are on the booking pages. Flights are cached or live as labelled; the rest are estimates.'));
  card.appendChild(cost);
  body.appendChild(card);

  const confirm = el('button', 'Confirm booking');
  confirm.type = 'button';
  confirm.className = 'pill solid';
  confirm.addEventListener('click', () => {
    // The trip moves to My trips as booked
    if (typeof bookTrip === 'function') bookTrip(trip);
    pendingBooking = null;
    go('review/trips');
  });

  const back = el('button', 'Back to my liked trips');
  back.type = 'button';
  back.className = 'pill';
  back.addEventListener('click', () => {
    pendingBooking = null;
    go('plan/plan-my-trip');
  });

  const foot = el('div');
  foot.className = 'book-foot';
  foot.append(confirm, back);
  body.append(foot);
}

// A fresh plan: back to the intro, with no answers, no trips and no liked trips.
function startPlan() {
  planTrail.length = 0;
  planShown = null;
  plan.stage = 'intro';
  plan.travellers = [];
  plan.range = { from: '', to: '' };
  plan.nights = 7;
  plan.dated = false;
  plan.avoid = [];
  plan.cheaperFor = '';
  plan.dyn = { on: false, minNights: null, minNightsSet: false, out: dynNewLeg(), back: dynNewLeg() };
  plan.countries = 2;
  plan.budget = { style: 'comfortable', max: null, of: 'trip' };
  plan.place = null;
  plan.region = null;
  plan.countryPick = null;
  plan.paxRender = null;
  plan.deck = [];
  plan.built = false;
  plan.buildToken = (plan.buildToken || 0) + 1; // a deck still loading for the old plan is dropped
  liked.list.length = 0;
  compareStore.picked = [];
  plan.facts = {};
  renderFacts();
  planResults.replaceChildren();
  planText.value = '';
  renderStage();
}

planStart.addEventListener('click', () => {
  plan.stage = 'dates';
  renderStage();
});
planStartOver.addEventListener('click', () => startPlan());
planSeeLiked.addEventListener('click', () => showLiked());



startPlan();
