/* The shared map: a grey world map of country outlines, city dots, flight-style
   routes that bow outward around the trip, and a card that sits beside the dot. */

const MAP_START = [25.2048, 55.2708];   // Dubai, until the browser gives a location
const OUTLINE_URL = 'data/countries.geo.json';
const ARC_STEPS = 40;

const DOT_STYLE = {
  idle: { radius: 4, color: '#ffffff', weight: 1.5, fillColor: '#6b6a63', fillOpacity: 1 },
  option: { radius: 6, color: '#ffffff', weight: 2, fillColor: '#1c2630', fillOpacity: 1 },
  origin: { radius: 7, color: '#1f1f1d', weight: 2, fillColor: '#1f1f1d', fillOpacity: 1 },
  stop: { radius: 8, color: '#1f1f1d', weight: 2, fillColor: '#9fd3e8', fillOpacity: 1 },
};

// A place's name as the map writes it: "Valencia, Spain" is Valencia, "Perpignan/Rivesaltes" is Perpignan
function mapName(name) {
  return String(name || '').split(',')[0].split('/')[0].trim();
}

const ROUTE_STYLE = { color: '#000000', weight: 2, dashArray: '6 6', lineCap: 'round', interactive: false };

let outlinesPromise = null;

function loadOutlines() {
  if (!outlinesPromise) {
    outlinesPromise = fetch(OUTLINE_URL).then((response) => {
      if (!response.ok) throw new Error('Could not load the country outlines');
      return response.json();
    });
  }
  return outlinesPromise;
}

/* ---------- route geometry ---------- */

// One leg as an arc. The arc bows to whichever side is farther from the centre of
// the whole trip, so a triangle or loop is drawn around its outside and the legs do not cross.
function arcFor(a, b, centre) {
  const x1 = a.lat;
  const y1 = a.lon;
  let x2 = b.lat;
  let y2 = b.lon;

  // Keep the arc the short way round the date line.
  if (y2 - y1 > 180) y2 -= 360;
  if (y2 - y1 < -180) y2 += 360;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const bow = len * 0.22;
  const nx = -dy / len;
  const ny = dx / len;

  const plus = [mx + nx * bow, my + ny * bow];
  const minus = [mx - nx * bow, my - ny * bow];
  const away = (p) => Math.hypot(p[0] - centre[0], p[1] - centre[1]);
  const control = away(plus) >= away(minus) ? plus : minus;

  const points = [];
  for (let i = 0; i <= ARC_STEPS; i += 1) {
    const t = i / ARC_STEPS;
    const u = 1 - t;
    points.push([
      u * u * x1 + 2 * u * t * control[0] + t * t * x2,
      u * u * y1 + 2 * u * t * control[1] + t * t * y2,
    ]);
  }
  return points;
}

// Legs along a chain of points. With loop set, the last point returns to the first.
// The route picture of a trip: its stops joined by dashed lines, on the country outlines.
// It is drawn the first time it is shown, when its frame is on the page.
function makeRouteView(host, stops) {
  let map = null;
  const fit = () => map.fitBounds(L.latLngBounds(stops.map((s) => [s.lat, s.lon])), { padding: [36, 36], maxZoom: 5 });
  return {
    show() {
      if (!map) {
        map = L.map(host, {
          zoomControl: false,
          attributionControl: false,
          dragging: false,
          scrollWheelZoom: false,
          doubleClickZoom: false,
          boxZoom: false,
          keyboard: false,
          touchZoom: false,
        });
        // The land goes in a pane under the route, however late the outlines arrive
        map.createPane('land').style.zIndex = 250;
        loadOutlines()
          .then((data) => {
            L.geoJSON(data, {
              interactive: false,
              pane: 'land',
              style: { color: '#f7f6f2', weight: 0.8, fillColor: '#cfcec8', fillOpacity: 1 },
            }).addTo(map);
          })
          .catch(() => {});
        const centre = [
          stops.reduce((sum, s) => sum + s.lat, 0) / stops.length,
          stops.reduce((sum, s) => sum + s.lon, 0) / stops.length,
        ];
        routeLegs(stops.length, false).forEach(([i, j]) => {
          L.polyline(arcFor(stops[i], stops[j], centre), { ...ROUTE_STYLE, pane: 'overlayPane' }).addTo(map);
        });
        stops.forEach((s) => L.circleMarker([s.lat, s.lon], { ...DOT_STYLE.stop, pane: 'overlayPane' }).addTo(map));
      }
      setTimeout(() => {
        map.invalidateSize();
        fit();
      }, 0);
    },
  };
}

