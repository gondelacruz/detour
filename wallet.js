/* Detour: the documents of a trip (boarding passes, tickets, hotel bookings, insurance, booking codes).

   They sit in a section at the bottom of the itinerary page. A file is kept on the server with the trip: for a shared trip every
   person in it sees the same documents, for your own trip only you do (server/shared.py has the rules and the limits). Nothing is
   uploaded until the person presses Save, and the person must be signed in, because these are the files people keep their
   passports and tickets in.

   A document opens in a full-screen viewer made for the gate: the picture fills the screen, the booking code is large and
   copies with one press, and "Bright screen" turns the background white and asks the phone to keep the screen on, so a QR
   code scans. The page can also keep a code with no file at all (a booking reference typed in). */

const WALLET_LABELS = [
  ['boarding', 'Boarding pass'], ['ticket', 'Ticket'], ['stay', 'Hotel booking'], ['insurance', 'Insurance'], ['id', 'ID or visa'], ['other', 'Other'],
];
const WALLET_LABEL_NAME = Object.fromEntries(WALLET_LABELS);
const WALLET_MAX_SIDE = 2000;

const wallet = {
  id: '',          // the trip whose documents are loaded
  ref: '',         // how the server names it: s:<shared id> or p:<trip id>
  files: null,     // null until loaded
  limits: { file_mb: 8, files: 30 },
  error: '',
  draft: null,     // a file chosen but not saved yet: { blob, name, label, code, note, day, code_only }
  saving: false,
  node: null,
  view: null,      // the open viewer: { index, bright, edit, confirm, lock }
};

const walletBusy = { loading: false };

function walletRef(doc) {
  return doc.shared ? `s:${doc.shared.id}` : `p:${doc.id}`;
}

function walletUrl(path) {
  return `/api/${path}`;
}

/* ---------- loading ---------- */

function walletEnter(id) {
  Object.assign(wallet, { id, ref: '', files: null, error: '', draft: null, saving: false });
  walletClose();
  walletLoad();
}

async function walletLoad() {
  const doc = itinGet(wallet.id);
  if (!doc || !authUser() || (typeof ipItem !== 'undefined' && ipItem && ipItem.sample) || walletBusy.loading) return;
  const ref = walletRef(doc);
  if (wallet.ref !== ref) { wallet.ref = ref; wallet.files = null; }
  walletBusy.loading = true;
  const asked = wallet.id;
  const res = await authCall('GET', `trips/${encodeURIComponent(ref)}/files`);
  walletBusy.loading = false;
  if (asked !== wallet.id) return;
  if (res.ok) {
    wallet.files = res.data.files;
    wallet.limits = res.data.limits || wallet.limits;
    wallet.error = '';
  } else if (wallet.files === null) {
    wallet.files = [];
    wallet.error = res.status === 404 ? '' : authProblem(res, 'The documents could not be loaded.');
  }
  walletDraw();
  if (wallet.view) walletViewDraw();
}

function walletRefresh() {
  if (wallet.id && !wallet.draft && !wallet.saving) walletLoad();
}

// Sharing started, or stopped, or the trip changed: the documents now live under another name on the server
document.addEventListener('detour:itinerary-synced', (event) => {
  if (event.detail.id !== wallet.id) return;
  const doc = itinGet(wallet.id);
  if (doc && walletRef(doc) !== wallet.ref) walletLoad();
});

/* ---------- the section on the page ---------- */

function walletIcon(mime) {
  if (mime === 'application/pdf') return 'PDF';
  if (mime === 'text/calendar') return 'ICS';
  if (mime === 'application/vnd.apple.pkpass') return 'PASS';
  if (mime === 'text/plain') return 'TXT';
  if (mime === 'image/heic') return 'HEIC';
  return 'FILE';
}

function walletBytes(n) {
  return n < 1024 * 100 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;
}

function ipWallet(doc) {
  const section = ipNode('section', 'ip-sec wl');
  wallet.node = section;
  walletDraw(doc);
  return section;
}

