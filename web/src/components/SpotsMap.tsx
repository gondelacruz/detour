import { useSpotsAt } from '../lib/geo';
import { Trip } from '../lib/trips';
import { Gestures, MapPin, TripMap } from './TripMap';

export interface Spot { name: string; sub?: string; info?: string; lat?: number; lon?: number; stop?: string }

/** Where a stop of the trip is: its own point, else the destination's. */
export function nearOf(t: Trip, stop?: string): { lat: number; lon: number } | undefined {
  const s = (t.plan?.stops || []).find((x) => x.name === stop && x.lat != null && x.lon != null);
  if (s) return { lat: s.lat!, lon: s.lon! };
  const d = t.destination;
  if (d?.lat != null && d?.lon != null) return { lat: d.lat, lon: d.lon };
  const first = (t.plan?.stops || []).find((x) => x.lat != null && x.lon != null);
  return first ? { lat: first.lat!, lon: first.lon! } : undefined;
}

/** A map of spots in order: a round picture for each, numbered, joined by a dashed line. Spots without a point are looked up
    near their city; those not found stay off the map. */
export function SpotsMap({ trip, spots, height = 300, line = true, labels, legend = false, padTop, padBottom, gestures }: {
  trip: Trip; spots: Spot[]; height?: number; line?: boolean; labels?: boolean; legend?: boolean; padTop?: number; padBottom?: number; gestures?: Gestures;
}) {
  const center = nearOf(trip, spots[0]?.stop);
  const ask = spots.filter((s) => s.lat == null || s.lon == null).map((s) => ({ name: s.name, near: nearOf(trip, s.stop) })).filter((q) => q.near) as { name: string; near: { lat: number; lon: number } }[];
  const found = useSpotsAt(ask);
  if (!center) return null;
  const pins = spots.map((s) => {
    const at = s.lat != null && s.lon != null ? { lat: s.lat, lon: s.lon } : found[s.name];
    return at ? { key: s.name, ...at, label: s.name, sub: s.sub, info: s.info, picture: s.name, country: s.stop || trip.destination?.name } : null;
  }).filter(Boolean) as MapPin[];
  return (
    <div className="spots-map">
      <TripMap center={center} pins={pins} height={height} maxZoom={16} line={line} labels={labels ?? pins.length <= 4} padTop={padTop} padBottom={padBottom} gestures={gestures} />
      {legend && spots.length > 0 && (
        <ol className="jm-legend">
          {spots.map((s) => { const n = pins.findIndex((p) => p.key === s.name); return <li key={s.name}><i>{n >= 0 ? n + 1 : '·'}</i><span>{s.sub && <small>{s.sub}</small>}{s.name}</span></li>; })}
        </ol>
      )}
    </div>
  );
}
