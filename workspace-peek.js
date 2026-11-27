/* The itinerary page: pointing at a place on a day, or pressing it, shows pictures of it on the card at the side (where the city's photo or
   the map is). Pointing shows them while the mouse is there; pressing keeps them until another place is pressed or the cross is used.
   The pictures come from Wikipedia (pictures.js). When no page about the place itself is found, the town's pictures are shown and the card
   says so. Only places a page is likely to know are looked up: sights, museums, walks, viewpoints, markets and day trips. */

const IP_PEEK_KINDS = ['sight', 'museum', 'walk', 'view', 'market', 'trip', 'food'];
const ipPeek = { id: null, name: '', town: '', pinned: false, shown: 0, data: null, run: 0, timer: 0, box: null };

function ipPeekBuild() {
  const box = ipNode('div', 'ip-peek');
  box.hidden = true;
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'Pictures of the place');
  const main = ipNode('div', 'ip-peek-main');
  const prev = ipNode('button', 'ip-peek-step is-prev');
  prev.type = 'button';
  prev.setAttribute('aria-label', 'Previous picture');
  prev.textContent = '‹';
  const next = ipNode('button', 'ip-peek-step is-next');
  next.type = 'button';
  next.setAttribute('aria-label', 'Next picture');
  next.textContent = '›';
  prev.addEventListener('click', () => ipPeekStep(-1));
  next.addEventListener('click', () => ipPeekStep(1));
  main.append(prev, next, ipNode('span', 'ip-peek-count'));
  const info = ipNode('div', 'ip-peek-info');
  info.append(ipNode('small', 'ip-peek-where'), ipNode('strong', 'ip-peek-name'), ipNode('span', 'ip-peek-note'));
  const thumbs = ipNode('div', 'ip-peek-thumbs');
  const close = ipNode('button', 'ip-peek-close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close the pictures');
  close.textContent = '×';
  close.addEventListener('click', () => ipPeekHide());
  box.append(main, info, thumbs, close);
  ipPeek.box = box;
  return box;
}

// Makes a place on the page react to the mouse (and to the keyboard reaching it). `pin`: pressing it keeps the pictures.
function ipPeekWire(node, it, town, pin) {
  if (!IP_PEEK_KINDS.includes(it.kind) || !it.name) return;
  node.classList.add('has-peek');
  const start = () => ipPeekHover(it, town);
  node.addEventListener('mouseenter', start);
  node.addEventListener('focusin', start);
  node.addEventListener('mouseleave', ipPeekLeave);
  node.addEventListener('focusout', ipPeekLeave);
  if (pin) {
    node.addEventListener('click', (event) => {
      if (event.target.closest('a, button, input, select, textarea, label, form')) return;      // its own buttons and links do their own thing
      ipPeekPin(it, town);
    });
  }
}

function ipPeekHover(it, town) {
  clearTimeout(ipPeek.timer);
  if (ipPeek.pinned) return;                                      // a pressed place stays until another is pressed
  ipPeek.timer = setTimeout(() => ipPeekShow(it, town, false), 140);    // not for a mouse only passing by
}

function ipPeekLeave() {
  clearTimeout(ipPeek.timer);
  if (ipPeek.pinned || !ipPeek.id) return;
  ipPeek.timer = setTimeout(() => { if (!ipPeek.pinned) ipPeekHide(); }, 160);
}

function ipPeekPin(it, town) {
  clearTimeout(ipPeek.timer);
  if (ipPeek.pinned && ipPeek.id === it.id) { ipPeekHide(); return; }
  ipPeekShow(it, town, true);
}

function ipPeekMark() {
  if (!ipUi.main) return;
  ipUi.main.querySelectorAll('.ip-it.is-peeked').forEach((li) => li.classList.remove('is-peeked'));
  if (ipPeek.pinned && ipPeek.id) {
    const li = ipUi.main.querySelector(`.ip-it[data-id="${ipPeek.id}"]`);
    if (li) li.classList.add('is-peeked');
  }
}