function walletDraw(docIn) {
  const section = wallet.node;
  if (!section || !section.isConnected) return;
  const doc = docIn || itinGet(wallet.id);
  section.replaceChildren();
  section.appendChild(el('h2', 'Documents and codes'));
  section.appendChild(ipNode('p', 'ip-sub', 'Boarding passes, tickets, hotel bookings, insurance, booking codes. '
    + (doc && doc.shared ? 'Everyone on this trip can see them.' : 'Only you can see them. If you share the trip, the people in it can too.')));

  if (typeof ipItem !== 'undefined' && ipItem && ipItem.sample) {
    section.appendChild(ipNode('p', 'wl-note', 'Example trips cannot hold documents. Documents can be added to your own trips.'));
    return;
  }
  if (!authUser()) {
    section.appendChild(ipNode('p', 'wl-note', 'Log in to keep your documents here. They are saved to your account, and a shared trip\'s documents are shared with its people.'));
    const login = ipNode('button', 'ip-primary is-small', 'Log in or register');
    login.type = 'button';
    login.addEventListener('click', () => openAccountPop());
    section.appendChild(login);
    return;
  }
  if (wallet.error) section.appendChild(ipNode('p', 'sh-error', wallet.error));

  if (wallet.files === null) {
    section.appendChild(ipNode('p', 'wl-note', 'Loading your documents…'));
  } else if (wallet.files.length) {
    const grid = ipNode('div', 'wl-grid');
    wallet.files.forEach((file, i) => grid.appendChild(walletCard(file, i, doc)));
    section.appendChild(grid);
  }

  if (wallet.draft) {
    section.appendChild(walletForm(doc));
    return;
  }
  if (wallet.files !== null) {
    const full = wallet.files.length >= wallet.limits.files;
    const add = ipNode('div', 'wl-add');
    if (!wallet.files.length) add.appendChild(ipNode('p', 'wl-empty', 'Nothing here yet. Add the boarding pass now and it is one tap away at the airport.'));
    const row = ipNode('div', 'wl-addrow');
    const pick = walletPicker('Add a file', 'file', 'image/*,application/pdf,.pdf,.pkpass,.ics,.txt', false);
    const shot = walletPicker('Take a photo', 'camera', 'image/*', true);
    const code = ipNode('button', 'ip-ghost');
    code.type = 'button';
    code.append(ipIcon('code'), document.createTextNode('Add a code'));
    code.addEventListener('click', () => {
      wallet.draft = { blob: null, name: '', label: 'boarding', code: '', note: '', day: '', code_only: true };
      walletDraw();
      const first = wallet.node.querySelector('.wl-form input');
      if (first) first.focus();
    });
    [pick, shot, code].forEach((b) => { b.disabled = full; row.appendChild(b); });
    add.appendChild(row);
    add.appendChild(ipNode('p', 'wl-hint', full ? `A trip can have ${wallet.limits.files} documents.` : `Photos, PDFs, Apple Wallet passes and calendar files, up to ${wallet.limits.file_mb} MB each. You can also drop a file here.`));
    walletDrop(add);
    section.appendChild(add);
  }
}

// A button that opens the file picker (or the camera on a phone)
function walletPicker(text, icon, accept, camera) {
  const label = ipNode('label', 'ip-ghost wl-pick');
  const input = el('input');
  input.type = 'file';
  input.accept = accept;
  if (camera) input.setAttribute('capture', 'environment');
  input.hidden = true;
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    input.value = '';
    if (file) walletChoose(file);
  });
  label.append(ipIcon(icon), document.createTextNode(text), input);
  Object.defineProperty(label, 'disabled', { set(v) { input.disabled = v; label.classList.toggle('is-disabled', v); } });
  return label;
}

function walletDrop(zone) {
  ['dragenter', 'dragover'].forEach((type) => zone.addEventListener(type, (event) => { event.preventDefault(); zone.classList.add('is-over'); }));
  ['dragleave', 'drop'].forEach((type) => zone.addEventListener(type, () => zone.classList.remove('is-over')));
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) walletChoose(file);
  });
}

