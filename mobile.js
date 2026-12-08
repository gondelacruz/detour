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

/* ---------- phones: a place opened from a map is a page of its own ----------
   A destination picked on the Book flights map (#dest-summary) or a country pressed on Explore the map (.float-card.is-pinned)
   fills the screen like a new page. Its back arrow, a swipe to the right, or the phone's own back all return to the map.
   Back from a destination takes that last pick off; "Find a second destination" goes back to the map with the pick kept,
   ready for the next one, and the page comes back when the next place is picked. */
(function mapPages() {
  const phone = window.matchMedia('(max-width: 760px)');
  const BACK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  let open = null;            // the element shown as a page
  let pushed = false;         // whether a history entry stands for it
  let dismissedKey = null;    // the destinations the map was returned to (#dest-summary stays closed for them)

  const destKey = () => (typeof DEST !== 'undefined' ? DEST.chosen.map((c) => c.name).join('|') : '');
  const summary = document.getElementById('dest-summary');
  const summaryShown = () => summary && !summary.hidden && summary.childElementCount > 0
    && !summary.closest('.tool[data-mv="list"]') && !summary.closest('.tool[hidden]');

  function addBack(node) {
    if (node.querySelector(':scope > .mpage-back')) return;
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'mpage-back';
    back.setAttribute('aria-label', 'Back to the map');
    back.innerHTML = BACK_ICON;
    back.addEventListener('click', (event) => { event.stopPropagation(); goBack(); });
    node.prepend(back);
  }

  function show(node) {
    node.classList.add('mpage');
    node.classList.remove('mpage-dismissed', 'is-leaving');
    addBack(node);
    if (open !== node) {
      open = node;
      node.scrollTop = 0;
      if (!pushed) {
        history.pushState({ mapPage: true }, '', location.href);
        pushed = true;
      }
    }
  }

  // Shuts the page without touching history (the caller deals with it)
  function shut(how) {
    const node = open;
    open = null;
    if (!node) return;
    node.classList.remove('mpage', 'is-dragging');
    node.style.transform = '';
    if (node === summary) {
      if (how === 'back' && typeof undoDest === 'function' && DEST.chosen.length) {
        dismissedKey = DEST.chosen.slice(0, -1).map((c) => c.name).join('|');
        undoDest(DEST.chosen.length - 1);
      } else {
        dismissedKey = destKey();
      }
      summary.classList.add('mpage-dismissed');
    } else if (node.isConnected && typeof closeCountryCard === 'function') {
      closeCountryCard();
    }
  }

  // The arrow and the swipe: the page slides away, then history goes back one step (popstate does the rest)
  function goBack() {
    const node = open;
    if (!node) return;
    node.classList.add('is-leaving');
    setTimeout(() => {
      if (pushed) history.back();
      else shut('back');
    }, 190);
  }

  window.addEventListener('popstate', () => {
    if (!pushed) return;
    pushed = false;
    shut('back');
  });

  // Leaving the page without the back (an action inside it): drop the history entry it added
  function leave(how) {
    shut(how);
    if (pushed) {
      pushed = false;
      history.back();
    }
  }

  function check() {
    if (!phone.matches) return;
    // Book flights map
    if (summaryShown() && destKey() !== dismissedKey) show(summary);
    else if (open === summary && !summaryShown()) leave('gone');
    if (summary && !summaryShown()) summary.classList.remove('mpage-dismissed');
    // Explore the map
    const card = document.querySelector('.float-card.is-pinned');
    if (card && open !== card && open !== summary) show(card);
    if (open && open !== summary && !open.isConnected) {
      open = null;
      if (pushed) { pushed = false; history.back(); }
    }
  }
  new MutationObserver(() => requestAnimationFrame(check))
    .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'data-mv'] });

  // Choosing to look for another stop goes back to the map with this one kept; any button that leaves for another
  // screen (Book this trip, the itinerary) closes the page too
  document.addEventListener('click', (event) => {
    if (!open || !phone.matches) return;
    const button = event.target.closest('button, a');
    if (!button || !open.contains(button) || button.classList.contains('mpage-back')) return;
    const text = button.textContent.trim();
    if (open === summary && /^Find an? .* destination$/i.test(text)) {
      setTimeout(() => leave('keep'), 0);
    } else if (/Book|itinerary|Edit with AI/i.test(text)) {
      setTimeout(() => { if (open) leave('keep'); }, 0);
    }
  }, true);   // before the button's own handler, which may draw the card again

  // Swipe right to go back: the page follows the finger and goes when pulled far enough
  let start = null;
  document.addEventListener('touchstart', (event) => {
    if (!open || !open.contains(event.target) || event.touches.length !== 1) { start = null; return; }
    const t = event.touches[0];
    start = { x: t.clientX, y: t.clientY, dragging: false };
  }, { passive: true });
  document.addEventListener('touchmove', (event) => {
    if (!start || !open) return;
    const t = event.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!start.dragging) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { start = null; return; }   // scrolling the page
      if (dx > 12 && dx > Math.abs(dy) * 1.5) {
        // a picture album swipes its own pictures, unless the swipe starts at the screen's edge
        if (event.target.closest('.album') && start.x > 30) { start = null; return; }
        start.dragging = true;
        open.classList.add('is-dragging');
      }
    }
    if (start.dragging) open.style.transform = `translateX(${Math.max(0, dx)}px)`;
  }, { passive: true });
  document.addEventListener('touchend', (event) => {
    if (!start || !open) { start = null; return; }
    const was = start;
    start = null;
    if (!was.dragging) return;
    const dx = (event.changedTouches[0] ? event.changedTouches[0].clientX : was.x) - was.x;
    open.classList.remove('is-dragging');
    if (dx > Math.min(120, window.innerWidth * 0.3)) {
      goBack();
    } else {
      open.style.transition = 'transform .18s ease-out';
      open.style.transform = '';
      const node = open;
      setTimeout(() => { node.style.transition = ''; }, 200);
    }
  });
})();
