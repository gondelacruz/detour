/* Detour: the account. A real log-in (email and password, checked by the server, see auth.js), with common
   travellers, loyalty programmes and discounts. They are kept in this browser and, while signed in, on the server. */

const ACCOUNT_KEY = 'detour.account';
const ANY_AIRLINE = 'Any airline';
const ANYWHERE = 'Anywhere';
const ACCOUNT_ITEMS = ['profile', 'travellers', 'loyalty', 'visited'];

const AIRLINES = [
  'Emirates', 'Qatar Airways', 'Etihad Airways', 'flydubai', 'Turkish Airlines', 'Saudia', 'Air India',
  'Lufthansa', 'Air France', 'KLM', 'Iberia', 'Swiss', 'Austrian', 'ITA Airways', 'TAP Air Portugal',
  'British Airways', 'Singapore Airlines', 'Cathay Pacific', 'Japan Airlines', 'ANA', 'Thai Airways',
  'Malaysia Airlines', 'Ryanair', 'easyJet', 'Wizz Air', 'Pegasus', 'Aegean',
];
const HOTEL_PROGRAMMES = [
  'Marriott Bonvoy', 'Hilton Honors', 'IHG One Rewards', 'World of Hyatt', 'Accor ALL', 'Radisson Rewards', 'Best Western Rewards',
];

// What one mile or point is worth when it pays part of a fare or a stay. A rough value, kept in one place.
const MILE_VALUE = { airline: 0.01, hotel: 0.005 };

const DEFAULT_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5c1.4-3.6 4.1-5.5 7.5-5.5s6.1 1.9 7.5 5.5"/></svg>';

function newAccount(name, email) {
  return {
    profile: { name, email, phone: '', city: '', picture: null },
    travellers: [],
    loyalty: [],
    discounts: [],
    places: {},
    visited: {},
  };
}

let accountData = readStore(ACCOUNT_KEY, null);
let liveTravellers = [];
let placesRestoredFor = null;

/* An airport picked as the home city or a traveller's start is kept inside the account (the page only knows the built-in
   cities by heart), so it comes back on another device too. */
function keepAccountPlaces(acc) {
  const kept = {};
  [acc.profile.city, ...acc.travellers.map((t) => t.origin)].forEach((name) => {
    const place = FOUND_PLACES.find((f) => f.name === name);
    if (place) kept[name] = { country: place.country, lat: place.lat, lon: place.lon, iata: place.iata, airport: place.airport };
  });
  acc.places = kept;
}

function restoreAccountPlaces(acc) {
  Object.entries(acc.places || {}).forEach(([name, place]) => rememberPlace({ name, ...place }));
}

// The signed-in person's account, or null when nobody is signed in
function currentAccount() {
  const user = authUser();
  if (!user) return null;
  if (!accountData) {
    // Kept in memory until something is added, so an empty account never replaces the one on the server
    accountData = newAccount(user.name, user.email);
  }
  if (placesRestoredFor !== accountData) {
    placesRestoredFor = accountData;
    restoreAccountPlaces(accountData);
  }
  return accountData;
}

function saveAccounts() {
  writeStore(ACCOUNT_KEY, accountData);
}

// Saved travellers keep names; the picker needs the place and country objects back
function travellerFromSaved(t) {
  return {
    name: t.name,
    origin: PLACES.find((p) => p.name === t.origin) || null,
    nationalities: t.nationalities.map((n) => COUNTRIES.find((c) => c.name === n)).filter(Boolean),
  };
}

function travellerToSaved(t) {
  return {
    name: t.name,
    origin: t.origin ? t.origin.name : null,
    nationalities: t.nationalities.map((c) => c.name),
  };
}

function hydrateTravellers() {
  const acc = currentAccount();
  liveTravellers = acc ? acc.travellers.map(travellerFromSaved) : [];
}

// Saves the travellers of the signed-in account
function persist() {
  const acc = currentAccount();
  if (!acc) return;
  acc.travellers = liveTravellers.map(travellerToSaved);
  keepAccountPlaces(acc);
  saveAccounts();
}

/* ---------- prices: discounts and miles ---------- */

// A place as the country it is in, so a discount for a country also covers its cities
function placeCountry(name) {
  const text = (name || '').trim();
  if (!text || text.toLowerCase() === ANYWHERE.toLowerCase()) return ANYWHERE;
  const hit = PLACES.find((p) => p.name.toLowerCase() === text.toLowerCase());
  return hit ? hit.country || hit.name : text;
}

// Miles or points on the account: one airline's miles, or every hotel programme together
function loyaltyBalance(kind, programme) {
  const acc = currentAccount();
  if (!acc) return 0;
  return acc.loyalty
    .filter((l) => l.kind === kind && (kind === 'hotel' || l.programme === programme))
    .reduce((sum, l) => sum + (Number(l.balance) || 0), 0);
}

// The discount that takes the most off one fare or stay
function bestDiscount(kind, programme, country, amount) {
  const acc = currentAccount();
  if (!acc) return null;
  let best = null;
  acc.discounts.forEach((d) => {
    if (d.kind !== kind) return;
    if (kind === 'airline' && d.airline !== ANY_AIRLINE && d.airline !== programme) return;
    if (d.where && d.where !== ANYWHERE && d.where !== country) return;
    const off = d.percent ? (amount * d.percent) / 100 : Number(d.fixed) || 0;
    const saving = Math.min(amount, off);
    if (saving > 0 && (!best || saving > best.saving)) best = { ...d, saving };
  });
  return best;
}

// One fare or stay, per person: the best discount first, then as many miles or points as reach
function priceWithSavings(kind, programme, country, amount) {
  const discount = bestDiscount(kind, programme, country, amount);
  const afterDiscount = amount - (discount ? discount.saving : 0);
  const value = Math.min(loyaltyBalance(kind, programme) * MILE_VALUE[kind], afterDiscount);
  return {
    original: amount,
    discount,
    value,
    units: Math.ceil(value / MILE_VALUE[kind]),
    payable: Math.max(0, afterDiscount - value),
  };
}

/* ---------- small builders ---------- */

function labelled(text, node) {
  const wrap = el('label');
  wrap.className = 'account-field';
  wrap.append(el('span', text), node);
  return wrap;
}

function option(value, text = value) {
  const item = el('option', text);
  item.value = value;
  return item;
}

function selectOf(items) {
  const select = el('select');
  items.forEach(([value, text]) => select.appendChild(option(value, text)));
  return select;
}

// A box that suggests cities and countries, as the search bars do
function placeBox(placeholder) {
  const wrap = el('div');
  wrap.className = 'account-combo';
  const input = el('input');
  input.placeholder = placeholder;
  input.autocomplete = 'off';
  const menu = el('div');
  menu.className = 'pop pop-menu align-left';
  menu.hidden = true;
  wrap.append(input, menu);
  setupPlaceCombo(wrap, input, menu);
  return { wrap, input };
}

function initialsOf(name) {
  const letters = (name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase());
  return letters.join('') || 'D';
}