function walletChoose(file) {
  if (file.size > wallet.limits.file_mb * 1048576) {
    wallet.error = `That file is ${walletBytes(file.size)}. Files can be at most ${wallet.limits.file_mb} MB.`;
    walletDraw();
    return;
  }
  wallet.error = '';
  const guess = /boarding|pass|bcbp/i.test(file.name) ? 'boarding' : /hotel|booking|reservation/i.test(file.name) ? 'stay' : /insur/i.test(file.name) ? 'insurance' : /ticket|train|eticket/i.test(file.name) ? 'ticket' : 'boarding';
  wallet.draft = { blob: file, name: file.name || 'photo.jpg', label: guess, code: '', note: '', day: '', code_only: false };
  walletDraw();
  const code = wallet.node.querySelector('.wl-form input[name="code"]');
  if (code) code.focus();
}

function walletForm(doc) {
  const draft = wallet.draft;
  const form = ipNode('form', 'ip-form wl-form');
  if (draft.blob && draft.blob.type.startsWith('image/')) {
    const img = ipNode('img', 'wl-preview');
    img.alt = 'Preview';
    const url = URL.createObjectURL(draft.blob);
    img.src = url;
    img.addEventListener('load', () => URL.revokeObjectURL(url));
    form.appendChild(img);
  } else if (draft.blob) {
    form.appendChild(ipNode('div', 'wl-file', `${draft.name} · ${walletBytes(draft.blob.size)}`));
  }
  const field = (label, make) => {
    const wrap = ipNode('label');
    const control = make();
    wrap.append(ipNode('span', '', label), control);
    form.appendChild(wrap);
    return control;
  };
  field('What is it', () => {
    const select = el('select');
    WALLET_LABELS.forEach(([key, text]) => {
      const o = el('option', text);
      o.value = key;
      select.appendChild(o);
    });
    select.value = draft.label;
    select.addEventListener('change', () => { draft.label = select.value; });
    return select;
  });
  field('Booking code (optional)', () => {
    const input = el('input');
    input.name = 'code';
    input.type = 'text';
    input.maxLength = 60;
    input.placeholder = 'For example 6XK2LP';
    input.autocomplete = 'off';
    input.autocapitalize = 'characters';
    input.value = draft.code;
    input.addEventListener('input', () => { draft.code = input.value; });
    return input;
  });
  field('Note (optional)', () => {
    const input = el('input');
    input.type = 'text';
    input.maxLength = 160;
    input.placeholder = draft.code_only ? 'For example Seat 14A, gate opens 18:20' : 'For example Ana\'s pass, seat 14A';
    input.value = draft.note;
    input.addEventListener('input', () => { draft.note = input.value; });
    return input;
  });
  if (doc && doc.days.length) {
    field('Which day (optional)', () => {
      const select = el('select');
      const none = el('option', 'The whole trip');
      none.value = '';
      select.appendChild(none);
      doc.days.forEach((d, i) => {
        const o = el('option', `Day ${i + 1}${d.stop ? ` · ${itinTown(d.stop)}` : ''}`);
        o.value = d.id;
        select.appendChild(o);
      });
      select.value = draft.day;
      select.addEventListener('change', () => { draft.day = select.value; });
      return select;
    });
  }
  if (wallet.error) form.appendChild(ipNode('p', 'sh-error', wallet.error));
  const row = ipNode('div', 'ip-actions wl-formactions');
  const save = ipNode('button', 'ip-primary is-small', wallet.saving ? 'Saving…' : 'Save');
  save.type = 'submit';
  save.disabled = wallet.saving;
  const cancel = ipNode('button', 'ip-ghost is-small', 'Cancel');
  cancel.type = 'button';
  cancel.disabled = wallet.saving;
  cancel.addEventListener('click', () => { wallet.draft = null; wallet.error = ''; walletDraw(); });
  row.append(save, cancel);
  form.appendChild(row);
  form.addEventListener('submit', (event) => { event.preventDefault(); walletSave(); });
  return form;
}

