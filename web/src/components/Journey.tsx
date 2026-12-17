import { useEffect, useMemo, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { originsOf } from '../lib/ideaFacts';
import { useSpotsAt, useWhereIs } from '../lib/geo';
import { NOT_A_SPOT, sortItems } from '../lib/schedule';
import { Trip } from '../lib/trips';
import { Picture } from './Picture';
import { MapPin, TripMap } from './TripMap';

// The journey, the first thing on a trip's board, as a picture of the trip rather than a plan:
// - one city: the city itself in dark grey, its streets in a lighter grey, a round photo on each thing the group wants to
//   do there (in no set order), joined by a dashed line, then the same things as small cards;
// - a trip with stops, or a whole country: the country's real outline in dark grey, a photo for each stop with its nights,
//   the dashed route between them, each name placed where it covers nothing else.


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
  const route = trip.plan?.stops || [];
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
  // Where each stop is: its saved point when that is inside the country; else (none saved, or one that landed elsewhere, like the
  // Galicia in Poland for a trip in Spain) looked up near the trip's place
  const box4 = useMemo(() => {
    if (!shape) return null;
    const flat = (shape.geometry.coordinates as unknown as number[][][][]).flat(2) as unknown as number[][];
    const pts2 = shape.geometry.type === 'Polygon' ? (shape.geometry.coordinates as unknown as number[][][]).flat() : flat;
    const xs = pts2.map((c) => c[0]), ys = pts2.map((c) => c[1]);
    return { x0: Math.min(...xs) - 1, x1: Math.max(...xs) + 1, y0: Math.min(...ys) - 1, y1: Math.max(...ys) + 1 };
  }, [shape]);
  const inside = (s: { lat?: number; lon?: number }) => s.lat != null && s.lon != null && (!box4 || (s.lon >= box4.x0 && s.lon <= box4.x1 && s.lat >= box4.y0 && s.lat <= box4.y1));
  const dest = trip.destination;
  const anchor = dest?.lat != null && dest?.lon != null && inside(dest) ? { lat: dest.lat, lon: dest.lon }
    : (() => { const s = route.find((x) => inside(x)); return s ? { lat: s.lat!, lon: s.lon! } : box4 ? { lat: (box4.y0 + box4.y1) / 2, lon: (box4.x0 + box4.x1) / 2 } : undefined; })();
  const lost = shape === undefined ? [] : route.filter((s) => !inside(s)).map((s) => s.name);
  const looked = useSpotsAt(anchor ? [...new Set(lost)].map((n) => ({ name: `${n}, ${name}`, near: anchor })) : []);
  const placed = route.map((s) => {
    if (inside(s)) return { name: s.name, nights: s.nights, lat: s.lat!, lon: s.lon! };
    const p = looked[`${s.name}, ${name}`];
    return p ? { name: s.name, nights: s.nights, lat: p.lat, lon: p.lon } : null;
  }).filter((x): x is { name: string; nights: number; lat: number; lon: number } => !!x);
  // A place gone back to (Madrid, Galicia, then Madrid) is one stop on the map with both its numbers; the line still goes back
  const stops = placed.reduce<{ name: string; nights: number; lat: number; lon: number; order: number[] }[]>((out, s, k) => {
    const same = out.find((o) => o.name.toLowerCase() === s.name.toLowerCase());
    if (same) { same.nights += s.nights; same.order.push(k + 1); } else out.push({ ...s, order: [k + 1] });
    return out;
  }, []);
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
  }, [shape, geo, w, compact, stops.map((s) => `${s.name}@${s.lat},${s.lon}`).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (shape === null) return <TripMap center={stops[0] || { lat: 0, lon: 0 }} pins={stops.map((s) => ({ key: s.name, lat: s.lat, lon: s.lon, label: s.name, sub: `${s.nights} night${s.nights === 1 ? '' : 's'}`, picture: s.name, country: name }))} height={compact ? 220 : 340} maxZoom={9} />;
  const pts = drawn ? spread(stops.map((s) => ({ ...s, ...drawn.at(s.lon, s.lat) })), compact ? 40 : 56, w, drawn.h) : [];
  const labels = drawn && !compact ? placeLabels(pts, w, drawn.h) : [];
  return (
    <div className="jy-country" ref={box}>
      <div className="jy-shape" style={{ height: drawn?.h || (compact ? 240 : 360) }}>
        {drawn && (
          <svg width={w} height={drawn.h} aria-hidden="true">
            <path d={drawn.d} transform={`translate(${drawn.dx} ${drawn.dy})`} fill="#3a3936" />
            {placed.length > 1 && <path d={placed.map((s, i) => { const p = pts.find((q) => q.name.toLowerCase() === s.name.toLowerCase())!; return p ? `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}` : ''; }).join(' ').replace(/^L/, 'M')} fill="none" stroke="#f0b49a" strokeWidth="3" strokeDasharray="7 6" strokeLinecap="round" strokeLinejoin="round" />}
          </svg>
        )}
        {pts.map((p, i) => (
          <div key={p.name} className="jy-stop" style={{ left: p.x, top: p.y }}>
            <span className="jy-dot"><Picture name={p.name} country={name} alt="" />{placed.length > 1 && <i>{(stops[i]?.order || [i + 1]).join('·')}</i>}</span>
          </div>
        ))}
        {labels.map((l, i) => (
          <span key={pts[i].name} className="jy-label" style={{ left: l.x, top: l.y, width: l.w }}><b>{pts[i].name}</b><small>{pts[i].nights} night{pts[i].nights === 1 ? '' : 's'}</small></span>
        ))}
      </div>
    </div>
  );
}

