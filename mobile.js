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
