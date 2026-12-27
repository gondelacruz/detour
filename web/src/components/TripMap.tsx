import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Map as MlMap, Marker } from 'maplibre-gl';
import { MAP_CREDIT, mapStyle } from '../lib/mapstyle';
import { Picture } from './Picture';
import { StaticMap } from './StaticMap';

// The trip on a map that moves: drag it, pinch or use + and − to zoom, tap a pin to see what it is. The places are round
// pictures, in order joined by a dashed line; flights in are dashed arcs from each home. The map library loads only when a map
// is on screen. Where it cannot run, a still map stands in.

export interface MapPin {
  key: string; lat: number; lon: number; label: string; sub?: string; picture: string; country?: string;
  /** A line or two about it, shown when the pin is tapped */
  info?: string;
  /** A home: a small dark dot with this letter instead of a picture */
  initial?: string;
}
/** A small round dot with a name (and a price) beside it: a city of a country on Roam. Names that would overlap are hidden until zoomed in. */
export interface MapDot { key: string; lat: number; lon: number; label: string; note?: string; big?: boolean; tone?: 'plain' | 'accent' }
export interface MapArc { from: { lat: number; lon: number }; to: { lat: number; lon: number } }

/** How the map takes touches: all of them (it fills the screen), two fingers only (it sits in a page that scrolls), or none. */
export type Gestures = 'full' | 'cooperative' | 'none';

let lib: Promise<typeof import('maplibre-gl')> | null = null;
const loadLib = () => (lib ||= Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')])
  .then(([m]) => ((m as unknown as { default?: typeof import('maplibre-gl') }).default || m))
  .catch((e) => { lib = null; throw e; }));   // asked again next time, not stuck on one bad load

/** The page is older than the site (a new version went out since it opened): its map code is gone, so load the new one, once */
function staleReload(e: unknown) {
  const text = String((e as Error)?.message || e);
  if (!/dynamically imported module|Importing a module script failed|Unable to preload/i.test(text) || !navigator.onLine) return false;
  try { if (sessionStorage.getItem('detour.mapReload')) return false; sessionStorage.setItem('detour.mapReload', '1'); } catch { return false; }
  location.reload();
  return true;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ACCENT = { light: '#b8532f', dark: '#f0b49a' };

// Country shapes for painting whole countries (Roam's visa and price layers), loaded once. Their names are the server's.
const OUTLINE_ALIAS: Record<string, string> = {
  'The Bahamas': 'Bahamas', 'Ivory Coast': "Côte d'Ivoire", 'Democratic Republic of the Congo': 'Congo (DRC)',
  'Republic of the Congo': 'Congo (Republic)', 'Czech Republic': 'Czechia', 'Guinea Bissau': 'Guinea-Bissau', Macedonia: 'North Macedonia',
  'Republic of Serbia': 'Serbia', Swaziland: 'Eswatini', 'East Timor': 'Timor-Leste', 'United Republic of Tanzania': 'Tanzania',
  'United States of America': 'United States', 'West Bank': 'Palestine', 'Northern Cyprus': 'Cyprus', Somaliland: 'Somalia',
  'Western Sahara': 'Western Sahara (disputed territory)',
};
type Outlines = { type: 'FeatureCollection'; features: { type: 'Feature'; id?: string; properties: { name: string; key?: string; iso3?: string }; geometry: unknown }[] };
let outlines: Promise<Outlines> | null = null;
export const loadOutlines = () => (outlines ||= fetch('/data/countries.geo.json').then((r) => { if (!r.ok) throw new Error('no outlines'); return r.json(); })
  .then((d: Outlines) => { d.features.forEach((f) => { f.properties.key = OUTLINE_ALIAS[f.properties.name] || f.properties.name; f.properties.iso3 = String(f.id || ''); }); return d; })
  .catch((e) => { outlines = null; throw e; }));

/** The way along the earth's surface from a to b, as points: flights drawn as curves. */
function greatCircle(a: { lat: number; lon: number }, b: { lat: number; lon: number }, n = 64): [number, number][] {
  const r = Math.PI / 180;
  const [la1, lo1, la2, lo2] = [a.lat * r, a.lon * r, b.lat * r, b.lon * r];
  const d = 2 * Math.asin(Math.sqrt(Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2));
  if (d < 1e-6) return [[a.lon, a.lat], [b.lon, b.lat]];
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(la1) * Math.cos(lo1) + B * Math.cos(la2) * Math.cos(lo2);
    const y = A * Math.cos(la1) * Math.sin(lo1) + B * Math.cos(la2) * Math.sin(lo2);
    const z = A * Math.sin(la1) + B * Math.sin(la2);
    out.push([Math.atan2(y, x) / r, Math.atan2(z, Math.sqrt(x * x + y * y)) / r]);
  }
  // Keep the line whole across the date line
  for (let i = 1; i < out.length; i++) { while (out[i][0] - out[i - 1][0] > 180) out[i][0] -= 360; while (out[i][0] - out[i - 1][0] < -180) out[i][0] += 360; }
  return out;
}