type Pt = { name: string; nights: number; x: number; y: number };
/** Photos of stops close together pushed apart just enough not to cover each other, and kept inside the picture. */
function spread<T extends Pt>(pts: T[], size: number, w: number, h: number): T[] {
  const out = pts.map((p) => ({ ...p }));
  const r = size / 2 + 2;
  for (let k = 0; k < 60; k++) {
    let moved = false;
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i], b = out[j];
      let dx = b.x - a.x, dy = b.y - a.y;
      let d = Math.hypot(dx, dy);
      if (d >= size + 4) continue;
      if (d < 0.01) { dx = 1; dy = 0.3; d = Math.hypot(dx, dy); }
      const push = (size + 4 - d) / 2;
      a.x -= (dx / d) * push; a.y -= (dy / d) * push; b.x += (dx / d) * push; b.y += (dy / d) * push;
      moved = true;
    }
    out.forEach((p) => { p.x = Math.min(w - r, Math.max(r, p.x)); p.y = Math.min(h - r, Math.max(r, p.y)); });
    if (!moved) break;
  }
  return out;
}

/** Each stop's name where it covers no photo and no other name: beside the photo, or above or below it, whichever is clearest. */
function placeLabels(pts: Pt[], w: number, h: number) {
  type Box = { x: number; y: number; w: number; h: number };
  const R = 28, GAP = 6, LH = 40;
  const hit = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const dots: Box[] = pts.map((p) => ({ x: p.x - R, y: p.y - R, w: R * 2, h: R * 2 }));
  const placed: Box[] = [];
  // Busy stops first: the most crowded ones get the best places
  const order = pts.map((_, i) => i).sort((a, b) => crowd(b) - crowd(a));
  function crowd(i: number) { return pts.filter((q, j) => j !== i && Math.hypot(q.x - pts[i].x, q.y - pts[i].y) < 140).length; }
  const result: Box[] = new Array(pts.length);
  for (const i of order) {
    const p = pts[i];
    const lw = Math.min(140, Math.max(p.name.length * 8.6, 62) + 22);
    const tries: Box[] = [
      { x: p.x + R + GAP, y: p.y - LH / 2, w: lw, h: LH },
      { x: p.x - R - GAP - lw, y: p.y - LH / 2, w: lw, h: LH },
      { x: p.x - lw / 2, y: p.y + R + GAP, w: lw, h: LH },
      { x: p.x - lw / 2, y: p.y - R - GAP - LH, w: lw, h: LH },
      { x: p.x + R * 0.7, y: p.y + R * 0.7, w: lw, h: LH },
      { x: p.x - R * 0.7 - lw, y: p.y + R * 0.7, w: lw, h: LH },
      { x: p.x + R * 0.7, y: p.y - R * 0.7 - LH, w: lw, h: LH },
      { x: p.x - R * 0.7 - lw, y: p.y - R * 0.7 - LH, w: lw, h: LH },
    ];
    let best = tries[0], score = Infinity;
    tries.forEach((b, k) => {
      const out = Math.max(0, -b.x) + Math.max(0, b.x + b.w - w) + Math.max(0, -b.y) + Math.max(0, b.y + b.h - h);
      const s = [...dots, ...placed].reduce((n, o) => n + hit(b, o), 0) + out * 60 + k;
      if (s < score) { score = s; best = b; }
    });
    // Inside the picture, whatever happens
    best = { ...best, x: Math.min(w - best.w - 2, Math.max(2, best.x)), y: Math.min(h - best.h - 2, Math.max(2, best.y)) };
    placed.push(best);
    result[i] = best;
  }
  return result;
}

