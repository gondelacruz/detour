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
  // which way the finger is going: a sideways swipe may scroll a row of pictures, an up-and-down one a list
  let touch = null;
  document.addEventListener('touchstart', (event) => {
    touch = event.touches && event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
  }, { passive: true });
  const sideways = (event) => {
    if (event.type === 'wheel') return Math.abs(event.deltaX) > Math.abs(event.deltaY);
    if (!touch || !event.touches || !event.touches[0]) return false;
    return Math.abs(event.touches[0].clientX - touch.x) > Math.abs(event.touches[0].clientY - touch.y);
  };
  const stop = (event) => {
    const pop = event.target.closest && event.target.closest(POPUP_SELECTORS);
    if (!pop) return;
    const across = sideways(event);
    let node = event.target;
    while (node && node !== pop.parentNode) {
      const cs = getComputedStyle(node);
      if (!across && node.scrollHeight > node.clientHeight + 1 && /(auto|scroll)/.test(cs.overflowY)) return;
      if (across && node.scrollWidth > node.clientWidth + 1 && /(auto|scroll)/.test(cs.overflowX)) return;
      node = node.parentNode;
    }
    event.preventDefault();
  };
  document.addEventListener('wheel', stop, { passive: false });
  document.addEventListener('touchmove', stop, { passive: false });
})();

/* The phone menu (a drawer behind a three-line button) is gone: on a phone the bottom bar of appnav.js takes its place. */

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