// The currency choice: one tile per currency, the chosen one pressed
function currencyPicker(onPick = () => {}) {
  const grid = el('div');
  grid.className = 'currency-grid';
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Currency');
  const draw = () => {
    grid.replaceChildren(
      ...CURRENCIES.map((c) => {
        const tile = el('button');
        tile.type = 'button';
        tile.className = 'currency-tile';
        tile.setAttribute('aria-pressed', String(c.code === currency.code));
        tile.append(el('strong', c.symbol.trim()), el('span', c.code), el('small', c.name));
        tile.addEventListener('click', () => {
          setCurrency(c.code);
          draw();
          onPick();
        });
        return tile;
      })
    );
  };
  draw();
  return grid;
}

// Temperature and distance: two small switches, °C or °F and km or miles
function unitsPicker(onPick = () => {}) {
  const box = el('div');
  box.className = 'units-picker';
  const draw = () => {
    box.replaceChildren();
    [['temp', 'Temperature', [['C', '°C'], ['F', '°F']]], ['dist', 'Distance', [['km', 'km'], ['mi', 'miles']]]].forEach(([key, label, options]) => {
      const row = el('div');
      row.className = 'units-row';
      const group = el('div');
      group.className = 'units-seg';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', label);
      options.forEach(([value, text]) => {
        const b = el('button', text);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(units[key] === value));
        b.addEventListener('click', () => { setUnits({ [key]: value }); draw(); onPick(); });
        group.appendChild(b);
      });
      row.append(el('span', label), group);
      box.appendChild(row);
    });
  };
  draw();
  return box;
}

/* ---------- the account icon and its log-in popover ---------- */

let accountPop = null;
let popMode = 'login';

function accountButton() {
  return document.querySelector('.account');
}

function updateAccountIcon() {
  const button = accountButton();
  const acc = currentAccount();
  button.replaceChildren();
  if (!acc) {
    button.innerHTML = DEFAULT_ICON;
    button.classList.remove('is-in');
    button.setAttribute('aria-label', 'Log in or register');
    return;
  }
  button.classList.add('is-in');
  button.setAttribute('aria-label', 'Your account');
  if (acc.profile.picture) {
    const img = el('img');
    img.src = acc.profile.picture;
    img.alt = '';
    button.appendChild(img);
  } else {
    button.appendChild(el('span', initialsOf(acc.profile.name)));
  }
}

// Both return a message when they fail, or null when the person is in
async function logIn(fields) {
  const email = fields.user.value.trim();
  if (!email || !fields.pass.value) return 'Enter your email and password.';
  return authLogin(email, fields.pass.value);
}

async function createAccount(fields) {
  const name = fields.name.value.trim();
  const email = fields.user.value.trim();
  const password = fields.pass.value;
  if (!name) return 'Add your name.';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) return 'Enter a valid email address.';
  if (password.length < 8) return 'Use at least 8 characters for the password.';
  if (password !== fields.again.value) return 'The two passwords are not the same.';
  return authRegister(name, email, password);
}

const ICONS = {
  user: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5c1.4-3.6 4.1-5.5 7.5-5.5s6.1 1.9 7.5 5.5"/></svg>',
  name: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="11" r="2.2"/><path d="M6 16c.6-1.5 1.7-2.2 3-2.2s2.4.7 3 2.2M15 10h3M15 13h3"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>',
};

// One input with its icon, inside a soft rounded field; passwords get a Show button
function popInput(icon, placeholder, type, autocomplete) {
  const box = el('label');
  box.className = 'acct-input';
  box.insertAdjacentHTML('afterbegin', ICONS[icon]);
  const input = el('input');
  input.type = type;
  input.placeholder = placeholder;
  input.autocomplete = autocomplete;
  input.setAttribute('aria-label', placeholder);
  box.appendChild(input);
  if (type === 'password') {
    const eye = el('button', 'Show');
    eye.type = 'button';
    eye.className = 'acct-eye';
    eye.addEventListener('click', () => {
      const hidden = input.type === 'password';
      input.type = hidden ? 'text' : 'password';
      eye.textContent = hidden ? 'Hide' : 'Show';
    });
    box.appendChild(eye);
  }
  return { box, input };
}

function renderAccountPop() {
  if (popMode === 'forgot' || popMode === 'reset') {
    renderRecoveryPop();
    return;
  }
  const login = popMode === 'login';

  const head = el('div');
  head.className = 'acct-head';
  const title = el('h3', login ? 'Welcome back' : 'Join Detour');
  const sub = el('p', login ? 'Your travellers, miles and discounts, ready when you plan.' : 'Save the people you travel with and every discount you have.');
  const toggle = el('div');
  toggle.className = 'acct-switch';
  [['login', 'Log in'], ['register', 'Register']].forEach(([key, label]) => {
    const tab = el('button', label);
    tab.type = 'button';
    tab.setAttribute('aria-pressed', String(popMode === key));
    tab.addEventListener('click', () => {
      if (popMode === key) return;
      popMode = key;
      renderAccountPop();
    });
    toggle.appendChild(tab);
  });
  head.append(title, sub, toggle);

  const form = el('form');
  form.className = 'acct-body';
  const fields = {};
  const add = (key, ...args) => {
    const field = popInput(...args);
    fields[key] = field.input;
    form.appendChild(field.box);
  };
  if (login) {
    add('user', 'user', 'Email', 'email', 'email');
    add('pass', 'lock', 'Password', 'password', 'current-password');
    // Only offered when this server can send the email
    const forgotRow = el('div');
    forgotRow.className = 'acct-forgot';
    form.appendChild(forgotRow);
    authConfig().then((config) => {
      if (!config.reset || popMode !== 'login' || !forgotRow.isConnected) return;
      const link = el('button', 'Forgot password?');
      link.type = 'button';
      link.className = 'acct-link';
      link.addEventListener('click', () => {
        forgotEmail = fields.user.value.trim();
        popMode = 'forgot';
        renderAccountPop();
      });
      forgotRow.appendChild(link);
    });
  } else {
    add('name', 'name', 'Your name', 'text', 'name');
    add('user', 'user', 'Email', 'email', 'email');
    add('pass', 'lock', 'Password (8 or more characters)', 'password', 'new-password');
    add('again', 'lock', 'Repeat password', 'password', 'new-password');
  }
  const error = el('p');
  error.className = 'acct-error';
  error.setAttribute('role', 'alert');
  const submit = el('button', login ? 'Log in' : 'Create account');
  submit.type = 'submit';
  submit.className = 'acct-submit';
  form.append(error, submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    const label = submit.textContent;
    submit.textContent = 'One moment...';
    const problem = await (login ? logIn(fields) : createAccount(fields));
    submit.disabled = false;
    submit.textContent = label;
    if (problem) {
      error.textContent = problem;
      return;
    }
    // Reload so every screen starts from the signed-in person's saved things
    closeAccountPop();
    location.hash = '#account/profile';
    location.reload();
  });

  const foot = el('div');
  foot.className = 'acct-foot';
  const footHead = el('div');
  footHead.className = 'acct-foot-head';
  const shown = el('small', `Prices in ${currency.name.toLowerCase()}`);
  footHead.append(el('span', 'Currency'), shown);
  foot.append(footHead, currencyPicker(() => {
    shown.textContent = `Prices in ${currency.name.toLowerCase()}`;
  }), unitsPicker());

  accountPop.replaceChildren(head, form, foot);
}