// ---- What we are doing ----

const KIND_NAMES: Record<string, string> = {
  museum: 'Museums', sight: 'Sights', walk: 'Wandering', view: 'Viewpoints', market: 'Markets', food: 'Food and drink', trip: 'Day trips',
};

/** The trip in a few lines, in the order it happens: for one city, the kinds of things the group will do (museums, a hike, the
    markets) with a few of each; for a trip with stops, the stops with their nights and what is on in each. Short on purpose. */
export function SummaryJourney({ trip, compact }: { trip: Trip; compact?: boolean }) {
  const days = trip.schedule?.days || [];
  const stops = trip.plan?.stops || [];
  const country = trip.destination?.country;
  type Row = { key: string; title: string; line: string; picture: string; where?: string };
  let rows: Row[] = [];
  if (stops.length > 1) {
    rows = stops.map((s) => {
      const spots = [...new Set(days.filter((d) => d.stop === s.name).flatMap((d) => sortItems(d.items).filter((x) => !NOT_A_SPOT.has(x.kind)).map((x) => x.name)))];
      return { key: s.name, title: s.name, line: [`${s.nights} night${s.nights === 1 ? '' : 's'}`, spots.slice(0, 2).join(', ')].filter(Boolean).join(' · '), picture: s.name, where: country };
    });
  } else {
    const groups = new Map<string, string[]>();
    days.forEach((d) => sortItems(d.items).forEach((x) => {
      if (NOT_A_SPOT.has(x.kind)) return;
      const k = KIND_NAMES[x.kind] ? x.kind : 'sight';
      const list = groups.get(k) || [];
      if (!list.includes(x.name)) list.push(x.name);
      groups.set(k, list);
    }));
    rows = [...groups.entries()].map(([k, names]) => ({ key: k, title: KIND_NAMES[k], line: names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : ''), picture: names[0], where: trip.destination?.name }));
    // Nothing planned yet: the group's own top things, one a line
    if (!rows.length) rows = thingsToDo(trip, 5).map((x) => ({ key: x.name, title: x.name, line: '', picture: x.name, where: trip.destination?.name }));
  }
  const list = rows.slice(0, compact ? 3 : 5);
  if (!list.length) return null;
  return (
    <ol className={`jy-sum${compact ? ' compact' : ''}`}>
      {list.map((r, i) => (
        <li key={r.key}>
          <span className="jy-sum-pic"><Picture name={r.picture} country={r.where} alt="" /><i>{i + 1}</i></span>
          <span className="jy-sum-txt"><b>{r.title}</b>{r.line && <small>{r.line}</small>}</span>
        </li>
      ))}
    </ol>
  );
}

// ---- The flights in ----

/** Everyone's flight in: a dashed arc from each home city to the place, on a map. */
export function FlightsJourney({ trip, compact }: { trip: Trip; compact?: boolean }) {
  const account = useAccount();
  const origins = originsOf(trip, account.homeCity);
  const dest = trip.destination;
  const first = trip.plan?.stops?.find((s) => s.lat != null && s.lon != null);
  const to = dest?.lat != null && dest?.lon != null ? { lat: dest.lat, lon: dest.lon } : first ? { lat: first.lat!, lon: first.lon! } : null;
  const cities = [...new Set(origins.map((o) => o.origin))];
  const found = useWhereIs(cities);
  if (!to) return null;
  if (!cities.length) return <p className="empty-block">Add where everyone flies from in Who's going to see the flights in.</p>;
  const from = cities.filter((c) => found[c]).map((c) => ({ city: c, ...found[c]!, who: origins.filter((o) => o.origin === c).map((o) => (o.person.me ? 'You' : o.person.name)) }));
  const pins: MapPin[] = [
    ...from.map((f) => ({ key: `home-${f.city}`, lat: f.lat, lon: f.lon, label: f.city, sub: f.who.join(', '), picture: f.city, initial: f.who[0]?.[0]?.toUpperCase() || '·' })),
    { key: 'to', ...to, label: dest?.name || first?.name || '', picture: dest?.name || first?.name || '', country: dest?.kind === 'city' ? dest.country : undefined },
  ];
  return <TripMap center={to} pins={pins} arcs={from.map((f) => ({ from: f, to }))} line={false} numbers={false} labels height={compact ? 220 : 300} maxZoom={6} />;
}