// Photos are made smaller before they are sent: a phone photo is several megabytes, a boarding pass needs two thousand pixels
async function walletShrink(blob) {
  if (!blob.type.startsWith('image/') || blob.type === 'image/gif' || (blob.size < 1500000 && blob.type !== 'image/heic')) return blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, WALLET_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const out = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    return out && out.size < blob.size ? out : blob;
  } catch (error) {
    return blob;            // the browser cannot read it (some HEIC): send it as it is
  }
}

async function walletSave() {
  const draft = wallet.draft;
  if (!draft || wallet.saving) return;
  if (draft.code_only && !draft.code.trim() && !draft.note.trim()) {
    wallet.error = 'Type the code, or a note about it.';
    walletDraw();
    return;
  }
  wallet.saving = true;
  wallet.error = '';
  walletDraw();
  let blob = draft.blob;
  let name = draft.name;
  if (draft.code_only) {
    blob = new Blob([`${WALLET_LABEL_NAME[draft.label]}\n${draft.code}\n${draft.note}\n`], { type: 'text/plain' });
    name = `${WALLET_LABEL_NAME[draft.label]}${draft.code ? ` ${draft.code}` : ''}.txt`;
  } else {
    blob = await walletShrink(blob);
    if (blob !== draft.blob) name = name.replace(/\.[A-Za-z0-9]+$/, '') + '.jpg';
  }
  let res = { ok: false, status: 0, data: null };
  try {
    const response = await fetch(walletUrl(`trips/${encodeURIComponent(wallet.ref)}/files`), {
      method: 'POST',
      headers: {
        'Content-Type': blob.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(name),
        'X-Label': draft.label,
        'X-Code': encodeURIComponent(draft.code.trim()),
        'X-Note': encodeURIComponent(draft.note.trim()),
        'X-Day': draft.day,
      },
      body: blob,
    });
    let data = null;
    try { data = await response.json(); } catch (error) { data = null; }
    res = { ok: response.ok, status: response.status, data };
  } catch (error) {
    res = { ok: false, status: 0, data: null };
  }
  wallet.saving = false;
  if (!res.ok) {
    wallet.error = authProblem(res, 'The document could not be saved.');
    walletDraw();
    return;
  }
  wallet.draft = null;
  wallet.files = [...(wallet.files || []), res.data];
  walletDraw();
}

function walletCard(file, i) {
  const card = ipNode('article', 'wl-card');
  const open = ipNode('button', 'wl-open');
  open.type = 'button';
  open.setAttribute('aria-label', `Open ${file.name}`);
  open.addEventListener('click', () => walletOpen(i));
  const thumb = ipNode('span', 'wl-thumb');
  if (file.image) {
    const img = ipNode('img');
    img.loading = 'lazy';
    img.alt = '';
    img.src = walletUrl(`files/${file.id}`);
    thumb.appendChild(img);
  } else {
    thumb.append(ipNode('b', '', walletIcon(file.mime)));
  }
  open.appendChild(thumb);
  const body = ipNode('span', 'wl-body');
  body.appendChild(ipNode('small', '', WALLET_LABEL_NAME[file.label] || 'Document'));
  body.appendChild(ipNode('strong', '', file.code || file.name));
  if (file.note) body.appendChild(ipNode('em', '', file.note));
  const doc = itinGet(wallet.id);
  const day = doc && file.day ? doc.days.findIndex((d) => d.id === file.day) : -1;
  const meta = [day >= 0 ? `Day ${day + 1}` : '', file.by].filter(Boolean).join(' · ');
  if (meta) body.appendChild(ipNode('span', 'wl-meta', meta));
  open.appendChild(body);
  card.appendChild(open);
  if (file.code) {
    const copy = ipNode('button', 'wl-copy');
    copy.type = 'button';
    copy.setAttribute('aria-label', `Copy code ${file.code}`);
    copy.appendChild(ipIcon('copy'));
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(file.code); } catch (error) { /* the viewer has the code selectable */ }
      copy.replaceChildren(ipIcon('check'));
      setTimeout(() => copy.replaceChildren(ipIcon('copy')), 1500);
    });
    card.appendChild(copy);
  }
  return card;
}

