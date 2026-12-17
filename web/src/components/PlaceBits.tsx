import { CityInfo, CountryInfo, ExploreTrip, PlacePrice } from '../lib/api';
import { MONTHS } from '../lib/dates';
import { euros } from '../lib/roamState';

// What a place's page and its quick sheet share: the sample trip there (what the itinerary is written for, and what is liked),
// and the budget that adds it up.

export type Costs = { stay: number; food: number; transport: number };
export const dayCost = (c?: Costs | null) => (c ? c.stay + c.food + c.transport : null);

/** A few days there, as Explore would show it. A country: its best two or three places, the nights shared between them. */
export function placeTrip({ name, kind, nights, country, city, land, highlights, cityNames }: {
  name: string; kind: 'city' | 'country'; nights: number; country: string; city: CityInfo | null; land: CountryInfo | null; highlights: string[]; cityNames: string[];
}): ExploreTrip {
  const climate = kind === 'country' ? land?.climate : city?.climate;
  const best = (climate?.best_months || []).map((m) => MONTHS.indexOf(m) + 1).filter((m) => m > 0);
  const day = dayCost(kind === 'country' ? land?.costs : city?.costs);
  const where = kind === 'country' ? (highlights.length ? highlights : cityNames).slice(0, nights >= 6 ? 3 : 2) : [name];
  const stops = where.length ? where.map((n, k) => {
    const dot = land?.dots.find((d) => d.name === n);
    const each = Math.floor(nights / where.length) + (k < nights % where.length ? 1 : 0);
    return { name: n, nights: Math.max(1, each), lat: dot?.lat ?? (kind === 'city' ? city?.lat ?? null : null), lon: dot?.lon ?? (kind === 'city' ? city?.lon ?? null : null) };
  }) : [{ name, nights, lat: null, lon: null }];
  return {
    id: `${kind}-${name.toLowerCase()}-${nights}`, title: nights > 2 ? `${nights} days in ${name}` : `A weekend in ${name}`, country, code: null,
    themes: [kind], best, summary: highlights.length ? `${highlights.slice(0, 3).join(', ')}.` : `A few days in ${name}.`,
    picture: name, stops, plan: [], days: nights + 1,
    day_each: day, total_each: day != null ? day * nights : null,
  };
}

/** Flights, a day there and the nights, added up for each person and for everyone */
export function PlaceBudget({ price, costs, nights, people, flying, to }: {
  price: PlacePrice | null; costs?: Costs | null; nights: number; people: number; flying: number; to?: string;
}) {
  const day = dayCost(costs);
  return (
    <div className="lt-costs">
      <div><span>Flights, round trip{to ? ` to ${to}` : ''}{flying > 1 ? ', each' : ''}</span><b>{price ? euros(price.each) : '—'}</b></div>
      <div><span>A day there: stay, food and getting around</span><b>{day != null ? euros(day) : '—'}</b></div>
      <div><span>{nights} night{nights > 1 ? 's' : ''} there</span><b>{day != null ? euros(day * nights) : '—'}</b></div>
      <div className="total"><span>About, each</span><b>{day != null || price ? euros((day || 0) * nights + (price?.each || 0)) : '—'}</b></div>
      {people > 1 && day != null && price && <div><span>All {people} of you</span><b>{euros(day * nights * people + price.total)}</b></div>}
      <p className="small muted">Estimates before any discounts{!flying ? '. Add where you fly from to include flights' : ''}.</p>
    </div>
  );
}
