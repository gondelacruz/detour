/* ---------- no zooming the page on a phone ---------- */
/* Only the maps zoom (Leaflet handles their pinch). The page never zooms: not with two fingers, not with a double tap, and never
   on its own when a box is tapped (inputs are 16px on a phone, see styles.css, so the browser has no reason to). */
(function noPageZoom() {
  const onMap = (event) => event.target && event.target.closest && event.target.closest('.leaflet-container');
  ['gesturestart', 'gesturechange'].forEach((name) => document.addEventListener(name, (event) => {
    if (!onMap(event)) event.preventDefault();
  }, { passive: false }));
  document.addEventListener('touchmove', (event) => {
    if (event.touches && event.touches.length > 1 && !onMap(event)) event.preventDefault();
  }, { passive: false });
})();

/* ---------- pop-ups own the scroll ---------- */
/* While a pop-up or drawer is open, the page behind it does not scroll: wheel and touch movement over the pop-up scrolls the
   pop-up (or nothing, when it is short), never the page. */
const POPUP_SELECTORS = '.rvt-drawer:not([hidden]), .itin-overlay, .deck-overlay, .sh-overlay, .wl-view';
(function popupScrollLock() {
  const root = document.documentElement;
  const sync = () => {
    const open = !!document.querySelector(POPUP_SELECTORS);
    root.classList.toggle('popup-open', open);
  };
  new MutationObserver(sync).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  sync();
  // A pop-up that cannot scroll in the direction asked must not hand the movement to the page
  const stop = (event) => {
    const pop = event.target.closest && event.target.closest(POPUP_SELECTORS);
    if (!pop) return;
    let node = event.target;
    while (node && node !== pop.parentNode) {
      if (node.scrollHeight > node.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(node).overflowY)) return;
      node = node.parentNode;
    }
    event.preventDefault();
  };
  document.addEventListener('wheel', stop, { passive: false });
  document.addEventListener('touchmove', stop, { passive: false });
})();

