import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api';
import { Picture } from './Picture';

// The trip on a map: the places in order as round pictures joined by a dashed line. The map is the tile provider the server
// names (/api/map/config), else CARTO's Voyager map of OpenStreetMap, sharp on phone screens.

export interface MapPin { key: string; lat: number; lon: number; label: string; sub?: string; picture: string; country?: string }

const OSM = { url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', attribution: '© OpenStreetMap contributors © CARTO', max_zoom: 19 };
let tiles: Promise<typeof OSM> | null = null;
const tileSource = () => (tiles ||= apiGet<{ tiles: typeof OSM | null }>('map/config').then((b) => ({ ...OSM, ...(b.tiles || {}) })).catch(() => OSM));

const TILE = 256;
const worldX = (lon: number, z: number) => ((lon + 180) / 360) * TILE * 2 ** z;
const worldY = (lat: number, z: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};

/** The highest zoom at which every point fits in the box with room around it. */
function fitZoom(points: { lat: number; lon: number }[], w: number, h: number, maxZoom: number, pad: number) {
  for (let z = maxZoom; z > 2; z--) {
    const xs = points.map((p) => worldX(p.lon, z)), ys = points.map((p) => worldY(p.lat, z));
    if (Math.max(...xs) - Math.min(...xs) <= w - pad * 2 && Math.max(...ys) - Math.min(...ys) <= h - pad * 2) return z;
  }
  return 3;
}

export function TripMap({ center, pins, height = 340, maxZoom = 14, line = true, labels = true, numbers = true, dark = false, tiles: own }: {
  center: { lat: number; lon: number }; pins: MapPin[]; height?: number; maxZoom?: number; line?: boolean; labels?: boolean;
  numbers?: boolean; dark?: boolean; tiles?: typeof OSM;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);
  const [src, setSrc] = useState<typeof OSM | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 340));
    ro.observe(el);
    setW(el.clientWidth || 340);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (own) setSrc(own); else tileSource().then(setSrc); }, [own?.url]); // eslint-disable-line react-hooks/exhaustive-deps
  const points = pins.length ? pins : [center];
  const z = Math.min(src?.max_zoom || 19, pins.length > 1 ? fitZoom(points, w, height, maxZoom, 46) : Math.min(maxZoom, 13));
  // The centre of the map: the middle of the pins, or the city
  const xs = points.map((p) => worldX(p.lon, z)), ys = points.map((p) => worldY(p.lat, z));
  const cx = pins.length > 1 ? (Math.min(...xs) + Math.max(...xs)) / 2 : worldX(center.lon, z);
  const cy = pins.length > 1 ? (Math.min(...ys) + Math.max(...ys)) / 2 : worldY(center.lat, z);
  const left = cx - w / 2, top = cy - height / 2;
  const n = 2 ** z;
  const cells: { x: number; y: number; key: string }[] = [];
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w) / TILE); tx++) {
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + height) / TILE); ty++) {
      if (ty >= 0 && ty < n) cells.push({ x: tx, y: ty, key: `${tx}/${ty}` });
    }
  }
  const at = (p: { lat: number; lon: number }) => ({ x: worldX(p.lon, z) - left, y: worldY(p.lat, z) - top });
  const spots = pins.map(at);
  return (
    <div ref={box} className={`tmap${dark ? ' dark' : ''}`} style={{ height }} role="img" aria-label={pins.length ? `Map: ${pins.map((p) => p.label).join(', ')}` : 'Map'}>
      <div className="tmap-tiles" aria-hidden="true">
        {src && cells.map((c) => (
          <img key={c.key} alt="" draggable={false} loading="lazy"
            src={src.url.replace('{s}', 'abcd'[(((c.x + c.y) % 4) + 4) % 4]).replace('{r}', '@2x').replace('{z}', String(z)).replace('{x}', String(((c.x % n) + n) % n)).replace('{y}', String(c.y))}
            style={{ left: c.x * TILE - left, top: c.y * TILE - top }} />
        ))}
      </div>
      {line && spots.length > 1 && (
        <svg className="tmap-line" width={w} height={height} aria-hidden="true">
          <path d={spots.map((s, i) => `${i ? 'L' : 'M'}${s.x.toFixed(1)} ${s.y.toFixed(1)}`).join(' ')} fill="none" stroke={dark ? '#f0b49a' : 'var(--accent)'} strokeWidth="2.5" strokeDasharray="7 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      {pins.map((p, i) => (
        <div key={p.key} className={`tmap-pin${spots[i].x > w * 0.62 ? ' left' : ''}`} style={{ left: spots[i].x, top: spots[i].y }}>
          <span className="tmap-dot"><Picture name={p.picture} country={p.country} alt="" />{numbers && <i>{i + 1}</i>}</span>
          {labels && <span className="tmap-label"><b>{p.label}</b>{p.sub && <small>{p.sub}</small>}</span>}
        </div>
      ))}
      <span className="tmap-credit">{src?.attribution || OSM.attribution}</span>
    </div>
  );
}
