import { useEffect, useMemo, useRef, useState } from 'react';
import { useSpotsAt } from '../lib/geo';
import { NOT_A_SPOT, sortItems } from '../lib/schedule';
import { Trip } from '../lib/trips';
import { Picture } from './Picture';
import { MapPin, TripMap } from './TripMap';

// The journey, the first thing on a trip's board, as a picture of the trip rather than a plan:
// - one city: the city itself in dark grey, its streets in a lighter grey, a round photo on each thing the group wants to
//   do there (in no set order), joined by a dashed line, then the same things as small cards;
// - a trip with stops, or a whole country: the country's real outline in dark grey, a photo for each stop with its nights,
//   the dashed route between them and the flight in from home.


/** What there is to do in the trip, the group's own picks first, without order: places, highlights, then the plan's spots. */
export function thingsToDo(t: Trip, max = 8): { name: string; day?: number }[] {
  const dayOf = new Map<string, number>();
  (t.schedule?.days || []).forEach((d, i) => sortItems(d.items).filter((x) => !NOT_A_SPOT.has(x.kind)).forEach((x) => { if (!dayOf.has(x.name.toLowerCase())) dayOf.set(x.name.toLowerCase(), i + 1); }));
  const names = [...(t.places || []).map((p) => p.name), ...(t.highlights || []), ...(t.schedule?.days || []).flatMap((d) => d.items.filter((x) => !NOT_A_SPOT.has(x.kind)).map((x) => x.name))];
  const seen = new Set<string>();
  const out: { name: string; day?: number }[] = [];
  for (const n of names) {
    const k = n.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push({ name: n.trim(), day: dayOf.get(k) });
  }
  return out.slice(0, max);
}