/* ---------- the phone menu: Plan a trip and Review my plans, with their pages ---------- */
(function phoneMenu() {
  const bar = document.querySelector('.topbar');
  const logo = bar && bar.querySelector('.logo');
  if (!logo) return;
  const ICON_MENU = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
  const ICON_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mnav-btn';
  button.setAttribute('aria-label', 'Open menu');
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = ICON_MENU;
  bar.insertBefore(button, logo);

  const nav = document.createElement('div');
  nav.className = 'mnav';
  nav.setAttribute('role', 'dialog');
  nav.setAttribute('aria-label', 'Menu');
  const back = document.createElement('div');
  back.className = 'mnav-back';
  const panel = document.createElement('nav');
  panel.className = 'mnav-panel';
  nav.append(back, panel);
  document.body.appendChild(nav);

  const items = []; // { node, view, sub }
  const group = (title, headHref, view, source, attr) => {
    const h = document.createElement('h3');
    h.textContent = '';
    const head = document.createElement('a');
    head.className = 'mnav-head';
    head.href = headHref;
    head.textContent = title;
    const list = document.createElement('ul');
    document.querySelectorAll(source).forEach((src) => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = `#${view}/${src.dataset[attr]}`;
      a.textContent = src.textContent.trim();
      li.appendChild(a);
      list.appendChild(li);
      items.push({ node: a, view, sub: src.dataset[attr], also: (src.dataset.also || '').split(' ') });
    });
    panel.append(head, list);
    items.push({ node: head, view, sub: null });
  };

  const top = document.createElement('div');
  top.className = 'mnav-top';
  const mark = document.createElement('a');
  mark.className = 'logo';
  mark.href = '#home';
  mark.textContent = 'DETOUR';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'mnav-close';
  close.setAttribute('aria-label', 'Close menu');
  close.innerHTML = ICON_X;
  top.append(mark, close);
  panel.appendChild(top);
  group('Plan a trip', '#plan/dashboard', 'plan', '[data-view="plan"] [data-tool]', 'tool');
  group('Review my plans', '#review/trips', 'review', '[data-view="review"] [data-review]', 'review');
  group('Account', '#account/profile', 'account', '[data-view="account"] [data-account]', 'account');

  const mark_current = () => {
    const [view, sub] = location.hash.replace('#', '').split('/');
    items.forEach(({ node, view: v, sub: s, also = [] }) => {
      const here = sub || (view === 'plan' ? 'dashboard' : view === 'account' ? 'profile' : 'trips');
      const on = s ? v === view && (here === s || also.includes(here)) : false;
      if (on) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
    });
  };
  const setOpen = (open) => {
    nav.classList.toggle('is-open', open);
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    document.documentElement.classList.toggle('popup-open', open || !!document.querySelector(POPUP_SELECTORS));
    if (open) mark_current();
  };
  button.addEventListener('click', () => setOpen(!nav.classList.contains('is-open')));
  back.addEventListener('click', () => setOpen(false));
  close.addEventListener('click', () => setOpen(false));
  panel.addEventListener('click', (event) => { if (event.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setOpen(false); });
  window.addEventListener('hashchange', () => setOpen(false));
  window.matchMedia('(min-width: 761px)').addEventListener('change', () => setOpen(false));

  /* In the installed app (not the browser) a swipe to the right opens this menu, and a swipe to the left closes it, instead of
     the phone's own go-back-a-page gesture. It starts at the left edge, or anywhere that does not scroll or drag by itself
     (a map, a picture album, a text box, a row that scrolls sideways). */
  const installed = () => navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  const phoneNow = () => window.matchMedia('(max-width: 760px)').matches;
  const EDGE = 28;
  let swipe = null;
  const ownsSwipe = (node) => {
    for (let n = node; n && n !== document.body; n = n.parentElement) {
      if (n.matches && n.matches('.leaflet-container, .album, input, textarea, select, [contenteditable], .ip-grip, .dash-card[draggable="true"]')) return true;
      if (n.scrollWidth > n.clientWidth + 2 && /(auto|scroll)/.test(getComputedStyle(n).overflowX)) return true;
    }
    return false;
  };
  document.addEventListener('touchstart', (event) => {
    swipe = null;
    if (!installed() || !phoneNow() || event.touches.length !== 1) return;
    const t = event.touches[0];
    const isOpen = nav.classList.contains('is-open');
    // another pop-up or drawer is open: leave the swipe to it
    if (!isOpen && document.querySelector(POPUP_SELECTORS)) return;
    const edge = t.clientX <= EDGE;
    if (!isOpen && !edge && ownsSwipe(event.target)) return;
    swipe = { x: t.clientX, y: t.clientY, edge, isOpen, done: false };
  }, { passive: true });
  document.addEventListener('touchmove', (event) => {
    if (!swipe || swipe.done) return;
    const t = event.touches[0];
    const dx = t.clientX - swipe.x;
    const dy = t.clientY - swipe.y;
    if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) { swipe = null; return; }   // scrolling the page
    // from the edge the phone would go back a page: this takes the gesture over
    if (swipe.edge && dx > 6 && event.cancelable) event.preventDefault();
    if (!swipe.isOpen && dx > 56 && dx > Math.abs(dy) * 1.5) { swipe.done = true; setOpen(true); }
    else if (swipe.isOpen && dx < -56 && -dx > Math.abs(dy) * 1.5) { swipe.done = true; setOpen(false); }
  }, { passive: false });
  document.addEventListener('touchend', () => { swipe = null; }, { passive: true });
})();

/* ---------- on a phone the page-level AI bar is the last thing in the page, like Find destinations' ---------- */
(function dockOnPhones() {
  const main = document.querySelector('main.content');
  const media = window.matchMedia('(max-width: 760px)');
  const place = () => {
    const dock = document.querySelector('.helper-float');
    if (!dock || !main) return;
    if (media.matches && dock.parentNode !== main) main.appendChild(dock);
    else if (!media.matches && dock.parentNode === main) document.body.appendChild(dock);
  };
  place();
  media.addEventListener('change', place);
})();

/* ---------- on a phone every AI bar just says "Ask anything"; laptops keep their longer examples ---------- */
(function shortPlaceholders() {
  const media = window.matchMedia('(max-width: 760px)');
  const SELECTOR = '.ai-bar textarea, .ai-bar input, .plan-composer textarea, #plan-text';
  const apply = () => {
    document.querySelectorAll(SELECTOR).forEach((box) => {
      const now = box.getAttribute('placeholder');
      if (now === null) return;
      if (box.dataset.longPlaceholder === undefined && now !== 'Ask anything') box.dataset.longPlaceholder = now;
      const long = box.dataset.longPlaceholder;
      if (long === undefined) return;
      const want = media.matches ? 'Ask anything' : long;
      if (now !== want) box.setAttribute('placeholder', want);
    });
  };
  apply();
  media.addEventListener('change', apply);
  window.addEventListener('hashchange', () => setTimeout(apply, 0));
  new MutationObserver(apply).observe(document.body, { childList: true, subtree: true });
})();
