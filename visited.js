/* Settings > Where I've been: a world map to mark the countries you know.
   Click a country: say whether you have been, whether you would go back, and which regions you still have not seen.
   It is kept inside the account, as acc.visited = { ISO3: { been, pref, areas: [] } }. */

const VISITED_PREFS = [
  { key: 'avoid', text: 'I do not want to visit again' },
  { key: 'again', text: 'I want to visit again' },
  { key: 'new', text: 'I would only visit some provinces' },
];

const VISITED_FILL = { none: '#cfcec8', been: '#1c2630', avoid: '#d9897a', again: '#1c2630', fresh: '#6f93a8' };

const visitedState = { map: null, layer: null, regions: null, picked: null, layers: {}, names: {} };

function visitedStore() {
  const acc = currentAccount();
  if (!acc) return {};
  if (!acc.visited) acc.visited = {};
  return acc.visited;
}

function visitedEntry(id) {
  return visitedStore()[id] || { been: false, pref: null, areas: [] };
}

function visitedChange(id, patch) {
  const store = visitedStore();
  const next = { ...visitedEntry(id), ...patch };
  if (!next.been && !next.pref && !next.areas.length) delete store[id];
  else store[id] = next;
  saveAccounts();
}

function visitedStyle(feature) {
  const entry = visitedEntry(feature.id);
  let fill = VISITED_FILL.none;
  if (entry.pref === 'avoid') fill = VISITED_FILL.avoid;
  else if (entry.pref === 'new') fill = VISITED_FILL.fresh;
  else if (entry.been) fill = VISITED_FILL.been;
  const picked = visitedState.picked === feature.id;
  return { color: picked ? '#e2552d' : '#f7f6f2', weight: picked ? 2 : 0.8, fillColor: fill, fillOpacity: 1 };
}