function ipPeekShow(it, town, pinned) {
  const box = ipPeek.box;
  if (!box || !ipUi.media) return;
  const token = ++ipPeek.run;
  Object.assign(ipPeek, { id: it.id || it.name, name: it.name, town, pinned, shown: 0, data: null });
  box.hidden = false;
  box.classList.toggle('is-pinned', pinned);
  box.classList.add('is-loading');
  ipUi.media.classList.add('is-peek');
  box.querySelector('.ip-peek-where').textContent = [IP_KIND[it.kind] || '', town].filter(Boolean).join(' · ');
  box.querySelector('.ip-peek-name').textContent = it.name;
  box.querySelector('.ip-peek-note').textContent = 'Looking for pictures…';
  ipPeekPaint();
  ipPeekMark();
  const own = typeof itinCleanPhoto === 'function' ? itinCleanPhoto(it.photo) : '';
  const look = own ? Promise.resolve({ title: it.name, images: [own], exact: true, google: true })
    : loadPlacePictures(it.name, town).then((data) => (it.kind === 'food' && data && !data.exact ? { title: '', images: [], exact: false, food: true } : data));
  look.then((data) => {
    if (token !== ipPeek.run) return;                              // another place was pointed at while this loaded
    ipPeek.data = data;
    ipPeek.shown = 0;
    box.classList.remove('is-loading');
    ipPeekPaint();
  });
}

function ipPeekHide() {
  clearTimeout(ipPeek.timer);
  ipPeek.run += 1;
  Object.assign(ipPeek, { id: null, pinned: false, data: null, shown: 0 });
  if (ipPeek.box) ipPeek.box.hidden = true;
  if (ipUi.media) ipUi.media.classList.remove('is-peek');
  ipPeekMark();
}

function ipPeekStep(by) {
  const list = (ipPeek.data && ipPeek.data.images) || [];
  if (list.length < 2) return;
  ipPeek.shown = (ipPeek.shown + by + list.length) % list.length;
  ipPeekPaint();
}

// Draws the picture, its count, the little pictures under it and what the pictures are of
function ipPeekPaint() {
  const box = ipPeek.box;
  if (!box) return;
  const data = ipPeek.data;
  const list = (data && data.images) || [];
  const main = box.querySelector('.ip-peek-main');
  const note = box.querySelector('.ip-peek-note');
  const thumbs = box.querySelector('.ip-peek-thumbs');
  main.style.backgroundImage = list.length ? `url("${list[ipPeek.shown]}")` : '';
  main.classList.toggle('is-empty', !list.length);
  main.querySelector('.ip-peek-count').textContent = list.length > 1 ? `${ipPeek.shown + 1}/${list.length}` : '';
  main.querySelectorAll('.ip-peek-step').forEach((b) => { b.hidden = list.length < 2; });
  thumbs.replaceChildren();
  list.forEach((url, i) => {
    const b = ipNode('button', `ip-peek-thumb${i === ipPeek.shown ? ' is-on' : ''}`);
    b.type = 'button';
    b.setAttribute('aria-label', `Picture ${i + 1}`);
    b.style.backgroundImage = `url("${url}")`;
    b.addEventListener('click', () => { ipPeek.shown = i; ipPeekPaint(); });
    b.addEventListener('mouseenter', () => { if (ipPeek.shown !== i) { ipPeek.shown = i; ipPeekPaint(); } });
    thumbs.appendChild(b);
  });
  if (!data) return;                                                // still looking: the note says so
  if (data.food) note.textContent = 'No picture of this place yet. Places found with Search restaurants nearby come with Google\'s picture.';
  else if (!list.length) note.textContent = 'No pictures could be loaded just now.';
  else if (data.google) note.textContent = 'Picture from Google Maps';
  else if (data.exact) note.textContent = `Pictures from Wikipedia: ${data.title}`;
  else note.textContent = `No page about this place was found, so these are pictures of ${data.title || ipPeek.town}. From Wikipedia.`;
}

// After the page is drawn again: a pressed place that is no longer there lets go of the card
function ipPeekSync() {
  if (!ipPeek.id) return;
  if (ipPeek.pinned && ipUi.main && !ipUi.main.querySelector(`.ip-it[data-id="${ipPeek.id}"]`)) { ipPeekHide(); return; }
  if (!ipPeek.pinned) ipPeekHide();                                // the page changed under the mouse: whatever was pointed at is gone
  else ipPeekMark();
}
