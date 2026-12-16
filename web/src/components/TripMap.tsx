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
export interface MapArc { from: { lat: number; lon: number }; to: { lat: number; lon: number } }

/** How the map takes touches: all of them (it fills the screen), two fingers only (it sits in a page that scrolls), or none. */
export type Gestures = 'full' | 'cooperative' | 'none';

let lib: Promise<typeof import('maplibre-gl')> | null = null;
const loadLib = () => (lib ||= Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')]).then(([m]) => ((m as unknown as { default?: typeof import('maplibre-gl') }).default || m)));

const ACCENT = { light: '#b8532f', dark: '#f0b49a' };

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

export function TripMap({ center, pins, height = 340, maxZoom = 14, line = true, labels = true, numbers = true, dark = false, padTop = 0, padBottom = 0, gestures = 'cooperative', arcs = [], className = '', onPick, onPin }: {
  center: { lat: number; lon: number }; pins: MapPin[]; height?: number; maxZoom?: number; line?: boolean; labels?: boolean;
  numbers?: boolean; dark?: boolean; padTop?: number; padBottom?: number; gestures?: Gestures; arcs?: MapArc[]; className?: string;
  /** Called with the country or city whose name was tapped on the map */
  onPick?: (p: { name: string; kind: 'country' | 'city'; lat: number; lon: number }) => void;
  /** Called with a pin's key when it is tapped, in place of its little card */
  onPin?: (key: string) => void;
}) {
  const pick = useRef(onPick);
  pick.current = onPick;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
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
      const [lib, style] = await Promise.all([loadLib(), mapStyle(look)]);
      if (!live || !canvas.current) return;
      ml.current = lib;
      m = new lib.Map({
        container: canvas.current, style, center: [center.lon, center.lat], zoom: 11, attributionControl: false, maxZoom: 18,
        interactive: gestures !== 'none', cooperativeGestures: gestures === 'cooperative', dragRotate: false, pitchWithRotate: false, touchPitch: false,
        fadeDuration: 0,
      });
      m.touchZoomRotate?.disableRotation();
      m.on('error', () => { /* a tile that did not load: the rest of the map still works */ });
      m.on('click', (e) => {
        if ((e.originalEvent.target as HTMLElement)?.closest?.('.tmap-pin')) return;
        setSel('');
        if (!pick.current || !m) return;
        // The place names drawn on the map (countries, cities, towns) near the tap
        const near = m.queryRenderedFeatures([[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]])
          .filter((f) => (f as unknown as { sourceLayer?: string }).sourceLayer === 'place');
        const kindOf = (f: (typeof near)[number]) => (f.properties?.class === 'country' ? 'country' : 'city');
        const hit = near.find((f) => f.properties?.class === 'country') || near.find((f) => ['city', 'town', 'village', 'island'].includes(f.properties?.class));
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
        setReady(true);
      });
      map.current = m;
    })().catch(() => live && setFailed(true));
    return () => { live = false; markers.current.forEach((x) => x.remove()); markers.current.clear(); setEls({}); m?.remove(); map.current = null; };
  }, [look, gestures]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Frame the pins (and the flights) in the part of the map that shows
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const h = m.getContainer().clientHeight, w = m.getContainer().clientWidth;
    const room = Math.max(0, h - padTop - padBottom - 120);
    const top = room > 0 ? padTop + 50 : 30, bottom = room > 0 ? padBottom + 50 : 30;
    const pts = [...pins, ...arcs.flatMap((a) => [a.from, a.to])];
    const duration = fitted.current ? 450 : 0;
    fitted.current = true;
    if (pts.length > 1) {
      const lons = pts.map((p) => p.lon), lats = pts.map((p) => p.lat);
      m.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: { top, bottom, left: Math.min(50, w / 5), right: Math.min(gestures === 'none' ? 50 : 72, w / 4) }, maxZoom, duration });
    } else {
      const p = pts[0] || center;
      m.easeTo({ center: [p.lon, p.lat], zoom: Math.min(maxZoom, 13), padding: { top: room > 0 ? padTop : 0, bottom: room > 0 ? padBottom : 0, left: 0, right: 0 }, duration });
    }
  }, [ready, sig, padTop, padBottom, maxZoom, gestures]); // eslint-disable-line react-hooks/exhaustive-deps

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