function visitedLoadRegions() {
  if (!visitedState.regions) {
    visitedState.regions = fetch('data/subdivisions.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  }
  return visitedState.regions;
}

function visitedCount() {
  return Object.values(visitedStore()).filter((e) => e.been).length;
}

function visitedRedraw() {
  if (visitedState.layer) visitedState.layer.setStyle(visitedStyle);
  const count = document.getElementById('visited-count');
  if (count) count.textContent = `${visitedCount()} ${visitedCount() === 1 ? 'country' : 'countries'}`;
}

function visitedToggle(text, on, onChange) {
  const row = el('label');
  row.className = 'vis-toggle';
  const input = el('input');
  input.type = 'checkbox';
  input.checked = on;
  input.addEventListener('change', () => onChange(input.checked));
  const knob = el('span');
  knob.className = 'vis-knob';
  row.append(input, knob, el('span', text));
  return row;
}

function visitedPanel() {
  const box = document.getElementById('visited-panel');
  if (!box) return;
  box.replaceChildren();
  const id = visitedState.picked;
  if (!id) {
    const hint = el('p', 'Click a country on the map to mark it.');
    hint.className = 'vis-hint';
    box.appendChild(hint);
    return;
  }
  const entry = visitedEntry(id);
  const name = visitedState.names[id] || id;
  const head = el('h3', name);
  head.className = 'vis-name';
  box.appendChild(head);

  const list = el('div');
  list.className = 'vis-toggles';
  list.appendChild(visitedToggle('I have visited', entry.been, (on) => {
    // taking the visit back also clears what hangs from it
    visitedChange(id, on ? { been: true } : { been: false, pref: null, areas: [] });
    visitedRedraw();
    visitedPanel();
  }));
  box.appendChild(list);
  // Once visited: one of three, never two (round choices)
  if (entry.been) {
    const group = el('div');
    group.className = 'vis-choices';
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', `Going back to ${name}`);
    VISITED_PREFS.forEach(({ key, text }) => {
      const row = el('label');
      row.className = 'vis-choice';
      const input = el('input');
      input.type = 'radio';
      input.name = `vis-pref-${id}`;
      input.checked = entry.pref === key;
      input.addEventListener('change', () => {
        visitedChange(id, { pref: key, been: true, areas: key === 'new' ? visitedEntry(id).areas : [] });
        visitedRedraw();
        visitedPanel();
      });
      row.append(input, el('span', text));
      group.appendChild(row);
    });
    box.appendChild(group);
  }

  if (entry.pref === 'new') {
    const holder = el('div');
    holder.className = 'vis-areas';
    box.appendChild(holder);
    visitedLoadRegions().then((all) => {
      const areas = all[id] || [];
      if (visitedState.picked !== id) return;
      if (!areas.length) {
        holder.appendChild(el('p', 'This country has no regions to tick off.'));
        return;
      }
      const title = el('p', 'Tick the areas you have already visited');
      title.className = 'vis-areas-title';
      holder.appendChild(title);
      const grid = el('div');
      grid.className = 'vis-chips';
      const now = new Set(visitedEntry(id).areas);
      areas.forEach((area) => {
        const chip = el('button', area);
        chip.type = 'button';
        chip.setAttribute('aria-pressed', String(now.has(area)));
        chip.addEventListener('click', () => {
          const set = new Set(visitedEntry(id).areas);
          if (set.has(area)) set.delete(area); else set.add(area);
          chip.setAttribute('aria-pressed', String(set.has(area)));
          visitedChange(id, { areas: [...set] });
        });
        grid.appendChild(chip);
      });
      holder.appendChild(grid);
    });
  }
}

function visitedPick(id) {
  visitedState.picked = id;
  const select = document.getElementById('visited-find');
  if (select) select.value = id || '';
  visitedRedraw();
  visitedPanel();
}

function visitedBuildMap(host) {
  const small = window.matchMedia('(max-width: 760px)').matches;
  const map = L.map(host, {
    zoomControl: false,
    attributionControl: false,
    minZoom: 1,
    maxZoom: 6,
    maxBounds: [[-85, -200], [85, 200]],
    worldCopyJump: false,
  }).setView([22, 15], small ? 1 : 2);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  visitedState.map = map;
  loadOutlines().then((data) => {
    visitedState.layer = L.geoJSON(data, {
      style: visitedStyle,
      onEachFeature: (feature, layer) => {
        visitedState.names[feature.id] = feature.properties.name;
        visitedState.layers[feature.id] = layer;
        layer.on('click', () => visitedPick(visitedState.picked === feature.id ? null : feature.id));
        layer.bindTooltip(feature.properties.name, { sticky: true, direction: 'top', className: 'vis-tip' });
      },
    }).addTo(map);
    // the list for the phone: tiny countries are hard to hit with a finger
    const select = document.getElementById('visited-find');
    if (select && select.options.length < 2) {
      data.features
        .filter((f) => f.id !== 'ATA' && !/^-99|CS-/.test(String(f.id)))
        .sort((a, b) => a.properties.name.localeCompare(b.properties.name))
        .forEach((f) => select.appendChild(new Option(f.properties.name, f.id)));
    }
    visitedRedraw();
  }).catch(() => {});
}

function renderVisited() {
  const root = document.getElementById('account-visited');
  if (!root) return;
  root.replaceChildren();
  root.appendChild(accHeader('Where I’ve been', 'Mark the countries you know, so Detour can suggest places that are new to you.'));

  const card = el('section');
  card.className = 'acc-card vis-card';
  const top = el('div');
  top.className = 'vis-top';
  const select = el('select');
  select.id = 'visited-find';
  select.setAttribute('aria-label', 'Find a country');
  select.appendChild(new Option('Find a country', ''));
  select.addEventListener('change', () => {
    const id = select.value || null;
    visitedPick(id);
    const layer = id && visitedState.layers[id];
    if (layer && visitedState.map) visitedState.map.fitBounds(layer.getBounds(), { maxZoom: 4, padding: [30, 30] });
  });
  top.append(select);
  const host = el('div');
  host.id = 'visited-map';
  host.className = 'vis-map';
  // the country search sits in the map's corner, inside the card
  const frame = el('div');
  frame.className = 'vis-map-frame';
  frame.append(host, top);
  const legend = el('div');
  legend.className = 'vis-legend';
  [['been', 'Been'], ['fresh', 'Only new areas'], ['avoid', 'Not again']].forEach(([key, text]) => {
    const item = el('span', text);
    item.style.setProperty('--dot', VISITED_FILL[key]);
    legend.appendChild(item);
  });
  const panel = el('div');
  panel.id = 'visited-panel';
  panel.className = 'vis-panel';
  card.append(frame, legend, panel);
  root.appendChild(card);

  // the old map belongs to the old frame
  if (visitedState.map) { visitedState.map.remove(); visitedState.map = null; visitedState.layer = null; visitedState.layers = {}; }
  visitedBuildMap(host);
  visitedPanel();
  visitedRedraw();
  setTimeout(() => visitedState.map && visitedState.map.invalidateSize(), 60);
}