let forgotEmail = '';   // what was typed on the log-in form, carried to the forgot-password form
let resetToken = null;  // from the link in the email

// "Forgot your password?" (an email address, then a message that a link is on its way) and "Choose a new password" (from the link)
function renderRecoveryPop() {
  const resetting = popMode === 'reset';
  const head = el('div');
  head.className = 'acct-head';
  head.append(
    el('h3', resetting ? 'Choose a new password' : 'Forgot your password?'),
    el('p', resetting ? 'You will be signed in here, and signed out everywhere else.' : 'Enter your email and we will send you a link to choose a new one.'),
  );

  const form = el('form');
  form.className = 'acct-body';
  const fields = {};
  const add = (key, ...args) => {
    const field = popInput(...args);
    fields[key] = field.input;
    form.appendChild(field.box);
  };
  if (resetting) {
    add('pass', 'lock', 'New password (8 or more characters)', 'password', 'new-password');
    add('again', 'lock', 'Repeat password', 'password', 'new-password');
  } else {
    add('user', 'user', 'Email', 'email', 'email');
    fields.user.value = forgotEmail;
  }
  const error = el('p');
  error.className = 'acct-error';
  error.setAttribute('role', 'alert');
  const submit = el('button', resetting ? 'Save new password' : 'Email me a link');
  submit.type = 'submit';
  submit.className = 'acct-submit';
  const back = el('button', resetting ? 'Send me a new link' : 'Back to log in');
  back.type = 'button';
  back.className = 'acct-link';
  back.addEventListener('click', () => {
    popMode = resetting ? 'forgot' : 'login';
    resetToken = null;
    renderAccountPop();
  });
  form.append(error, submit, back);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    let problem = null;
    if (resetting) {
      if (fields.pass.value.length < 8) problem = 'Use at least 8 characters for the password.';
      else if (fields.pass.value !== fields.again.value) problem = 'The two passwords are not the same.';
    } else if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(fields.user.value.trim())) {
      problem = 'Enter a valid email address.';
    }
    if (problem) {
      error.textContent = problem;
      return;
    }
    submit.disabled = true;
    const label = submit.textContent;
    submit.textContent = 'One moment...';
    problem = await (resetting ? authReset(resetToken, fields.pass.value) : authForgot(fields.user.value.trim()));
    submit.disabled = false;
    submit.textContent = label;
    if (problem) {
      error.textContent = problem;
      return;
    }
    if (resetting) {
      // Reload so every screen starts from the signed-in person's saved things
      resetToken = null;
      closeAccountPop();
      location.hash = '#account/profile';
      location.reload();
      return;
    }
    const sent = el('p', `If there is an account for ${fields.user.value.trim()}, a link is on its way. It works once, for an hour. Check your spam folder too.`);
    sent.className = 'acct-note';
    sent.setAttribute('role', 'status');
    form.replaceChildren(sent, back);
  });

  accountPop.replaceChildren(head, form);
}

// A link from the reset email: #reset/<token>. The token is taken off the address at once, so it does not stay in the history.
function openResetFromLink() {
  const match = /^#reset\/([A-Za-z0-9_-]{10,200})$/.exec(window.location.hash);
  if (!match) return;
  resetToken = match[1];
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch (error) {
    window.location.hash = '';   // a browser that will not rewrite the address: at least empty it
  }
  popMode = 'reset';
  openAccountPop();
}

// Right under the account icon, its right edge lined up with the icon's
function placeAccountPop() {
  if (!accountPop || accountPop.hidden) return;
  const r = accountButton().getBoundingClientRect();
  accountPop.style.top = `${r.bottom + 12}px`;
  accountPop.style.right = `${Math.max(12, window.innerWidth - r.right)}px`;
}

function openAccountPop() {
  if (!accountPop) {
    accountPop = el('div');
    accountPop.className = 'account-pop';
    accountPop.setAttribute('role', 'dialog');
    accountPop.setAttribute('aria-label', 'Log in or register');
    accountPop.hidden = true;
    document.body.appendChild(accountPop);
    document.addEventListener('click', (event) => {
      if (accountPop.hidden) return;
      const path = event.composedPath();
      if (!path.includes(accountPop) && !path.includes(accountButton())) closeAccountPop();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeAccountPop();
    });
    window.addEventListener('resize', placeAccountPop);
  }
  renderAccountPop();
  accountPop.hidden = false;
  accountButton().setAttribute('aria-expanded', 'true');
  placeAccountPop();
  const first = accountPop.querySelector('input');
  if (first) first.focus();
}

function closeAccountPop() {
  if (!accountPop || accountPop.hidden) return;
  accountPop.hidden = true;
  accountButton().setAttribute('aria-expanded', 'false');
}

/* ---------- the account pages ---------- */

const AVATAR_TONES = ['#1c2630', '#4f88a3', '#3f7d62', '#8a6d3b', '#6b5b95', '#b0546b'];
const VISA_BADGE = { free: 'Visa free', electronic: 'e-Visa or ETA', visa: 'Visa needed', banned: 'Not allowed' };

function avatarFor(name, index, size = 'md') {
  const dot = el('span', initialsOf(name));
  dot.className = `acc-avatar acc-avatar-${size}`;
  dot.style.background = AVATAR_TONES[index % AVATAR_TONES.length];
  return dot;
}

function accHeader(title, sub, action) {
  const head = el('header');
  head.className = 'acc-header';
  const text = el('div');
  text.append(el('h2', title));
  if (sub) text.appendChild(el('p', sub));
  head.appendChild(text);
  if (action) head.appendChild(action);
  return head;
}

function accCard(title, sub, ...children) {
  const card = el('section');
  card.className = 'acc-card';
  if (title) {
    const head = el('div');
    head.className = 'acc-card-head';
    head.appendChild(el('h3', title));
    if (sub) head.appendChild(el('p', sub));
    card.appendChild(head);
  }
  card.append(...children);
  return card;
}

function accField(label, node, wide = false) {
  const wrap = el(node.tagName === 'DIV' ? 'div' : 'label');
  wrap.className = `acc-field${wide ? ' is-wide' : ''}`;
  wrap.append(el('span', label), node);
  return wrap;
}

function accInput(value = '', placeholder = '', type = 'text') {
  const input = el('input');
  input.type = type;
  input.value = value;
  input.placeholder = placeholder;
  input.autocomplete = 'off';
  return input;
}