function routeLegs(count, loop) {
  const legs = [];
  for (let i = 0; i < count - 1; i += 1) legs.push([i, i + 1]);
  if (loop && count > 2) legs.push([count - 1, 0]);
  return legs;
}

/* ---------- labels and cards ---------- */

function statBox(label, value) {
  const box = el('div');
  box.className = 'pop-stat';
  // A plain euro price is shown on split-flap tiles, as on the dashboard
  if (/^\D+[\d,.]+$/.test(String(value))) {
    const figure = el('span');
    figure.className = 'dash-flaps';
    setFlaps(figure, String(value));
    box.append(el('span', label), figure);
  } else {
    box.append(el('span', label), el('strong', value));
  }
  return box;
}

const photoCache = new Map();

function loadPhoto(title) {
  if (!title) return Promise.resolve(null);
  if (!photoCache.has(title)) {
    photoCache.set(
      title,
      fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`)
        .then((response) => (response.ok ? response.json() : null))
        // a page that only lists meanings ("Split") has no picture of the place
        .then((data) => (data && data.type !== 'disambiguation' && data.thumbnail ? data.thumbnail.source : null))
        .catch(() => null)
    );
  }
  return photoCache.get(title);
}

// A place's picture: its own article when it has one, else the town's name, then the town with its country
// (places found from the airport list have no article of their own)
function loadPlacePhoto(wiki, name, country) {
  if (wiki) return loadPhoto(wiki);
  const town = placeLabel(name);
  if (!town) return Promise.resolve(null);
  return loadPhoto(town).then((url) => url || (country ? loadPhoto(`${town}, ${country}`) : null));
}

// A place's name as people say it: never with an airport code ("Brazzaville (BZV)" is Brazzaville)
function placeLabel(name) {
  return String(name || '').replace(/\s*\([A-Z0-9]{3}\)\s*$/, '');
}

// The card that appears beside a dot: photo, title, figures and any extra sections.
function makeCard({ wiki, title, subtitle, stats = [], note, chips = [], extra = [], onClose = null }) {
  const box = el('div');
  box.className = 'dest-pop';

  const photo = el('div');
  photo.className = 'pop-photo';
  box.appendChild(photo);
  loadPlacePhoto(wiki, title, subtitle).then((url) => {
    if (url) photo.style.backgroundImage = `url("${url}")`;
  });

  const body = el('div');
  body.className = 'pop-body';
  body.appendChild(el('h3', title));
  if (subtitle) body.appendChild(el('p', subtitle));

  if (stats.length) {
    const row = el('div');
    row.className = 'pop-stats';
    stats.forEach(([label, value]) => row.appendChild(statBox(label, value)));
    body.appendChild(row);
  }

  if (note) {
    const p = el('p', note);
    p.className = 'pop-note';
    body.appendChild(p);
  }

  if (chips.length) {
    const row = el('div');
    row.className = 'pop-cards';
    chips.forEach((text) => row.appendChild(el('span', text)));
    body.appendChild(row);
  }

  extra.forEach((node) => body.appendChild(node));

  const credit = el('p', 'Photo: Wikipedia');
  credit.className = 'pop-credit';
  body.appendChild(credit);

  box.appendChild(body);
  if (onClose) {
    const close = el('button', '×');
    close.type = 'button';
    close.className = 'pop-close';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      onClose();
    });
    box.appendChild(close);
  }
  return box;
}

/* ---------- the map ---------- */

// container is the div Leaflet draws into; stage is the positioned box around it.
function createTripMap(container, stage) {
  const map = L.map(container, { zoomControl: false, minZoom: 2 }).setView(MAP_START, 3);
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('Country outlines: Natural Earth');

  // Layers in order: land, names, routes and dots, then the card (kept outside Leaflet).
  map.createPane('land').style.zIndex = '350';
  map.createPane('names').style.zIndex = '360';

  const names = L.layerGroup().addTo(map);
  const routes = L.layerGroup().addTo(map);
  const dots = L.layerGroup().addTo(map);

  let countryNames = [];   // { marker, minZoom } for country names
  let dotEntries = [];     // { marker, always } for city dots
  let cardAt = null;
  let pinned = null;   // a card the user clicked: it stays until its cross is pressed

  const card = el('div');
  card.className = 'float-card';
  card.hidden = true;
  document.body.appendChild(card);

  function updateNames() {
    const zoom = map.getZoom();

    countryNames.forEach(({ marker, minZoom }) => {
      const show = zoom >= minZoom;
      if (show && !names.hasLayer(marker)) names.addLayer(marker);
      if (!show && names.hasLayer(marker)) names.removeLayer(marker);
    });

    // Every dot shows its name (or price). The places come best known first, and a place shows only where its dot and name
    // fit without covering another: the world view has the famous few, and zooming in makes room for more.
    const size = map.getSize();
    const kept = [];
    const pad = 3;
    const hits = (r) => kept.some((k) => r.l < k.r + pad && r.r > k.l - pad && r.t < k.b + pad && r.b > k.t - pad);
    // a name goes right of its dot, or left when the right is taken; a price chip goes above
    const boxes = (e, side) => {
      const p = map.latLngToContainerPoint(e.marker.getLatLng());
      const rad = e.radius + 1;
      const dot = { l: p.x - rad, r: p.x + rad, t: p.y - rad, b: p.y + rad };
      let label;
      if (e.chip) label = { l: p.x - e.w / 2 - 10, r: p.x + e.w / 2 + 10, t: p.y - rad - 30, b: p.y - rad - 6 };
      else if (side === 'left') label = { l: p.x - rad - 10 - e.w, r: p.x - rad - 6, t: p.y - 8, b: p.y + 8 };
      else label = { l: p.x + rad + 6, r: p.x + rad + 10 + e.w, t: p.y - 8, b: p.y + 8 };
      return { p, dot, label };
    };
    const place = (e, side) => {
      if (e.chip || e.side === side) return;
      e.side = side;
      const tip = e.marker.getTooltip();
      tip.options.direction = side;
      tip.options.offset = side === 'left' ? [-8, 0] : [8, 0];
      if (tip.isOpen()) tip.update();
    };
    dotEntries.filter((e) => e.fixed).forEach((e) => { const b = boxes(e, e.side || 'right'); kept.push(b.dot, b.label); });
    // far out only well-known places show; each step closer lets in smaller ones (and at most so many at once)
    const zoomNow = map.getZoom();
    const minFame = zoomNow <= 4 ? 0.5 : zoomNow === 5 ? 0.4 : zoomNow === 6 ? 0.3 : 0;
    const most = zoomNow <= 3 ? 26 : zoomNow === 4 ? 32 : zoomNow === 5 ? 38 : zoomNow === 6 ? 48 : 80;
    let count = 0;
    dotEntries.filter((e) => !e.fixed).forEach((e) => {
      let fit = null;
      if (e.fame < minFame || count >= most) {
        if (dots.hasLayer(e.marker)) dots.removeLayer(e.marker);
        return;
      }
      for (const side of e.chip ? ['top'] : ['right', 'left']) {
        const b = boxes(e, side);
        const inside = size.x > 0 && b.p.x > -10 && b.p.y > -10 && b.p.x < size.x + 10 && b.p.y < size.y + 10;
        if (inside && !hits(b.dot) && !hits(b.label)) { fit = { b, side }; break; }
      }
      if (fit) {
        count += 1;
        kept.push(fit.b.dot, fit.b.label);
        place(e, fit.side);
        if (!dots.hasLayer(e.marker)) dots.addLayer(e.marker);
      } else if (dots.hasLayer(e.marker)) {
        dots.removeLayer(e.marker);
      }
    });
  }

  // how wide a dot's name is on screen, to know whether it fits
  const measure = document.createElement('canvas').getContext('2d');
  function labelWidth(text) {
    measure.font = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    return Math.ceil(measure.measureText(String(text)).width * 1.08);
  }

  // The card sits beside its dot, a little to the right (to the left when there is no room on the right).
  // The same placement serves Find destinations and Find me a layover. It stays clear of the top controls
  // and the bottom bar, and sits above the map, so it is never under the search bar or the fades.
  const CARD_WIDTH = 420;
  const SAFE_BOTTOM = 150;

  // The lowest edge of the controls at the top of the map (the search bar and the map heading)
  function controlsBottom(box) {
    let bottom = box.top + 96;
    const tool = stage.closest('.tool') || stage.parentElement;
    tool.querySelectorAll('.map-head, .map-controls, .sbar-dest').forEach((node) => {
      const rect = node.getBoundingClientRect();
      if (rect.height > 0 && rect.top < box.top + box.height / 2) bottom = Math.max(bottom, rect.bottom);
    });
    return bottom + 12;
  }

  function placeCard() {
    const box = stage.getBoundingClientRect();
    const shown = box.width > 0 && box.height > 0 && stage.getClientRects().length > 0;
    const onScreen = box.bottom > 0 && box.top < window.innerHeight;
    card.hidden = !(cardAt && shown && onScreen);
    if (card.hidden) return;
    const dot = map.latLngToContainerPoint([cardAt.lat, cardAt.lng]);
    // Never place the card from a bad position: a NaN would leave it at the page's top left
    if (!Number.isFinite(dot.x) || !Number.isFinite(dot.y)) return;
    // A picked card goes to the top right, under the search bar, with its picture on top (as on Find destinations)
    if (card.classList.contains('is-corner')) {
      const tool = stage.closest('.tool') || stage.parentElement;
      // the search bar shown on this screen (a hidden one measures 0 and would put the card off the page)
      const bar = [...tool.querySelectorAll('.sbar-dest, .sbar')].find((b) => b.getBoundingClientRect().width > 0);
      const edge = Math.min(box.right, window.innerWidth) - 16;
      const right = bar ? Math.min(bar.getBoundingClientRect().right, edge) : edge;
      const top = Math.max(controlsBottom(box), 8);
      const w = Math.min(320, box.width - 24);
      Object.assign(card.style, {
        position: 'fixed',
        zIndex: '9000',
        width: `${w}px`,
        left: `${right - w}px`,
        right: 'auto',
        bottom: 'auto',
        top: `${top}px`,
        maxHeight: `${Math.max(200, Math.min(box.bottom, window.innerHeight) - top - 120)}px`,
        overflowY: 'auto',
      });
      return;
    }
    const width = Math.min(CARD_WIDTH, box.width - 24);
    const dotX = box.left + dot.x;
    const dotY = box.top + dot.y;
    const top0 = Math.max(controlsBottom(box), 8);
    const bottom0 = Math.min(box.bottom, window.innerHeight) - SAFE_BOTTOM;
    const maxHeight = Math.max(160, bottom0 - top0);
    // beside the dot: a little to its right, or to its left when there is no room on the right
    const roomRight = box.right - 12 - (dotX + 18) >= width;
    const x = roomRight ? dotX + 18 : dotX - 18 - width;
    Object.assign(card.style, {
      position: 'fixed',
      zIndex: '9000',
      width: `${width}px`,
      maxHeight: `${maxHeight}px`,
      overflowY: 'auto',
      left: `${clamp(x, box.left + 12, box.right - width - 12)}px`,
      right: 'auto',
      bottom: 'auto',
      top: `${top0}px`,
    });
    // With its width and height set, the card lines up with its dot and stays clear of the bars
    const height = Math.min(card.offsetHeight, maxHeight);
    card.style.top = `${clamp(dotY - 40, top0, Math.max(top0, bottom0 - height))}px`;
  }

  // While a card shows, its place is worked out again every frame. The page can move under it (a pick
  // re-draws the summary above the map, the page scrolls, a panel opens), and the card has to stay by its dot.
  let frame = null;
  function follow() {
    placeCard();
    frame = card.hidden ? null : requestAnimationFrame(follow);
  }
  function startFollow() {
    if (frame === null) frame = requestAnimationFrame(follow);
  }

  map.on('zoomend moveend resize', updateNames);
  map.on('move zoom resize', placeCard);
  window.addEventListener('resize', placeCard);
  window.addEventListener('scroll', placeCard, { passive: true });
  window.addEventListener('hashchange', placeCard);

  loadOutlines()
    .then((data) => {
      L.geoJSON(data, {
        pane: 'land',
        interactive: false,
        style: { color: '#f7f6f2', weight: 0.8, fillColor: '#cfcec8', fillOpacity: 1 },
      }).addTo(map);

      countryNames = data.features.map((feature) => {
        const anchor = labelAnchor(feature.geometry);
        const text = document.createElement('span');
        text.textContent = feature.properties.name;
        const marker = L.marker([anchor.lat, anchor.lon], {
          pane: 'names',
          interactive: false,
          keyboard: false,
          icon: L.divIcon({ className: 'country-name', html: text.outerHTML, iconSize: null }),
        });
        return { marker, minZoom: labelMinZoom(anchor.area) };
      });
      updateNames();
    })
    .catch(() => {});

  return {
    map,

    invalidate() {
      map.invalidateSize();
      placeCard();
    },

    // The part of the world in view, a little padded: { zoom, south, north, west, east }
    view() {
      const b = map.getBounds().pad(0.2);
      const zoom = Math.round(map.getZoom());
      // A world-wide view wraps around: then every longitude is in view
      const wide = b.getEast() - b.getWest() >= 360;
      return { zoom, south: b.getSouth(), north: b.getNorth(), west: wide ? -180 : ((b.getWest() + 540) % 360) - 180, east: wide ? 180 : ((b.getEast() + 540) % 360) - 180 };
    },

    // Runs fn when the person has zoomed or moved the map (once things settle)
    onView(fn) {
      let timer = null;
      map.on('zoomend moveend', () => {
        clearTimeout(timer);
        timer = setTimeout(fn, 150);
      });
    },

    fit(points, options) {
      map.fitBounds(points, options);
    },

    // points: [{ lat, lon }]; loop closes the chain back to its first point.
    setRoute(points, loop) {
      routes.clearLayers();
      if (points.length < 2) return;
      const centre = [
        points.reduce((sum, p) => sum + p.lat, 0) / points.length,
        points.reduce((sum, p) => sum + p.lon, 0) / points.length,
      ];
      routeLegs(points.length, loop).forEach(([i, j]) => {
        L.polyline(arcFor(points[i], points[j], centre), ROUTE_STYLE).addTo(routes);
      });
    },

    clearRoute() {
      routes.clearLayers();
    },

    // items: { city, kind: 'idle'|'option'|'origin'|'stop', label, tone, onHover, onOut, onClick }
    setDots(items) {
      dots.clearLayers();
      dotEntries = [];
      items.forEach((item) => {
        const marker = L.circleMarker([item.city.lat, item.city.lon], DOT_STYLE[item.kind]).addTo(dots);

        if (item.onHover) marker.on('mouseover', () => { if (canHover()) item.onHover(item.city, marker); });
        if (item.onOut) marker.on('mouseout', () => { if (canHover()) item.onOut(item.city); });
        if (item.onClick) marker.on('click', () => item.onClick(item.city));

        const chip = Boolean(item.label);
        marker.bindTooltip(item.label || mapName(item.city.name), {
          direction: chip ? 'top' : 'right',
          offset: chip ? [0, -8] : [8, 0],
          className: chip ? `chip-label ${item.tone || ''}`.trim() : 'city-name',
          opacity: 1,
          // always open: a name that opened on hover would make a phone's first tap only show the name
          permanent: true,
        });

        // the name or price beside a dot opens the same as the dot (a finger lands on the label as often as on the dot)
        if (item.onClick) {
          const wire = (tip) => {
            if (!tip || tip.dataset.tap) return;
            tip.dataset.tap = '1';
            tip.style.pointerEvents = 'auto';
            tip.style.cursor = 'pointer';
            L.DomEvent.on(tip, 'click', (ev) => { L.DomEvent.stop(ev); item.onClick(item.city); });
          };
          // a permanent name is already open by now, before any tooltipopen listener could hear it
          wire(marker.getTooltip() && marker.getTooltip().getElement());
          marker.on('tooltipopen', (e) => wire(e.tooltip.getElement()));
        }

        dotEntries.push({
          marker,
          fixed: item.kind === 'origin' || item.kind === 'stop',
          chip,
          w: labelWidth(item.label || mapName(item.city.name)),
          fame: item.fame === undefined ? 1 : item.fame,
          radius: (DOT_STYLE[item.kind] || DOT_STYLE.option).radius,
        });
      });
      updateNames();
    },

    showCard(city, node) {
      card.replaceChildren(node);
      card.hidden = false;
      const isPinned = Boolean(pinned) && node === pinned.node;
      card.classList.toggle('is-pinned', isPinned);
      card.classList.toggle('is-corner', isPinned);
      cardAt = { lat: city.lat, lng: city.lon };
      placeCard();
      startFollow();
    },

    // Leaving a dot brings back the pinned card, if there is one
    hideCard() {
      if (pinned) {
        this.showCard(pinned.city, pinned.node);
        return;
      }
      card.hidden = true;
      card.classList.remove('is-pinned', 'is-corner');
      cardAt = null;
    },

    pinCard(city, node) {
      pinned = { city, node };
      this.showCard(city, node);
    },

    unpinCard() {
      pinned = null;
      card.hidden = true;
      card.classList.remove('is-pinned', 'is-corner');
      cardAt = null;
    },
  };
}

// The area two boxes share, in pixels (0 when they do not touch)
function overlapArea(a, b) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

// Each country gets one label point: the centre of its largest outline.
function labelAnchor(geometry) {
  const outlines = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let best = { lat: 0, lon: 0 };
  let bestArea = -1;

  outlines.forEach((polygon) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    polygon[0].forEach(([x, y]) => {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    });
    const area = (maxX - minX) * (maxY - minY);
    if (area > bestArea) {
      bestArea = area;
      best = { lat: (minY + maxY) / 2, lon: (minX + maxX) / 2 };
    }
  });

  return { ...best, area: bestArea };
}

// Small countries only appear when the map is zoomed in, so the world view stays clear.
function labelMinZoom(area) {
  if (area > 600) return 2;
  if (area > 120) return 3;
  if (area > 25) return 4;
  return 5;
}