const lineData = (coords: [number, number][][]) => ({ type: 'FeatureCollection' as const, features: coords.filter((c) => c.length > 1).map((c) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: c } })) });

export function TripMap({ center, pins, height = 340, maxZoom = 14, line = true, labels = true, numbers = true, dark = false, padTop = 0, padBottom = 0, gestures = 'cooperative', arcs = [], className = '', onPick, onPin, countries, outlined, frame = 'pins', dots, onDot }: {
  center: { lat: number; lon: number }; pins: MapPin[]; height?: number; maxZoom?: number; line?: boolean; labels?: boolean;
  numbers?: boolean; dark?: boolean; padTop?: number; padBottom?: number; gestures?: Gestures; arcs?: MapArc[]; className?: string;
  /** Called with the country or city whose name was tapped on the map */
  onPick?: (p: { name: string; kind: 'country' | 'city'; lat: number; lon: number }) => void;
  /** Called with a pin's key when it is tapped, in place of its little card */
  onPin?: (key: string) => void;
  /** Whole countries painted: the server's country name to a colour. Given (even empty), the shapes load and a tap anywhere in a country picks it */
  countries?: Record<string, string>;
  /** A country drawn with a dark outline */
  outlined?: string;
  /** What the view follows: the pins (the default), or the center and maxZoom alone (pins stay where they are) */
  frame?: 'pins' | 'center';
  /** City dots with names; the map frames them when they change */
  dots?: MapDot[];
  onDot?: (key: string) => void;
}) {
  const pick = useRef(onPick);
  pick.current = onPick;
  const dotTap = useRef(onDot);
  dotTap.current = onDot;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Each pin is a marker of the map's own, so it moves in the same frame as the map; React draws into its element
  const ml = useRef<typeof import('maplibre-gl') | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const [els, setEls] = useState<Record<string, HTMLElement>>({});
  const [sel, setSel] = useState('');
  const fitted = useRef(false);
  const look = dark ? 'dark' : 'light';

  useEffect(() => {
    let live = true;
    let m: MlMap | null = null;
    setReady(false); fitted.current = false;
    (async () => {
      // The map code and its style can fail to load on a weak connection: try again twice before the still map
      let got: [typeof import('maplibre-gl'), Awaited<ReturnType<typeof mapStyle>>] | null = null;
      for (let i = 0; i < 3 && !got; i++) {
        try { got = await Promise.all([loadLib(), mapStyle(look)]); } catch (e) { if (i === 2 || !live) throw e; await wait(700 * (i + 1)); }
      }
      const [lib, style] = got!;
      if (!live || !canvas.current) return;
      ml.current = lib;
      m = new lib.Map({
        container: canvas.current, style, center: [center.lon, center.lat], zoom: 11, attributionControl: false, maxZoom: 18,
        interactive: gestures !== 'none', cooperativeGestures: gestures === 'cooperative', dragRotate: false, pitchWithRotate: false, touchPitch: false,
        fadeDuration: 0,
      });
      m.touchZoomRotate?.disableRotation();
      m.on('error', () => { /* a tile that did not load: the rest of the map still works */ });
      // iPhones take the map's drawing away when memory runs low (a grey map that does not move): start it again
      let lost: ReturnType<typeof setTimeout> | undefined;
      m.on('webglcontextlost', () => { lost = setTimeout(() => live && setAttempt((n) => n + 1), 1200); });
      m.on('webglcontextrestored', () => clearTimeout(lost));
      m.on('click', (e) => {
        if ((e.originalEvent.target as HTMLElement)?.closest?.('.tmap-pin')) return;
        setSel('');
        if (!m) return;
        if (m.getLayer('dots-dot')) {
          const dot = m.queryRenderedFeatures([[e.point.x - 12, e.point.y - 12], [e.point.x + 12, e.point.y + 12]], { layers: ['dots-dot', 'dots-text'] })[0];
          if (dot && dotTap.current) { dotTap.current(String(dot.properties?.key)); return; }
        }
        if (!pick.current) return;
        // The place names drawn on the map (countries, cities, towns) near the tap
        const near = m.queryRenderedFeatures([[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]])
          .filter((f) => (f as unknown as { sourceLayer?: string }).sourceLayer === 'place');
        const kindOf = (f: (typeof near)[number]) => (f.properties?.class === 'country' ? 'country' : 'city');
        const town = near.find((f) => ['city', 'town', 'village', 'island'].includes(f.properties?.class));
        const shape = m.getLayer('countries-fill') ? m.queryRenderedFeatures(e.point, { layers: ['countries-fill'] })[0] : undefined;
        if (shape && !town) { pick.current({ name: String(shape.properties?.key), kind: 'country', lat: e.lngLat.lat, lon: e.lngLat.lng }); return; }
        const hit = (shape ? town : near.find((f) => f.properties?.class === 'country')) || town;
        const name = hit && (hit.properties?.['name:en'] || hit.properties?.name_en || hit.properties?.name);
        if (hit && name) pick.current({ name: String(name), kind: kindOf(hit), lat: e.lngLat.lat, lon: e.lngLat.lng });
      });
      m.on('load', () => {
        if (!live || !m) return;
        const colour = ACCENT[look];
        m.addSource('route', { type: 'geojson', data: lineData([]) });
        m.addSource('arcs', { type: 'geojson', data: lineData([]) });
        m.addLayer({ id: 'arcs', type: 'line', source: 'arcs', paint: { 'line-color': colour, 'line-width': 2, 'line-dasharray': [1.2, 1.6], 'line-opacity': 0.85 }, layout: { 'line-cap': 'round' } });
        m.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': colour, 'line-width': 2.6, 'line-dasharray': [1.6, 1.4] }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
        m.addSource('dots', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        m.addLayer({ id: 'dots-dot', type: 'circle', source: 'dots', paint: {
          'circle-radius': ['case', ['get', 'big'], 7, 5], 'circle-color': ['case', ['==', ['get', 'tone'], 'accent'], colour, '#ffffff'],
          'circle-stroke-color': ['case', ['==', ['get', 'tone'], 'accent'], '#ffffff', '#1f1f1d'], 'circle-stroke-width': 1.6 } });
        m.addLayer({ id: 'dots-text', type: 'symbol', source: 'dots', layout: {
          'text-field': ['case', ['==', ['get', 'note'], ''], ['get', 'label'], ['format', ['get', 'label'], {}, '\n', {}, ['get', 'note'], { 'text-color': colour, 'font-scale': 0.9 }]],
          'text-font': ['Noto Sans Bold'], 'text-size': 12.5, 'text-variable-anchor': ['left', 'right'], 'text-radial-offset': 0.75, 'text-justify': 'auto',
          'symbol-sort-key': ['get', 'rank'], 'text-allow-overlap': false, 'text-padding': 3 },
        paint: { 'text-color': '#1c1c1a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 } });
        setReady(true);
      });
      map.current = m;
    })().catch((e) => {
      if (!live) return;
      console.warn('[map] the moving map could not start, showing the still one:', e);
      if (!staleReload(e)) setFailed(true);
    });
    return () => { live = false; markers.current.forEach((x) => x.remove()); markers.current.clear(); setEls({}); m?.remove(); map.current = null; };
  }, [look, gestures, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Showing the still map: try the moving one again when the connection comes back or the app is opened again
  useEffect(() => {
    if (!failed) return;
    const again = () => { if (document.visibilityState === 'visible' && navigator.onLine) { setFailed(false); setAttempt((n) => n + 1); } };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    return () => { window.removeEventListener('online', again); document.removeEventListener('visibilitychange', again); };
  }, [failed]);

  // Keep the canvas the size of its box
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => map.current?.resize());
    ro.observe(el);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sig = `${pins.map((p) => `${p.key}@${p.lat.toFixed(4)},${p.lon.toFixed(4)}`).join('|')}#${arcs.map((a) => `${a.from.lat},${a.from.lon}`).join('|')}#${line}`;
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    (m.getSource('route') as import('maplibre-gl').GeoJSONSource | undefined)?.setData(lineData(line && pins.length > 1 ? [pins.filter((p) => !p.initial).map((p) => [p.lon, p.lat] as [number, number])] : []));
    (m.getSource('arcs') as import('maplibre-gl').GeoJSONSource | undefined)?.setData(lineData(arcs.map((a) => greatCircle(a.from, a.to))));
    // The markers: new ones added, gone ones removed, moved ones moved
    const have = markers.current;
    const keys = new Set(pins.map((p) => p.key));
    have.forEach((mk, k) => { if (!keys.has(k)) { mk.remove(); have.delete(k); } });
    pins.forEach((p) => {
      let mk = have.get(p.key);
      if (!mk && ml.current) {
        const el = document.createElement('div');
        el.className = 'tmap-marker';
        // Anchored at the middle of the round picture, its label to the right
        mk = new ml.current.Marker({ element: el, anchor: 'left', offset: [p.initial ? -14 : -21, 0] }).setLngLat([p.lon, p.lat]).addTo(m);
        have.set(p.key, mk);
      }
      mk?.setLngLat([p.lon, p.lat]);
    });
    setEls(Object.fromEntries([...have].map(([k, mk]) => [k, mk.getElement()])));
  }, [ready, sig]); // eslint-disable-line react-hooks/exhaustive-deps

  // Whole countries, painted under the names
  const paint = countries ? JSON.stringify(countries) : '';
  const [shapes, setShapes] = useState(false);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || countries === undefined) return;
    let live = true;
    if (!m.getSource('countries')) {
      loadOutlines().then((d) => {
        if (!live || !map.current || map.current.getSource('countries')) return;
        const mm = map.current;
        const below = mm.getStyle().layers.find((l) => l.type === 'symbol')?.id;
        mm.addSource('countries', { type: 'geojson', data: d as unknown as GeoJSON.FeatureCollection });
        mm.addLayer({ id: 'countries-fill', type: 'fill', source: 'countries', paint: { 'fill-color': 'rgba(0,0,0,0)', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.82, 5, 0.4, 6.5, 0.12] } }, below);
        mm.addLayer({ id: 'countries-line', type: 'line', source: 'countries', paint: { 'line-color': '#1c1c1a', 'line-width': 1.8, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 3.5, 1, 6, 0.25] }, filter: ['==', ['get', 'key'], ''] }, below);
        setShapes(true);
      }).catch(() => { /* no shapes: the map still works */ });
      return () => { live = false; };
    }
    const pairs = Object.entries(countries).flat();
    m.setPaintProperty('countries-fill', 'fill-color', pairs.length ? ['match', ['get', 'key'], ...pairs, 'rgba(0,0,0,0)'] as unknown as string : 'rgba(0,0,0,0)');
    m.setFilter('countries-line', ['==', ['get', 'key'], outlined || '']);
    return () => { live = false; };
  }, [ready, shapes, paint, outlined]); // eslint-disable-line react-hooks/exhaustive-deps

  // The city dots: drawn, and framed when they change
  const dotSig = (dots || []).map((d) => `${d.key}@${d.lat.toFixed(3)},${d.lon.toFixed(3)}:${d.note || ''}:${d.tone || ''}`).join('|');
  const dotPlaces = (dots || []).map((d) => d.key).join('|');
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    (m.getSource('dots') as import('maplibre-gl').GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: (dots || []).map((d, i) => ({
      type: 'Feature', properties: { key: d.key, label: d.label, note: d.note || '', big: !!d.big, tone: d.tone || 'plain', rank: i },
      geometry: { type: 'Point', coordinates: [d.lon, d.lat] } })) });
  }, [ready, dotSig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !dots?.length) return;
    const h = m.getContainer().clientHeight, w = m.getContainer().clientWidth;
    if (dots.length === 1) { m.easeTo({ center: [dots[0].lon, dots[0].lat], zoom: 5.5, duration: 600 }); return; }
    const lons = dots.map((p) => p.lon), lats = dots.map((p) => p.lat);
    m.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
      { padding: { top: Math.min(90, h / 5), bottom: Math.min(80, h / 5), left: Math.min(40, w / 8), right: Math.min(90, w / 4) }, maxZoom: 6, duration: 600 });
  }, [ready, dotPlaces]); // eslint-disable-line react-hooks/exhaustive-deps

  // With dots showing, the map's own town and city names go, so the only places named are the ones to choose from (country
  // names stay, for bearings)
  const quiet = !!dots?.length;
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    for (const l of m.getStyle().layers) {
      const src = (l as { 'source-layer'?: string })['source-layer'];
      if (l.type !== 'symbol' || src !== 'place' || /country|continent/.test(l.id)) continue;
      m.setLayoutProperty(l.id, 'visibility', quiet ? 'none' : 'visible');
    }
  }, [ready, quiet]);

  // Frame the pins (and the flights) in the part of the map that shows
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const h = m.getContainer().clientHeight, w = m.getContainer().clientWidth;
    const room = Math.max(0, h - padTop - padBottom - 120);
    const top = room > 0 ? padTop + 50 : 30, bottom = room > 0 ? padBottom + 50 : 30;
    const pts = frame === 'center' ? [] : [...pins, ...arcs.flatMap((a) => [a.from, a.to])];
    const duration = fitted.current ? 450 : 0;
    fitted.current = true;
    if (pts.length > 1) {
      const lons = pts.map((p) => p.lon), lats = pts.map((p) => p.lat);
      m.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: { top, bottom, left: Math.min(50, w / 5), right: Math.min(gestures === 'none' ? 50 : 72, w / 4) }, maxZoom, duration });
    } else {
      const p = pts[0] || center;
      m.easeTo({ center: [p.lon, p.lat], zoom: Math.min(maxZoom, 13), padding: { top: room > 0 ? padTop : 0, bottom: room > 0 ? padBottom : 0, left: 0, right: 0 }, duration });
    }
  }, [ready, frame === 'center' ? '' : sig, padTop, padBottom, maxZoom, gestures, frame, frame === 'center' ? `${center.lat},${center.lon}` : '']); // eslint-disable-line react-hooks/exhaustive-deps

  if (failed) return <StaticMap center={center} pins={pins} height={height} maxZoom={maxZoom} line={line} labels={labels} numbers={numbers} dark={dark} padTop={padTop} padBottom={padBottom} />;
  const picked = pins.find((p) => p.key === sel);
  let n = 0;
  return (
    <div ref={box} className={`tmap live${dark ? ' dark' : ''} ${className}`} style={{ height }}>
      <div ref={canvas} className="tmap-canvas" aria-label={pins.length ? `Map: ${pins.map((p) => p.label).join(', ')}` : 'Map'} />
      {pins.map((p) => {
        const el = els[p.key];
        if (!el) return null;
        const num = p.initial ? 0 : ++n;
        return createPortal(
          <button className={`tmap-pin${p.initial ? ' home' : ''}${sel === p.key ? ' on' : ''}`} onClick={() => (onPin ? onPin(p.key) : setSel(sel === p.key ? '' : p.key))} aria-label={p.label}>
            {p.initial ? <span className="tmap-home">{p.initial}</span>
              : <span className="tmap-dot"><Picture name={p.picture} country={p.country} alt="" />{numbers && <i>{num}</i>}</span>}
            {(labels || p.initial) && <span className="tmap-label"><b>{p.label}</b>{p.sub && <small>{p.sub}</small>}</span>}
          </button>, el, p.key);
      })}
      {gestures !== 'none' && ready && (
        <div className="tmap-zoom" style={{ top: padTop + 12 }}>
          <button aria-label="Zoom in" onClick={() => map.current?.zoomIn()}>+</button>
          <button aria-label="Zoom out" onClick={() => map.current?.zoomOut()}>−</button>
        </div>
      )}
      {picked && (
        <div className="tmap-card" style={{ bottom: padBottom + 14 }} onClick={(e) => e.stopPropagation()}>
          {!picked.initial && <Picture name={picked.picture} country={picked.country} alt="" />}
          <span className="tmap-card-txt">
            {picked.sub && <small>{picked.sub}</small>}
            <b>{picked.label}</b>
            {picked.info && <p>{picked.info}</p>}
            <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${picked.label} ${picked.country || ''}`.trim())}`} target="_blank" rel="noreferrer">Open in Maps</a>
          </span>
          <button className="tmap-card-x" aria-label="Close" onClick={() => setSel('')}>×</button>
        </div>
      )}
      <span className="tmap-credit" style={{ bottom: padBottom + 4 }}>{MAP_CREDIT}</span>
    </div>
  );
}