/* ---------- the viewer ---------- */

function walletOpen(index) {
  walletClose();
  wallet.view = { index, bright: false, edit: false, confirm: false, lock: null, node: null, error: '' };
  const overlay = ipNode('div', 'wl-view');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Document');
  document.body.appendChild(overlay);
  document.body.classList.add('wl-open');
  wallet.view.node = overlay;
  wallet.view.key = (event) => {
    if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (event.key === 'Escape') walletClose();
    else if (event.key === 'ArrowLeft') walletStep(-1);
    else if (event.key === 'ArrowRight') walletStep(1);
  };
  document.addEventListener('keydown', wallet.view.key);
  walletViewDraw();
}

function walletStep(by) {
  const view = wallet.view;
  if (!view || !wallet.files || wallet.files.length < 2) return;
  view.index = (view.index + by + wallet.files.length) % wallet.files.length;
  view.edit = false;
  view.confirm = false;
  walletViewDraw();
}

async function walletKeepAwake(on) {
  const view = wallet.view;
  if (!view) return;
  try {
    if (on && navigator.wakeLock) view.lock = await navigator.wakeLock.request('screen');
    else if (view.lock) { await view.lock.release(); view.lock = null; }
  } catch (error) {
    view.lock = null;       // not allowed here: the white screen still helps
  }
}

function walletClose() {
  const view = wallet.view;
  if (!view) return;
  walletKeepAwake(false);
  document.removeEventListener('keydown', view.key);
  if (view.node) view.node.remove();
  document.body.classList.remove('wl-open');
  wallet.view = null;
}

function walletViewDraw() {
  const view = wallet.view;
  if (!view || !view.node) return;
  const files = wallet.files || [];
  const file = files[view.index];
  const box = view.node;
  box.replaceChildren();
  box.classList.toggle('is-bright', view.bright);
  if (!file) { walletClose(); return; }

  const bar = ipNode('div', 'wl-bar');
  const title = ipNode('div', 'wl-title');
  title.append(ipNode('small', '', `${WALLET_LABEL_NAME[file.label] || 'Document'}${files.length > 1 ? ` · ${view.index + 1} of ${files.length}` : ''}`), ipNode('strong', '', file.name));
  const close = ipNode('button', 'wl-x');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close');
  close.appendChild(ipIcon('close'));
  close.addEventListener('click', walletClose);
  bar.append(title, close);

  const stage = ipNode('div', 'wl-stage');
  const url = walletUrl(`files/${file.id}`);
  if (file.image) {
    const img = ipNode('img');
    img.alt = file.name;
    img.src = url;
    stage.appendChild(img);
  } else if (file.mime === 'application/pdf') {
    const frame = ipNode('iframe');
    frame.src = url;
    frame.title = file.name;
    stage.appendChild(frame);
  } else {
    const open = ipNode('div', 'wl-nopreview');
    open.append(ipNode('b', '', walletIcon(file.mime)), ipNode('p', '', file.mime === 'application/vnd.apple.pkpass' ? 'An Apple Wallet pass. Download it and open it on an iPhone to add it to Wallet.' : 'This file cannot be shown here.'));
    stage.appendChild(open);
  }
  if (files.length > 1) {
    [['prev', -1, 'left'], ['next', 1, 'right']].forEach(([cls, by, icon]) => {
      const b = ipNode('button', `wl-nav is-${cls}`);
      b.type = 'button';
      b.setAttribute('aria-label', by < 0 ? 'Previous document' : 'Next document');
      b.appendChild(ipIcon(icon));
      b.addEventListener('click', () => walletStep(by));
      stage.appendChild(b);
    });
  }

  const info = ipNode('div', 'wl-info');
  if (view.edit) {
    info.appendChild(walletEditForm(file));
  } else {
    if (file.code) {
      const code = ipNode('button', 'wl-bigcode');
      code.type = 'button';
      code.title = 'Press to copy';
      code.append(ipNode('span', '', file.code), ipIcon('copy'));
      code.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(file.code); } catch (error) { /* selectable below */ }
        code.classList.add('is-copied');
        setTimeout(() => code.classList.remove('is-copied'), 1400);
      });
      info.appendChild(code);
    }
    if (file.note) info.appendChild(ipNode('p', 'wl-note-text', file.note));
    info.appendChild(ipNode('p', 'wl-by', `Added by ${file.by} · ${collabAgoSafe(file.at)} · ${walletBytes(file.size)}`));
    const tools = ipNode('div', 'wl-tools');
    const bright = ipNode('button', 'ip-ghost is-small');
    bright.type = 'button';
    bright.setAttribute('aria-pressed', String(view.bright));
    bright.append(ipIcon('sun'), document.createTextNode(view.bright ? 'Normal screen' : 'Bright screen'));
    bright.addEventListener('click', () => { view.bright = !view.bright; walletKeepAwake(view.bright); walletViewDraw(); });
    const dl = ipNode('a', 'ip-ghost is-small');
    dl.href = url;
    dl.download = file.name;
    dl.append(ipIcon('download'), document.createTextNode('Download'));
    const edit = ipNode('button', 'ip-ghost is-small', 'Edit');
    edit.type = 'button';
    edit.addEventListener('click', () => { view.edit = true; walletViewDraw(); });
    const del = ipNode('button', 'ip-ghost is-small is-danger');
    del.type = 'button';
    del.append(ipIcon('trash'), document.createTextNode(view.confirm ? 'Remove for everyone?' : 'Remove'));
    del.addEventListener('click', async () => {
      if (!view.confirm) { view.confirm = true; walletViewDraw(); return; }
      const res = await authCall('DELETE', `files/${file.id}`);
      if (!res.ok && res.status !== 404) { view.error = authProblem(res, 'It could not be removed.'); view.confirm = false; walletViewDraw(); return; }
      wallet.files = wallet.files.filter((f) => f.id !== file.id);
      if (!wallet.files.length) { walletClose(); walletDraw(); return; }
      view.index = Math.min(view.index, wallet.files.length - 1);
      view.confirm = false;
      walletDraw();
      walletViewDraw();
    });
    tools.append(bright, dl, edit, del);
    info.appendChild(tools);
    if (view.error) info.appendChild(ipNode('p', 'sh-error', view.error));
  }
  box.append(bar, stage, info);
}