function accButton(text, kind = 'solid') {
  const button = el('button', text);
  button.type = 'button';
  button.className = `acc-btn acc-btn-${kind}`;
  return button;
}

// A row of choices where one is on
function segmented(options, value, onChange) {
  const wrap = el('div');
  wrap.className = 'acc-seg';
  options.forEach(([key, label]) => {
    const b = el('button', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(key === value));
    b.addEventListener('click', () => {
      wrap.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      onChange(key);
    });
    wrap.appendChild(b);
  });
  return wrap;
}

// A place box for the account pages. onPick runs when a suggestion is chosen or the box is left.
function accPlace(value, placeholder, onPick) {
  const box = placeBox(placeholder);
  box.wrap.classList.add('acc-place');
  box.input.value = value || '';
  const menu = box.wrap.querySelector('.pop-menu');
  let last = box.input.value;
  const fire = () => {
    if (box.input.value === last) return;
    last = box.input.value;
    onPick(box.input.value.trim());
  };
  new MutationObserver(() => { if (menu.hidden) setTimeout(fire, 0); }).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
  box.input.addEventListener('change', fire);
  box.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fire(); } });
  return box;
}

// Passports as flag chips, with a search to add one. The chips change the list in place.
function passportChips(list, onChange) {
  const wrap = el('div');
  wrap.className = 'acc-flags';
  const draw = () => {
    wrap.replaceChildren();
    list.forEach((country, i) => {
      const chip = el('span');
      chip.className = 'acc-flag';
      const x = el('button', '×');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${country.name}`);
      x.addEventListener('click', () => {
        list.splice(i, 1);
        draw();
        onChange();
      });
      chip.append(flagImage(country.code), el('span', country.name), x);
      wrap.appendChild(chip);
    });

    const adder = el('div');
    adder.className = 'acc-flag-add';
    const open = el('button', list.length ? '+ Add' : '+ Add passport');
    open.type = 'button';
    open.className = 'acc-flag-open';
    const drop = el('div');
    drop.className = 'acc-drop';
    drop.hidden = true;
    const search = accInput('', 'Search a country');
    const options = el('div');
    options.className = 'acc-drop-list';
    const fill = () => {
      const q = search.value.trim().toLowerCase();
      const rows = COUNTRIES.filter((c) => !list.includes(c) && (!q || c.name.toLowerCase().includes(q))).slice(0, 7);
      options.replaceChildren(...rows.map((c) => {
        const row = el('button');
        row.type = 'button';
        row.append(flagImage(c.code), el('span', c.name));
        row.addEventListener('click', () => {
          list.push(c);
          draw();
          onChange();
        });
        return row;
      }));
      if (!rows.length) options.appendChild(el('p', 'No country by that name.'));
    };
    search.addEventListener('input', fill);
    search.addEventListener('keydown', (e) => { if (e.key === 'Escape') drop.hidden = true; });
    open.addEventListener('click', () => {
      drop.hidden = !drop.hidden;
      if (!drop.hidden) { fill(); search.focus(); }
    });
    drop.append(search, options);
    adder.append(open, drop);
    wrap.appendChild(adder);
  };
  draw();
  return wrap;
}

// One click anywhere closes the passport searches it is not inside
document.addEventListener('click', (event) => {
  document.querySelectorAll('.acc-drop:not([hidden])').forEach((drop) => {
    if (drop.parentNode && !drop.parentNode.contains(event.target) && event.target.isConnected) drop.hidden = true;
  });
});

function savedNote() {
  const note = el('span', '');
  note.className = 'acc-saved';
  note.flash = (text = 'Saved', error = false) => {
    note.textContent = error ? text : `✓ ${text}`;
    note.classList.toggle('is-error', error);
    note.classList.add('is-on');
    clearTimeout(note.timer);
    note.timer = setTimeout(() => note.classList.remove('is-on'), 2200);
  };
  return note;
}

function myPassports() {
  const acc = currentAccount();
  if (!acc.profile.nationalities) acc.profile.nationalities = [];
  return acc.profile.nationalities.map((n) => COUNTRIES.find((c) => c.name === n)).filter(Boolean);
}

// Shows one page of the account; without a log-in, the guest note
function showAccount(sub) {
  const view = ACCOUNT_ITEMS.includes(sub) ? sub : 'profile';
  const acc = currentAccount();
  document.querySelectorAll('[data-account-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.accountPanel !== (acc ? view : 'guest');
  });
  document.querySelectorAll('[data-account]').forEach((button) => {
    if (button.dataset.account === view) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });
  if (!acc) return;
  if (view === 'profile') renderProfile();
  if (view === 'travellers') renderTravellers();
  if (view === 'loyalty') renderLoyalty();
  if (view === 'visited' && typeof renderVisited === 'function') renderVisited();
}

/* ---------- profile ---------- */

function renderProfile(flash) {
  const acc = currentAccount();
  const p = acc.profile;
  const root = $('account-profile');
  root.replaceChildren();

  // The banner: picture, name and what the account holds
  const hero = el('section');
  hero.className = 'acc-hero';
  const pic = el('button');
  pic.type = 'button';
  pic.className = 'acc-hero-pic';
  pic.title = p.picture ? 'Change picture' : 'Add picture';
  pic.setAttribute('aria-label', pic.title);
  if (p.picture) {
    const img = el('img');
    img.src = p.picture;
    img.alt = '';
    pic.appendChild(img);
  } else {
    pic.appendChild(el('span', initialsOf(p.name)));
  }
  const badge = el('i');
  badge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  pic.appendChild(badge);
  const upload = el('input');
  upload.type = 'file';
  upload.accept = 'image/*';
  upload.hidden = true;
  const heroNote = el('p');
  heroNote.className = 'acc-hero-note';
  pic.addEventListener('click', () => upload.click());
  upload.addEventListener('change', () => {
    const file = upload.files[0];
    if (!file) return;
    if (file.size > 400 * 1024) {
      heroNote.textContent = 'That picture is over 400 KB. Pick a smaller one.';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      p.picture = reader.result;
      saveAccounts();
      updateAccountIcon();
      renderProfile();
    };
    reader.readAsDataURL(file);
  });

  const who = el('div');
  who.className = 'acc-hero-who';
  const handle = el('p', [authUser().email, p.city].filter(Boolean).join(' · '));
  handle.className = 'acc-hero-handle';
  who.append(el('h2', p.name), handle);
  const mineNow = myPassports();
  if (mineNow.length) {
    const flags = el('div');
    flags.className = 'acc-hero-flags';
    mineNow.forEach((c) => flags.appendChild(flagImage(c.code)));
    who.appendChild(flags);
  }
  who.appendChild(heroNote);
  if (p.picture) {
    const remove = el('button', 'Remove picture');
    remove.type = 'button';
    remove.className = 'acc-hero-link';
    remove.addEventListener('click', () => {
      p.picture = null;
      saveAccounts();
      updateAccountIcon();
      renderProfile();
    });
    who.appendChild(remove);
  }

  const stats = el('div');
  stats.className = 'acc-hero-stats';
  [
    [acc.travellers.length, acc.travellers.length === 1 ? 'traveller' : 'travellers', 'travellers'],
    [acc.loyalty.length, acc.loyalty.length === 1 ? 'programme' : 'programmes', 'loyalty'],
    [acc.discounts.length, acc.discounts.length === 1 ? 'discount' : 'discounts', 'loyalty'],
  ].forEach(([n, label, page]) => {
    const stat = el('button');
    stat.type = 'button';
    stat.append(el('strong', String(n)), el('span', label));
    stat.addEventListener('click', () => go(`account/${page}`));
    stats.appendChild(stat);
  });
  const logout = accButton('Log out', 'ghost-light');
  logout.addEventListener('click', () => {
    location.hash = '#home';
    authLogout();
  });
  hero.append(pic, upload, who, stats, logout);

  // Personal details
  const name = accInput(p.name, 'Your name');
  const email = accInput(authUser().email, 'you@example.com', 'email');
  email.readOnly = true;
  const phone = accInput(p.phone, '+971 50 000 0000', 'tel');
  const home = accPlace(p.city, 'City or country', () => {});
  const mine = myPassports();
  const grid = el('div');
  grid.className = 'acc-grid';
  grid.append(
    accField('Full name', name),
    accField('Email', email),
    accField('Phone', phone),
    accField('Home city', home.wrap),
    accField('Your passports', passportChips(mine, () => {}))
  );

  const saved = savedNote();
  const save = accButton('Save changes');
  save.addEventListener('click', () => {
    p.name = name.value.trim() || p.name;
    p.phone = phone.value.trim();
    p.city = home.input.value.trim();
    p.nationalities = mine.map((c) => c.name);
    keepAccountPlaces(accountData);
    saveAccounts();
    updateAccountIcon();
    renderProfile('Changes saved');
  });
  const actions = el('div');
  actions.className = 'acc-actions';
  actions.append(saved, save);
  const details = accCard('Personal details', 'Your passports go into every visa check, so Detour knows where you can go.', grid, actions);

  // Currency
  const currencyHint = el('p', `Every price in Detour is shown in ${currency.name.toLowerCase()}.`);
  currencyHint.className = 'acc-muted';
  const currencyCard = accCard('Currency', null, currencyHint, currencyPicker(() => {
    currencyHint.textContent = `Every price in Detour is shown in ${currency.name.toLowerCase()}.`;
  }));
  currencyCard.classList.add('acc-currency');
  // the units sit right below the currencies
  const unitsHead = el('h4', 'Units');
  unitsHead.className = 'acc-units-head';
  currencyCard.append(unitsHead, unitsPicker());

  // Password
  const current = accInput('', '••••', 'password');
  const next = accInput('', 'At least 8 characters', 'password');
  const again = accInput('', 'Repeat it', 'password');
  const passGrid = el('div');
  passGrid.className = 'acc-grid acc-grid-1';
  passGrid.append(accField('Current password', current), accField('New password', next), accField('Repeat new password', again));
  const passNote = savedNote();
  const change = accButton('Update password', 'outline');
  change.addEventListener('click', async () => {
    if (next.value.length < 8) { passNote.flash('Use at least 8 characters', true); return; }
    if (next.value !== again.value) { passNote.flash('The new passwords do not match', true); return; }
    change.disabled = true;
    const problem = await authChangePassword(current.value, next.value);
    change.disabled = false;
    if (problem) { passNote.flash(problem, true); return; }
    current.value = '';
    next.value = '';
    again.value = '';
    passNote.flash('Password updated. Other devices were signed out.');
  });
  const passActions = el('div');
  passActions.className = 'acc-actions';
  passActions.append(passNote, change);
  const password = accCard('Password', 'Checked by the server and stored only as a hash.', passGrid, passActions);

  // Delete the account and everything saved with it
  const sure = accInput('', 'Your password', 'password');
  const deleteNote = savedNote();
  const remove = accButton('Delete my account', 'outline');
  remove.addEventListener('click', async () => {
    if (!sure.value) { deleteNote.flash('Type your password to confirm', true); return; }
    remove.disabled = true;
    const problem = await authDeleteAccount(sure.value);
    remove.disabled = false;
    if (problem) deleteNote.flash(problem, true);
  });
  const removeActions = el('div');
  removeActions.className = 'acc-actions';
  removeActions.append(deleteNote, remove);
  const removeGrid = el('div');
  removeGrid.className = 'acc-grid acc-grid-1';
  removeGrid.appendChild(accField('Password', sure));
  const deleteCard = accCard('Delete account', 'Removes your account, saved trips, travellers and discounts for good. This cannot be undone.', removeGrid, removeActions);

  const cols = el('div');
  cols.className = 'acc-two';
  cols.append(currencyCard, password);
  root.append(hero, details, cols, deleteCard);
  if (flash) saved.flash(flash);
}

/* ---------- common travellers ---------- */

let accTravellerQuery = '';

function visaFor(traveller, destCode) {
  const t = {
    origin: traveller.origin,
    nationalities: traveller.nationalities.map((c) => ({ ...c, code: c.code.toLowerCase() })),
  };
  if (!t.nationalities.length) return { group: null, text: 'Add a passport to check' };
  const { results, group } = groupCheck([t], destCode);
  const check = results[0] && results[0].check;
  if (!check || !group) return { group: null, text: 'No visa data for this passport' };
  return { group, text: checkText(check, t) };
}

let refreshVisaCheck = () => {};

function travellerCard(traveller, index) {
  const card = el('article');
  card.className = 'acc-person';
  const top = el('div');
  top.className = 'acc-person-top';
  const avatar = avatarFor(traveller.name || '?', index + 1, 'lg');
  const name = accInput(traveller.name, 'Their name');
  name.className = 'acc-person-name';
  name.setAttribute('aria-label', 'Traveller name');
  name.addEventListener('input', () => {
    traveller.name = name.value;
    avatar.textContent = initialsOf(name.value || '?');
    persist();
  });
  name.addEventListener('change', () => refreshVisaCheck());
  const remove = el('button');
  remove.type = 'button';
  remove.className = 'acc-icon-btn';
  remove.title = 'Remove';
  remove.setAttribute('aria-label', `Remove ${traveller.name || 'traveller'}`);
  remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/></svg>';
  remove.addEventListener('click', () => {
    liveTravellers = liveTravellers.filter((t) => t !== traveller);
    persist();
    renderTravellers();
  });
  top.append(avatar, name, remove);

  const place = accPlace(traveller.origin ? traveller.origin.name : '', 'City or country', (value) => {
    traveller.origin = PLACES.find((pl) => pl.name.toLowerCase() === value.toLowerCase()) || null;
    persist();
    refreshVisaCheck();
  });
  card.append(
    top,
    accField('Passports', passportChips(traveller.nationalities, () => {
      persist();
      refreshVisaCheck();
    })),
    accField('Lives in', place.wrap)
  );
  return card;
}

function renderTravellers() {
  const acc = currentAccount();
  const root = $('account-travellers');
  root.replaceChildren();

  const add = accButton('+ Add traveller');
  add.addEventListener('click', () => {
    liveTravellers.push({ name: '', origin: null, nationalities: [] });
    persist();
    renderTravellers();
    const inputs = root.querySelectorAll('.acc-person-name');
    if (inputs.length) inputs[inputs.length - 1].focus();
  });
  root.appendChild(accHeader('Common travellers', 'The friends and family you travel with: their passports and where they live, ready for a quick check.', add));

  const grid = el('div');
  grid.className = 'acc-people';
  if (!liveTravellers.length) {
    const empty = el('button');
    empty.type = 'button';
    empty.className = 'acc-empty';
    empty.innerHTML = '<svg viewBox="0 0 120 70" aria-hidden="true"><circle cx="38" cy="28" r="13"/><circle cx="82" cy="28" r="13"/><path d="M14 66c3-13 12-20 24-20s21 7 24 20M58 66c3-13 12-20 24-20s21 7 24 20"/></svg>';
    empty.append(el('strong', 'No travellers yet'), el('span', 'Add the people you usually travel with.'));
    empty.addEventListener('click', () => add.click());
    grid.appendChild(empty);
  }
  const cards = liveTravellers.map((t, i) => {
    const card = travellerCard(t, i);
    grid.appendChild(card);
    return { t, card };
  });
  // A search over the travellers: by name, passport or home city (what is typed stays when the list is drawn again)
  if (liveTravellers.length > 1) {
    const search = el('label');
    search.className = 'acc-people-search';
    search.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';
    const input = el('input');
    input.type = 'search';
    input.placeholder = 'Search travellers';
    input.setAttribute('aria-label', 'Search travellers');
    input.value = accTravellerQuery;
    search.appendChild(input);
    const none = el('p', 'No traveller matches that.');
    none.className = 'acc-people-none';
    const filter = () => {
      accTravellerQuery = input.value;
      const q = input.value.trim().toLowerCase();
      let shown = 0;
      cards.forEach(({ t, card }) => {
        const hay = JSON.stringify(t).toLowerCase();
        card.hidden = Boolean(q) && !hay.includes(q);
        if (!card.hidden) shown += 1;
      });
      none.hidden = shown > 0;
    };
    input.addEventListener('input', filter);
    root.appendChild(search);
    grid.appendChild(none);
    filter();
  }
  root.appendChild(grid);

  // Quick visa check: you and every saved traveller, for one place
  let destName = '';
  const results = el('div');
  results.className = 'acc-visa-list';
  const box = accPlace('', 'Where to? A city or country', (value) => {
    destName = value;
    refreshVisaCheck();
  });
  box.wrap.classList.add('acc-place-big');
  refreshVisaCheck = () => {
    results.replaceChildren();
    const country = placeCountry(destName);
    const code = country === ANYWHERE ? null : codeOfCountry(country);
    if (!code) {
      const hint = el('p', destName ? `No visa data for ${destName}.` : 'Pick a destination to see who needs a visa.');
      hint.className = 'acc-muted';
      results.appendChild(hint);
      return;
    }
    const me = {
      name: `${acc.profile.name} (you)`,
      origin: PLACES.find((pl) => pl.name === acc.profile.city) || null,
      nationalities: myPassports(),
    };
    [me, ...liveTravellers].forEach((t, i) => {
      const row = el('div');
      row.className = 'acc-visa-row';
      const flags = el('span');
      flags.className = 'acc-visa-flags';
      t.nationalities.forEach((c) => flags.appendChild(flagImage(c.code)));
      const info = visaFor(t, code);
      const who = el('div');
      who.className = 'acc-visa-who';
      who.append(el('strong', t.name || 'Unnamed traveller'), el('span', info.text));
      const pill = el('span', info.group ? VISA_BADGE[info.group] : 'Unknown');
      pill.className = `acc-pill is-${info.group || 'none'}`;
      row.append(avatarFor(i === 0 ? acc.profile.name : t.name || '?', i, 'sm'), who, flags, pill);
      results.appendChild(row);
    });
  };
  const check = accCard('Quick visa check', 'Who can go where, you included. Add your own passports on your profile.', box.wrap, results);
  check.classList.add('acc-check');
  root.appendChild(check);
  refreshVisaCheck();
}

/* ---------- loyalty and discounts ---------- */

let refreshExample = () => {};

function memberCard(item, index) {
  const card = el('article');
  card.className = `acc-member is-${item.kind}`;
  const unit = item.kind === 'hotel' ? 'points' : 'miles';
  const head = el('div');
  head.className = 'acc-member-head';
  const x = el('button', '×');
  x.type = 'button';
  x.setAttribute('aria-label', `Remove ${item.programme}`);
  x.addEventListener('click', () => {
    currentAccount().loyalty.splice(index, 1);
    saveAccounts();
    renderLoyalty();
  });
  head.append(el('span', item.kind === 'hotel' ? 'Hotel points' : 'Airline miles'), x);
  const name = el('strong', item.programme);
  name.className = 'acc-member-name';
  const balanceRow = el('label');
  balanceRow.className = 'acc-member-balance';
  const balance = el('input');
  balance.type = 'number';
  balance.min = '0';
  balance.step = '100';
  balance.value = String(item.balance);
  balance.title = 'Click to update your balance';
  balance.setAttribute('aria-label', `${item.programme} balance`);
  const worth = el('small', '');
  const showWorth = () => {
    worth.textContent = `worth ≈ ${money(item.balance * MILE_VALUE[item.kind])}`;
    balance.style.width = `${Math.max(2, String(balance.value).length) + 0.6}ch`;
  };
  showWorth();
  balance.addEventListener('input', () => {
    item.balance = Math.max(0, Number(balance.value) || 0);
    saveAccounts();
    showWorth();
    refreshExample();
  });
  balanceRow.append(balance, el('span', unit));
  const foot = el('div');
  foot.className = 'acc-member-foot';
  foot.append(el('span', item.number ? `•••• ${String(item.number).slice(-4)}` : 'No member number'), worth);
  card.append(head, name, balanceRow, foot);
  return card;
}

function couponCard(item, index) {
  const card = el('article');
  card.className = `acc-coupon is-${item.kind}`;
  const stub = el('div');
  stub.className = 'acc-coupon-stub';
  stub.append(el('strong', item.percent ? `${item.percent}%` : money(item.fixed)), el('span', 'off'));
  const body = el('div');
  body.className = 'acc-coupon-body';
  const scope = item.kind === 'hotel' ? 'Hotels' : item.airline === ANY_AIRLINE ? 'Any airline' : item.airline;
  const where = item.where && item.where !== ANYWHERE
    ? `${item.kind === 'hotel' ? 'Stays in' : 'Flights from'} ${item.where}`
    : `${item.kind === 'hotel' ? 'Stays' : 'Flights'} anywhere`;
  body.append(el('strong', scope), el('span', where));
  if (item.note) body.appendChild(el('small', item.note));
  const x = el('button', '×');
  x.type = 'button';
  x.className = 'acc-coupon-x';
  x.setAttribute('aria-label', 'Remove discount');
  x.addEventListener('click', () => {
    currentAccount().discounts.splice(index, 1);
    saveAccounts();
    renderLoyalty();
  });
  card.append(stub, body, x);
  return card;
}

function addTile(text, sub, onClick) {
  const tile = el('button');
  tile.type = 'button';
  tile.className = 'acc-add-tile';
  tile.append(el('i', '+'), el('strong', text), el('span', sub));
  tile.addEventListener('click', onClick);
  return tile;
}

function programmeForm(onDone) {
  let kind = 'airline';
  const programme = el('select');
  const fill = () => programme.replaceChildren(...(kind === 'hotel' ? HOTEL_PROGRAMMES : AIRLINES).map((n) => option(n)));
  fill();
  const number = accInput('', 'Optional');
  const balance = accInput('', 'e.g. 25000', 'number');
  balance.min = '0';
  const balanceField = accField('Miles', balance);
  const grid = el('div');
  grid.className = 'acc-grid acc-grid-3';
  grid.append(accField('Programme', programme), accField('Member number', number), balanceField);
  const add = accButton('Add programme');
  const cancel = accButton('Cancel', 'text');
  cancel.addEventListener('click', () => onDone());
  add.addEventListener('click', () => {
    currentAccount().loyalty.push({ kind, programme: programme.value, number: number.value.trim(), balance: Math.max(0, Number(balance.value) || 0) });
    saveAccounts();
    onDone();
  });
  const actions = el('div');
  actions.className = 'acc-actions';
  actions.append(cancel, add);
  const form = el('div');
  form.className = 'acc-form';
  form.append(
    el('h4', 'New programme'),
    segmented([['airline', 'Airline miles'], ['hotel', 'Hotel points']], kind, (k) => {
      kind = k;
      fill();
      balanceField.querySelector('span').textContent = k === 'hotel' ? 'Points' : 'Miles';
    }),
    grid,
    actions
  );
  return form;
}

function discountForm(onDone) {
  let scope = 'one';
  let basis = 'percent';
  const airline = el('select');
  AIRLINES.forEach((n) => airline.appendChild(option(n)));
  const airlineField = accField('Airline', airline);
  const amount = accInput('', '15', 'number');
  amount.min = '0';
  const amountField = accField('Percent off', amount);
  const place = accPlace('', 'Anywhere', () => {});
  const placeField = accField('Valid in', place.wrap);
  const note = accInput('', 'e.g. UAE residents offer');
  const grid = el('div');
  grid.className = 'acc-grid';
  grid.append(airlineField, amountField, placeField, accField('Note', note));
  const error = el('p');
  error.className = 'acc-error';
  const sync = () => {
    airlineField.hidden = scope !== 'one';
    amountField.querySelector('span').textContent = basis === 'percent' ? 'Percent off' : `Amount off, in ${currency.code}`;
    placeField.querySelector('span').textContent = scope === 'hotel' ? 'Where you stay' : 'Where you fly from';
  };
  const add = accButton('Add discount');
  const cancel = accButton('Cancel', 'text');
  cancel.addEventListener('click', () => onDone());
  add.addEventListener('click', () => {
    const value = Number(amount.value);
    if (!(value > 0)) { error.textContent = 'Add how much the discount takes off.'; return; }
    if (basis === 'percent' && value > 100) { error.textContent = 'A percentage cannot be over 100.'; return; }
    const kind = scope === 'hotel' ? 'hotel' : 'airline';
    currentAccount().discounts.push({
      kind,
      airline: kind === 'hotel' ? null : scope === 'any' ? ANY_AIRLINE : airline.value,
      percent: basis === 'percent' ? value : null,
      fixed: basis === 'fixed' ? value / currency.rate : null,
      where: placeCountry(place.input.value),
      note: note.value.trim(),
    });
    saveAccounts();
    onDone();
  });
  const actions = el('div');
  actions.className = 'acc-actions';
  actions.append(error, cancel, add);
  const segs = el('div');
  segs.className = 'acc-seg-row';
  segs.append(
    segmented([['one', 'One airline'], ['any', 'Any airline'], ['hotel', 'Hotels']], scope, (k) => { scope = k; sync(); }),
    segmented([['percent', '% off'], ['fixed', `${currency.symbol.trim()} off`]], basis, (k) => { basis = k; sync(); })
  );
  const form = el('div');
  form.className = 'acc-form';
  form.append(el('h4', 'New discount'), segs, grid, actions);
  sync();
  return form;
}

function renderLoyalty(open = null) {
  const acc = currentAccount();
  const root = $('account-loyalty');
  root.replaceChildren();
  root.appendChild(accHeader('Loyalty and discounts', 'Your miles, points and discounts come off the prices Detour shows you.'));

  // Programmes
  const members = el('div');
  members.className = 'acc-members';
  acc.loyalty.forEach((item, i) => members.appendChild(memberCard(item, i)));
  if (open !== 'programme') members.appendChild(addTile('Add a programme', 'Airline miles or hotel points', () => renderLoyalty('programme')));
  const programmes = accCard('Loyalty programmes', 'Miles pay part of a fare and points part of a stay, as far as they reach. Click a balance to update it.', members);
  if (open === 'programme') programmes.appendChild(programmeForm(() => renderLoyalty()));

  // Discounts
  const coupons = el('div');
  coupons.className = 'acc-coupons';
  acc.discounts.forEach((item, i) => coupons.appendChild(couponCard(item, i)));
  if (open !== 'discount') coupons.appendChild(addTile('Add a discount', 'For an airline or hotels', () => renderLoyalty('discount')));
  const discounts = accCard('Discounts', 'For one airline, any airline or hotels, anywhere or in one country. When two fit, the bigger one is used.', coupons);
  if (open === 'discount') discounts.appendChild(discountForm(() => renderLoyalty()));

  // How it adds up: a sample fare with everything taken off
  const example = el('div');
  example.className = 'acc-example';
  refreshExample = () => {
    const homeCountry = placeCountry(acc.profile.city);
    const firstDiscount = acc.discounts.find((d) => d.kind === 'airline' && d.airline !== ANY_AIRLINE);
    const firstMiles = acc.loyalty.find((l) => l.kind === 'airline');
    const carrier = firstDiscount ? firstDiscount.airline : firstMiles ? firstMiles.programme : 'Emirates';
    const from = firstDiscount && firstDiscount.where !== ANYWHERE ? firstDiscount.where : homeCountry;
    const price = priceWithSavings('airline', carrier, from, 500);
    const line = (label, value, cls = '') => {
      const row = el('div');
      row.className = `acc-example-row ${cls}`;
      row.append(el('span', label), el('strong', value));
      return row;
    };
    const intro = el('p', `A ${money(500)} ${carrier} ticket${from !== ANYWHERE ? ` from ${from}` : ''}`);
    intro.className = 'acc-muted';
    example.replaceChildren(
      intro,
      line('Ticket', money(500)),
      line(price.discount ? `Discount, ${price.discount.percent ? `${price.discount.percent}%` : 'fixed'}` : 'No discount fits', price.discount ? `− ${money(price.discount.saving)}` : '—', 'is-off'),
      line(price.units ? `${price.units.toLocaleString('en-GB')} ${carrier} miles` : `No ${carrier} miles`, price.value ? `− ${money(price.value)}` : '—', 'is-off'),
      line('You pay', money(price.payable), 'is-total')
    );
  };
  refreshExample();
  const exampleCard = accCard('How it adds up', null, example);
  exampleCard.classList.add('acc-example-card');

  const layout = el('div');
  layout.className = 'acc-loyalty';
  const main = el('div');
  main.className = 'acc-loyalty-main';
  main.append(programmes, discounts);
  layout.append(main, exampleCard);
  root.appendChild(layout);
}

/* ---------- start ---------- */

function initAccount() {
  updateAccountIcon();
  hydrateTravellers();
  accountButton().addEventListener('click', () => {
    if (currentAccount()) {
      go('account/profile');
      return;
    }
    if (accountPop && !accountPop.hidden) closeAccountPop();
    else openAccountPop();
  });
  // The button inside the account page: its click must not reach the closing listener
  // The account side menu: Profile, Common travellers, Loyalty and discounts
  document.querySelectorAll('[data-account]').forEach((button) => {
    button.addEventListener('click', () => go(`account/${button.dataset.account}`));
  });
  $('account-open').addEventListener('click', (event) => {
    event.stopPropagation();
    openAccountPop();
  });
}

initAccount();
openResetFromLink();
window.addEventListener('hashchange', openResetFromLink);

/* ---------- saved travellers in every passenger picker ---------- */

// You and your common travellers, ready to drop into any search
function commonTravellers() {
  const acc = currentAccount();
  if (!acc) return [];
  const you = {
    name: acc.profile.name,
    you: true,
    nationalities: myPassports(),
    origin: PLACES.find((pl) => pl.name === acc.profile.city) || null,
  };
  return [you, ...liveTravellers.filter((t) => t.name && t.name.trim())].map((t, i) => ({ ...t, tone: i }));
}

let suggestBox = null;

// Under a passenger name box: the saved travellers whose name matches what is typed.
// With nothing typed yet (or a default like "Passenger 2") it shows all of them.
function attachTravellerSuggest(input, onPick, taken = () => []) {
  const isDefault = (v) => !v.trim() || /^(passenger|traveller) \d+$/i.test(v.trim());
  const close = () => { if (suggestBox) suggestBox.hidden = true; };
  const open = () => {
    const people = commonTravellers().filter((t) => !taken().includes(t.name));
    const q = isDefault(input.value) ? '' : input.value.trim().toLowerCase();
    const rows = people.filter((t) => !q || t.name.toLowerCase().includes(q));
    if (!rows.length) { close(); return; }
    if (!suggestBox) {
      suggestBox = el('div');
      suggestBox.className = 'pax-suggest';
      suggestBox.hidden = true;
      document.body.appendChild(suggestBox);
      window.addEventListener('resize', close);
      window.addEventListener('scroll', close, true);
    }
    const head = el('p', 'Your travellers');
    head.className = 'pax-suggest-head';
    suggestBox.replaceChildren(head, ...rows.map((t) => {
      const row = el('button');
      row.type = 'button';
      const text = el('span');
      text.className = 'pax-suggest-text';
      const detail = [t.nationalities.map((c) => c.name).join(', ') || 'No passport saved', t.origin ? `lives in ${t.origin.name}` : ''].filter(Boolean).join(' · ');
      text.append(el('strong', t.you ? `${t.name} (you)` : t.name), el('small', detail));
      const flags = el('span');
      flags.className = 'pax-suggest-flags';
      t.nationalities.slice(0, 3).forEach((c) => flags.appendChild(flagImage(c.code)));
      row.append(avatarFor(t.name, t.tone, 'sm'), text, flags);
      // mousedown, so the pick lands before the box loses focus
      row.addEventListener('mousedown', (event) => {
        event.preventDefault();
        close();
        onPick({ name: t.name, nationalities: t.nationalities.slice(), origin: t.origin });
      });
      return row;
    }));
    const r = input.getBoundingClientRect();
    suggestBox.style.left = `${Math.max(8, Math.min(r.left - 12, window.innerWidth - 328))}px`;
    suggestBox.style.top = `${r.bottom + 10}px`;
    suggestBox.hidden = false;
  };
  input.addEventListener('focus', () => {
    // A default name is selected, so typing replaces it
    if (isDefault(input.value)) input.select();
    open();
  });
  input.addEventListener('input', open);
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
}

/* Places used to be one per airport, called "Beijing (PEK)". A city is now one place ("Beijing", which covers PEK and PKX),
   so names kept in this browser or in the account under the old form are swapped, once, for the city they belong to. */
const OLD_AIRPORT_NAME = /^\s*(.*?)\s*\(([A-Z]{3})\)\s*$/;
async function migrateAirportNames() {
  const acc = accountData;
  const names = new Set(FOUND_PLACES.map((p) => p.name));
  if (acc) [acc.profile && acc.profile.city, ...(acc.travellers || []).map((t) => t.origin)].forEach((n) => n && names.add(n));
  const old = [...names].filter((n) => OLD_AIRPORT_NAME.test(n));
  if (!old.length) return;
  const renamed = {};
  await Promise.all(old.map(async (name) => {
    const code = OLD_AIRPORT_NAME.exec(name)[2];
    const found = (await searchPlaces(code)).find((r) => r.iata === code || (r.airports || []).some((a) => a.iata === code));
    if (found && found.name !== name) renamed[name] = found;
  }));
  if (!Object.keys(renamed).length) return;
  // the browser's remembered places: the old entry goes, the city comes in its place
  Object.entries(renamed).forEach(([name, found]) => {
    const at = FOUND_PLACES.findIndex((p) => p.name === name);
    if (at >= 0) {
      const dropped = FOUND_PLACES.splice(at, 1)[0];
      const inPlaces = PLACES.indexOf(dropped);
      if (inPlaces >= 0) PLACES.splice(inPlaces, 1);
    }
    rememberPlace(found);
  });
  writeStore(FOUND_KEY, FOUND_PLACES);
  if (acc) {
    if (acc.profile && renamed[acc.profile.city]) acc.profile.city = renamed[acc.profile.city].name;
    (acc.travellers || []).forEach((t) => { if (renamed[t.origin]) t.origin = renamed[t.origin].name; });
    keepAccountPlaces(acc);
    saveAccounts();
    liveTravellers = acc.travellers.map(travellerFromSaved);
  }
}
setTimeout(() => { migrateAirportNames().catch(() => {}); }, 1500);
