/* Detour: phone layout for the four map tools (Find destinations, Find me a layover, Meet half way, Visa map).
   On a laptop nothing here does anything: the form floats over a full-screen map, as before.
   On a phone the form sits on top and the map appears below it only once something has been added
   (a search made, or a passenger added). Once the map is there, the form folds into one summary line you can tap to edit.
   This file only reads the tools' own state and sets attributes; it never changes what a tool does. */

(function () {
  const phone = () => window.matchMedia('(max-width: 760px)').matches;

  // For each tool: how to tell that something was added, which map to resize, and what the empty page says.
  const TOOLS = {
    destinations: {
      ready: () => typeof DEST !== 'undefined' && !!DEST.searched,
      map: () => (typeof DEST !== 'undefined' && DEST.map ? DEST.map : null),
      hint: 'Your map appears here once you search.',
      fold: 'form',
    },
    layover: {
      ready: () => typeof LAY !== 'undefined' && !!LAY.searched,
      map: () => (typeof LAY !== 'undefined' && LAY.map ? LAY.map : null),
      hint: 'Your map appears here once you search for a stop.',
      fold: 'form',
    },
    meet: {
      ready: () => typeof meetState !== 'undefined' && meetState.travellers.length > 0,
      map: () => (typeof meetState !== 'undefined' ? meetState.map : null),
      hint: 'Your map appears here once you add a passenger.',
      fold: 'builder',
      count: () => (typeof meetState !== 'undefined' ? meetState.travellers.length : 0),
      builder: () => (typeof meetState !== 'undefined' ? meetState.builder : null),
    },
    visa: {
      ready: () => typeof visaState !== 'undefined' && visaState.travellers.length > 0,
      map: () => (typeof visaState !== 'undefined' ? visaState.map : null),
      hint: 'Your map appears here once you add a passenger.',
      fold: 'builder',
      count: () => (typeof visaState !== 'undefined' ? visaState.travellers.length : 0),
      builder: () => (typeof visaState !== 'undefined' ? visaState.builder : null),
    },
  };

  // The words on a folded search form: "Dubai · 2 travellers · Any dates"
  function summaryOf(form) {
    const parts = [];
    form.querySelectorAll('.sbar-seg').forEach((seg) => {
      const input = seg.querySelector('input:not([type="hidden"])');
      const value = seg.querySelector('.sbar-value');
      const text = ((input && input.value) || (value && value.textContent) || '').trim();
      if (text && !/^(any price|how many\??)$/i.test(text)) parts.push(text);
    });
    return parts.join(' · ') || 'Search';
  }

  function setup(name, spec) {
    const tool = document.querySelector(`[data-tool-panel="${name}"]`);
    if (!tool) return;

    const hint = document.createElement('p');
    hint.className = 'map-hint';
    hint.textContent = spec.hint;
    const dock = tool.querySelector('.ai-dock');
    tool.insertBefore(hint, dock);

    // Search forms fold into one tappable line once the map is showing
    let chip = null;
    const form = spec.fold === 'form' ? tool.querySelector('.map-controls .sbar') : null;
    if (form) {
      chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'map-fold';
      chip.setAttribute('aria-label', 'Change the search');
      form.parentNode.insertBefore(chip, form);
      chip.addEventListener('click', () => {
        tool.dataset.formOpen = '1';
        sync();
        const first = form.querySelector('input, button');
        if (first && first.tagName === 'INPUT') first.focus();
      });
      form.addEventListener('submit', () => {
        // the search itself decides whether anything is added; fold once it has answered
        setTimeout(() => { delete tool.dataset.formOpen; sync(); }, 600);
      });
    }

    let shown = false;
    let seen = 0;
    function sync() {
      if (!phone()) {
        // laptop: undo anything this file set
        if (tool.dataset.mapReady) {
          delete tool.dataset.mapReady;
          delete tool.dataset.formFolded;
        }
        return;
      }
      const ready = spec.ready();
      const value = ready ? '1' : '0';
      if (tool.dataset.mapReady !== value) tool.dataset.mapReady = value;
      const folded = ready && form && tool.dataset.formOpen !== '1' ? '1' : '0';
      if (tool.dataset.formFolded !== folded) tool.dataset.formFolded = folded;
      if (chip && folded === '1') {
        const text = summaryOf(form);
        if (chip.textContent !== text) chip.textContent = text;
      }
      if (ready && !shown) {
        // the map was laid out off-screen at its real size; make sure it knows its size and redraw
        shown = true;
        const holder = spec.map();
        setTimeout(() => {
          if (!holder) return;
          if (typeof holder.invalidate === 'function') holder.invalidate();
          else if (typeof holder.invalidateSize === 'function') holder.invalidateSize();
        }, 60);
      }
      if (!ready) shown = false;
      // Passenger forms fold into their strip of names each time a passenger is added
      if (spec.count) {
        const now = spec.count();
        if (now !== seen) {
          seen = now;
          const builder = spec.builder();
          if (now > 0 && builder) builder.collapse();
        }
      }
    }

    let queued = false;
    const queue = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; sync(); });
    };
    new MutationObserver(queue).observe(tool, { childList: true, subtree: true, characterData: true });
    tool.addEventListener('click', () => setTimeout(queue, 50));
    window.addEventListener('hashchange', queue);
    window.addEventListener('resize', queue);
    sync();
  }

  Object.keys(TOOLS).forEach((name) => setup(name, TOOLS[name]));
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
      items.push({ node: a, view, sub: src.dataset[attr] });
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

  const mark_current = () => {
    const [view, sub] = location.hash.replace('#', '').split('/');
    items.forEach(({ node, view: v, sub: s }) => {
      const on = s ? v === view && (sub || (view === 'plan' ? 'dashboard' : 'trips')) === s : false;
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