function collabAgoSafe(iso) {
  return typeof collabAgo === 'function' ? collabAgo(iso) : '';
}

function walletEditForm(file) {
  const view = wallet.view;
  const form = ipNode('form', 'ip-form wl-edit');
  const draft = { label: file.label, code: file.code, note: file.note, name: file.name };
  const add = (label, control) => { const w = ipNode('label'); w.append(ipNode('span', '', label), control); form.appendChild(w); return control; };
  const select = el('select');
  WALLET_LABELS.forEach(([k, t]) => { const o = el('option', t); o.value = k; select.appendChild(o); });
  select.value = draft.label;
  add('What is it', select);
  const text = (key, max) => { const i = el('input'); i.type = 'text'; i.maxLength = max; i.value = draft[key]; i.addEventListener('input', () => { draft[key] = i.value; }); return i; };
  add('Name', text('name', 80));
  add('Booking code', text('code', 60));
  add('Note', text('note', 160));
  const row = ipNode('div', 'ip-actions');
  const save = ipNode('button', 'ip-primary is-small', 'Save');
  save.type = 'submit';
  const cancel = ipNode('button', 'ip-ghost is-small', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => { view.edit = false; walletViewDraw(); });
  row.append(save, cancel);
  form.appendChild(row);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    draft.label = select.value;
    save.disabled = true;
    const res = await authCall('PATCH', `files/${file.id}`, draft);
    if (!res.ok) { view.error = authProblem(res, 'It could not be saved.'); view.edit = false; walletViewDraw(); return; }
    Object.assign(file, draft);
    view.edit = false;
    view.error = '';
    walletDraw();
    walletViewDraw();
  });
  return form;
}