/** A short walk through the points: from the first, always to the nearest one left. */
function walk<T extends { lat: number; lon: number }>(list: T[]): T[] {
  if (list.length < 3) return list;
  const left = [...list];
  const out = [left.shift()!];
  while (left.length) {
    const a = out[out.length - 1];
    let best = 0, bd = Infinity;
    left.forEach((b, i) => { const d = (a.lat - b.lat) ** 2 + ((a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) ** 2; if (d < bd) { bd = d; best = i; } });
    out.push(left.splice(best, 1)[0]);
  }
  return out;
}

export function CityJourney({ trip, compact }: { trip: Trip; compact?: boolean }) {
  const dest = trip.destination!;
  const stop = trip.plan?.stops[0];
  const center = dest.lat != null && dest.lon != null ? { lat: dest.lat, lon: dest.lon } : stop?.lat != null && stop?.lon != null ? { lat: stop.lat, lon: stop.lon } : undefined;
  const things = thingsToDo(trip, compact ? 6 : 8);
  const found = useSpotsAt(center ? things.map((x) => ({ name: x.name, near: center })) : []);
  if (!center) return null;
  // Spots more than ~25 km out (a day trip) would shrink the city to nothing: they stay in the cards below
  const near = (p: { lat: number; lon: number }) => Math.abs(p.lat - center.lat) < 0.22 && Math.abs(p.lon - center.lon) < 0.3;
  const pins: MapPin[] = walk(things.map((x) => (found[x.name] && near(found[x.name]!) ? { key: x.name, ...found[x.name]!, label: x.name, picture: x.name, country: dest.country } : null)).filter(Boolean) as MapPin[]);
  return (
    <div className="jy-city">
      <TripMap center={center} pins={pins} height={compact ? 210 : 300} maxZoom={15} labels={false} numbers={false} dark />
      {!compact && things.length > 0 && (
        <div className="jy-cards">
          {things.map((x) => (
            <div key={x.name} className="jy-card">
              <Picture name={x.name} country={dest.country} alt="" />
              {x.day && <small>Day {x.day}</small>}
              <b>{x.name}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---- The country ----

type Geo = { type: string; properties: { name: string }; geometry: { type: string; coordinates: number[][][][] | number[][][] } };
let world: Promise<Geo[]> | null = null;
async function countries(): Promise<Geo[]> {
  world ||= (async () => {
    const [topo, { feature }] = await Promise.all([fetch(`${import.meta.env.BASE_URL}geo/countries-50m.json`).then((r) => r.json()), import('topojson-client')]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (feature(topo, topo.objects.countries) as any).features as Geo[];
  })();
  world.catch(() => { world = null; });
  return world;
}

// The map data's names where they differ from the ones the app gets for places
const ALIAS: Record<string, string> = {
  'united states': 'United States of America', usa: 'United States of America', us: 'United States of America', 'united kingdom': 'United Kingdom', uk: 'United Kingdom',
  'czech republic': 'Czechia', 'bosnia and herzegovina': 'Bosnia and Herz.', 'dominican republic': 'Dominican Rep.', 'south korea': 'South Korea', 'korea, republic of': 'South Korea',
  'north macedonia': 'Macedonia', 'côte d’ivoire': "Côte d'Ivoire", "cote d'ivoire": "Côte d'Ivoire", 'democratic republic of the congo': 'Dem. Rep. Congo', 'central african republic': 'Central African Rep.',
  'south sudan': 'S. Sudan', 'equatorial guinea': 'Eq. Guinea', 'eswatini': 'eSwatini', 'türkiye': 'Turkey', 'turkiye': 'Turkey', 'myanmar (burma)': 'Myanmar', 'vatican city': 'Vatican',
};

export function CountryJourney({ trip, compact }: { trip: Trip; compact?: boolean }) {
  const name = trip.destination?.country || trip.destination?.name || '';
  const stops = (trip.plan?.stops || []).filter((s) => s.lat != null && s.lon != null) as { name: string; nights: number; lat: number; lon: number }[];
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(350);
  const [shape, setShape] = useState<Geo | null | undefined>(undefined);
  const [geo, setGeo] = useState<typeof import('d3-geo') | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([countries(), import('d3-geo')]).then(([all, d3]) => {
      if (!live) return;
      const want = (ALIAS[name.toLowerCase()] || name).toLowerCase();
      setShape(all.find((f) => f.properties.name.toLowerCase() === want) || null);
      setGeo(d3);
    }).catch(() => live && setShape(null));
    return () => { live = false; };
  }, [name]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 350));
    ro.observe(el);
    return () => ro.disconnect();
  }, [shape]);
  const drawn = useMemo(() => {
    if (!shape || !geo) return null;
    // Only the mainland and the islands the trip goes to: far-off islands and territories would shrink the country
    let f: Geo = shape;
    if (shape.geometry.type === 'MultiPolygon') {
      const polys = shape.geometry.coordinates as number[][][][];
      const size = (p: number[][][]) => { const xs = p[0].map((c) => c[0]), ys = p[0].map((c) => c[1]); return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)); };
      const biggest = Math.max(...polys.map(size));
      const visited = (p: number[][][]) => stops.some((s) => { const xs = p[0].map((c) => c[0]), ys = p[0].map((c) => c[1]); return s.lon >= Math.min(...xs) - 1 && s.lon <= Math.max(...xs) + 1 && s.lat >= Math.min(...ys) - 1 && s.lat <= Math.max(...ys) + 1; });
      const keep = polys.filter((p) => size(p) >= biggest * 0.04 || visited(p));
      const main = polys.find((p) => size(p) === biggest)!;
      const near = (p: number[][][]) => { const a = main[0], b = p[0]; const ax = a.reduce((s, c) => s + c[0], 0) / a.length, bx = b.reduce((s, c) => s + c[0], 0) / b.length; const ay = a.reduce((s, c) => s + c[1], 0) / a.length, by = b.reduce((s, c) => s + c[1], 0) / b.length; return Math.hypot(ax - bx, ay - by) < 25; };
      f = { ...shape, geometry: { type: 'MultiPolygon', coordinates: keep.filter((p) => near(p) || visited(p)) } };
    }
    const maxH = compact ? 240 : 440;
    const pad = 28;
    const proj = geo.geoMercator().fitWidth(w - pad * 2, f as never);
    let path = geo.geoPath(proj);
    let [[, y0], [, y1]] = path.bounds(f as never);
    if (y1 - y0 > maxH - pad * 2) {
      proj.fitSize([w - pad * 2, maxH - pad * 2], f as never);
      path = geo.geoPath(proj);
      [[, y0], [, y1]] = path.bounds(f as never);
    }
    const [[x0], [x1]] = path.bounds(f as never);
    const dx = pad + (w - pad * 2 - (x1 - x0)) / 2 - x0, dy = pad - y0;
    const at = (lon: number, lat: number) => { const p = proj([lon, lat])!; return { x: p[0] + dx, y: p[1] + dy }; };
    return { d: path(f as never) || '', dx, dy, h: y1 - y0 + pad * 2, at };
  }, [shape, geo, w, compact, stops.map((s) => s.name).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (shape === null) return <TripMap center={stops[0] || { lat: 0, lon: 0 }} pins={stops.map((s) => ({ key: s.name, lat: s.lat, lon: s.lon, label: s.name, sub: `${s.nights} night${s.nights === 1 ? '' : 's'}`, picture: s.name, country: name }))} height={compact ? 220 : 340} maxZoom={9} />;
  const pts = drawn ? stops.map((s) => ({ ...s, ...drawn.at(s.lon, s.lat) })) : [];
  const home = trip.people.find((p) => p.me)?.from;
  return (
    <div className="jy-country" ref={box}>
      <div className="jy-shape" style={{ height: drawn?.h || (compact ? 240 : 360) }}>
        {drawn && (
          <svg width={w} height={drawn.h} aria-hidden="true">
            <path d={drawn.d} transform={`translate(${drawn.dx} ${drawn.dy})`} fill="#3a3936" />
            {home && pts[0] && <path d={`M${w - 34} 24 Q ${(w + pts[0].x) / 2} ${pts[0].y * 0.2} ${pts[0].x} ${pts[0].y}`} fill="none" stroke="#a09d93" strokeWidth="2" strokeDasharray="5 6" />}
            {pts.length > 1 && <path d={pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')} fill="none" stroke="#f0b49a" strokeWidth="3" strokeDasharray="7 6" strokeLinecap="round" strokeLinejoin="round" />}
          </svg>
        )}
        {home && pts[0] && <span className="jy-from"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ transform: 'rotate(-120deg)' }}><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z" /></svg>From {home}</span>}
        {pts.map((p, i) => (
          <div key={p.name} className={`jy-stop${p.x > w * 0.6 ? ' left' : ''}`} style={{ left: p.x, top: p.y }}>
            <span className="jy-dot"><Picture name={p.name} country={name} alt="" />{pts.length > 1 && <i>{i + 1}</i>}</span>
            {!compact && <span className="jy-label"><b>{p.name}</b><small>{p.nights} night{p.nights === 1 ? '' : 's'}</small></span>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- Day by day ----

/** The trip as big photos down the page, left and right, each with a big number and a line of what it is, joined by a dotted
    line: a day each once the days are planned, else the things to do. */
export function FilmJourney({ trip, compact, across }: { trip: Trip; compact?: boolean; across?: boolean }) {
  const days = trip.schedule?.days || [];
  const rows = days.length
    ? days.map((d) => ({ name: sortItems(d.items).find((x) => !NOT_A_SPOT.has(x.kind))?.name || d.stop, sub: d.title, where: d.stop }))
    : thingsToDo(trip, 6).map((x) => ({ name: x.name, sub: '', where: trip.destination?.name || '' }));
  const list = rows.slice(0, compact ? 3 : 7);
  if (!list.length) return null;
  if (across) {
    // Side by side: a card a day to swipe through, on a dotted line with the day's number
    return (
      <ol className="jy-rail">
        {rows.slice(0, 10).map((r, i) => (
          <li key={`${r.name}-${i}`}>
            <span className="jy-rail-num"><b>{String(i + 1).padStart(2, '0')}</b>{i < Math.min(rows.length, 10) - 1 && <i aria-hidden="true" />}</span>
            <Picture name={r.name} country={trip.destination?.country} alt="" />
            <strong>{r.name}</strong>
            {r.sub && <small>{r.sub}</small>}
          </li>
        ))}
      </ol>
    );
  }
  return (
    <ol className={`jy-film${compact ? ' compact' : ''}`}>
      {list.map((r, i) => (
        <li key={`${r.name}-${i}`} className={i % 2 ? 'right' : ''}>
          <Picture name={r.name} country={trip.destination?.country} alt="" />
          <span className="jy-film-txt">
            <b>{String(i + 1).padStart(2, '0')}</b>
            <strong>{r.name}</strong>
            {r.sub && <small>{r.sub}</small>}
          </span>
          {i < list.length - 1 && (
            <svg className="jy-film-line" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
              <path d={i % 2 ? 'M70 0 C 70 18, 30 12, 30 30' : 'M30 0 C 30 18, 70 12, 70 30'} fill="none" stroke="var(--accent)" strokeWidth="2.2" strokeDasharray="1.5 7" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
          )}
        </li>
      ))}
    </ol>
  );
}
