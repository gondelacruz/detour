/* The dates pop-up with its two modes, Set dates and Dynamic dates. One picker serves every bar that asks for dates (Book flights,
   Explore the map, Plan my trip): the calendar stays where it is, and in Dynamic mode the panel with the minimum nights and the days of
   the week sits at its right. state is { on, minNights, minNightsSet, out, back } (dynNewLeg() for each leg); range is { from, to }, the
   window the person is willing to fly in. The pop keeps the height of Set dates: the calendar and the panel go side by side. */

function dynPicker({ pop, calBox, range, state, wrap, onChange = () => {}, close = () => {}, inline = false }) {
  const modeBar = el('div');
  modeBar.className = 'dates-mode';
  modeBar.setAttribute('role', 'group');
  modeBar.setAttribute('aria-label', 'How to choose dates');
  const panel = el('div');
  panel.className = 'dyn-panel';
  panel.hidden = true;

  const api = {
    state,
    modeBar,
    panel,
    window: () => (range.from && range.to ? { from: range.from, to: range.to } : null),
    // With no window, the next two months starting in two weeks
    effectiveWindow() {
      const own = api.window();
      if (own) return own;
      const today = new Date().toISOString().slice(0, 10);
      return { from: dynAddDays(today, 14), to: dynAddDays(today, 75) };
    },
    minNights: () => (state.minNightsSet ? state.minNights : dynDefaultNights(api.effectiveWindow())),
    // With no window of the person's own, stays are no longer than a week over the least asked for
    maxNights: (least) => (api.window() ? Infinity : least + 7),
    // The wider pop (calendar and panel side by side) is placed again with its new width, inside the window
    fit() {
      if (inline || pop.hidden) return;
      lift(pop, wrap, { align: 'left', width: 470 });
    },
    setDynamic(on) {
      state.on = on;
      modeBar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.mode === 'dynamic') === on)));
      panel.hidden = !on;
      pop.classList.toggle('is-dynamic', on);
      onChange();
      if (on) api.draw();
      api.fit();
    },
    draw() {
      panel.replaceChildren();
      const nights = el('div');
      nights.className = 'dyn-nights';
      nights.appendChild(el('span', 'Minimum number of nights'));
      const stepper = el('div');
      stepper.className = 'dyn-stepper';
      const minus = el('button', '−');
      const plus = el('button', '+');
      [minus, plus].forEach((b) => { b.type = 'button'; });
      const value = el('strong', String(api.minNights()));
      const change = (delta) => {
        state.minNights = Math.max(1, Math.min(60, api.minNights() + delta));
        state.minNightsSet = true;
        value.textContent = String(state.minNights);
        onChange();
      };
      minus.addEventListener('click', () => change(-1));
      plus.addEventListener('click', () => change(1));
      minus.setAttribute('aria-label', 'Fewer nights');
      plus.setAttribute('aria-label', 'More nights');
      stepper.append(minus, value, plus);
      nights.appendChild(stepper);
      const done = el('button', 'Done');
      done.type = 'button';
      done.className = 'pill solid dyn-done';
      done.addEventListener('click', () => close());
      nights.appendChild(done);
      panel.appendChild(nights);

      const legs = el('div');
      legs.className = 'dyn-legs';
      [['out', 'Leave on'], ['back', 'Come back on']].forEach(([key, title]) => {
        const leg = state[key];
        const box = el('div');
        box.className = 'dyn-leg';
        box.appendChild(el('h4', title));
        const list = el('div');
        list.className = 'dyn-days';
        // one row per day of the week: a circle to press, the day, and the hours it can leave between once it is on
        DYN_DAYS.forEach((initial, day) => {
          const row = el('div');
          row.className = 'dyn-hours';
          const dot = el('button');
          dot.type = 'button';
          dot.className = 'dyn-dot';
          dot.setAttribute('aria-label', DYN_DAY_NAMES[day]);
          const name = el('span', DYN_DAY_NAMES[day].slice(0, 3));
          name.className = 'dyn-day';
          const times = el('span');
          times.className = 'dyn-times';
          const from = hourSelect(0, 23, leg.from[day], (v) => { leg.from[day] = v; clampHours(leg, day, from, to); });
          const to = hourSelect(1, 24, leg.to[day], (v) => { leg.to[day] = v; clampHours(leg, day, from, to); });
          times.append(from, el('i', '–'), to);
          // The hours stay out of sight until the day's name is pressed (or the hours were changed): a circle is just green (allowed) or empty
          let open = leg.from[day] !== 0 || leg.to[day] !== 24;
          name.setAttribute('role', 'button');
          name.tabIndex = 0;
          name.title = 'Hours';
          // Until the hours are opened, a small "Any time" next to the day says where they are
          const any = el('button', 'Any time');
          any.type = 'button';
          any.className = 'dyn-any';
          const show = () => {
            dot.setAttribute('aria-pressed', String(!!leg.days[day]));
            times.hidden = !leg.days[day] || !open;
            any.hidden = !leg.days[day] || open;
            name.classList.toggle('has-hours', open && !!leg.days[day]);
          };
          const toggleHours = () => { if (!leg.days[day]) return; open = !open; show(); api.fit(); };
          name.addEventListener('click', toggleHours);
          any.addEventListener('click', toggleHours);
          name.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleHours(); } });
          // Turning a day off forgets its hours, so turning it on again starts from "Any time"
          dot.addEventListener('click', () => {
            leg.days[day] = !leg.days[day];
            if (!leg.days[day]) {
              leg.from[day] = 0; leg.to[day] = 24;
              from.value = '0'; to.value = '24';
              open = false;
              onChange();
            }
            show();
            api.fit();
          });
          show();
          row.append(dot, name, any, times);
          list.appendChild(row);
        });
        box.appendChild(list);
        legs.appendChild(box);
      });
      panel.appendChild(legs);

      const note = el('p', 'Press Any time, or a day name, to set the hours a flight may leave.');
      note.className = 'dyn-note';
      panel.appendChild(note);
    },
  };

  [['set', 'Set dates'], ['dynamic', 'Dynamic dates']].forEach(([key, label]) => {
    const b = el('button', label);
    b.type = 'button';
    b.dataset.mode = key;
    b.setAttribute('aria-pressed', String((key === 'dynamic') === state.on));
    b.addEventListener('click', () => api.setDynamic(key === 'dynamic'));
    modeBar.appendChild(b);
  });
  pop.insertBefore(modeBar, calBox);
  pop.appendChild(panel);
  if (state.on) { panel.hidden = false; pop.classList.add('is-dynamic'); api.draw(); }
  window.addEventListener('resize', () => api.fit());
  return api;
}

function hourSelect(low, high, current, onChange) {
  const select = el('select');
  select.className = 'dyn-hour';
  for (let h = low; h <= high; h += 1) {
    const option = new Option(`${String(h).padStart(2, '0')}:00`, String(h));
    if (h === current) option.selected = true;
    select.appendChild(option);
  }
  select.addEventListener('change', () => onChange(Number(select.value)));
  return select;
}

// the "from" hour stays before the "to" hour
function clampHours(leg, day, fromSelect, toSelect) {
  if (leg.from[day] >= leg.to[day]) {
    if (fromSelect.contains(document.activeElement)) { leg.to[day] = Math.min(24, leg.from[day] + 1); toSelect.value = String(leg.to[day]); }
    else { leg.from[day] = Math.max(0, leg.to[day] - 1); fromSelect.value = String(leg.from[day]); }
  }
}
