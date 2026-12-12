import { CityInfo, CountryInfo } from './api';
import { daysBetween, parse } from './dates';
import { StopPlan } from './trips';

export interface PlanOption { id: 'A' | 'B' | 'C'; title: string; days: number; stops: StopPlan[]; pickCity?: boolean }

/** Nights split over the stops, the first stop getting the most (it is usually where people land). */
export function splitNights(total: number, names: { name: string; lat?: number; lon?: number }[]): StopPlan[] {
  const n = Math.max(1, Math.min(names.length, total || 1));
  const stops = names.slice(0, n);
  const weights = stops.map((_, i) => (i === 0 ? 1.5 : 1));
  const sum = weights.reduce((a, b) => a + b, 0);
  const nights = weights.map((w) => Math.max(1, Math.floor((total * w) / sum)));
  let left = total - nights.reduce((a, b) => a + b, 0);
  for (let i = 0; left > 0; i = (i + 1) % nights.length, left--) nights[i]++;
  for (let i = nights.length - 1; left < 0 && i >= 0; i--) while (left < 0 && nights[i] > 1) { nights[i]--; left++; }
  return stops.map((s, i) => ({ name: s.name, lat: s.lat, lon: s.lon, nights: nights[i] }));
}

/** Three ways to do a country: across it, a couple of cities, or one city (which one is asked). Lengths follow the dates when known. */
export function countryOptions(info: CountryInfo, dates?: { start: string; end: string }): PlanOption[] {
  const cities = info.dots.length ? info.dots : info.cities.map((name) => ({ name, lat: undefined, lon: undefined }));
  const fixed = dates ? daysBetween(dates.start, dates.end) + 1 : 0;
  const days = (normal: number) => fixed || normal;
  const options: PlanOption[] = [];
  if (cities.length >= 3) options.push({ id: 'A', title: `Through the whole of ${info.country}`, days: days(12), stops: splitNights(days(12) - 1, cities.slice(0, Math.min(5, Math.max(3, Math.round(days(12) / 3))))) });
  if (cities.length >= 2) options.push({ id: 'B', title: 'A couple of cities', days: days(7), stops: splitNights(days(7) - 1, cities.slice(0, 2)) });
  options.push({ id: 'C', title: 'Just one city', days: days(4), stops: splitNights(days(4) - 1, cities.slice(0, 1)), pickCity: cities.length > 1 });
  return options;
}

export const SEASONS = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];

/** "Japan in spring", or just the place when there are no dates. */
export function titleFor(place: string, start?: string) {
  return start ? `${place} in ${SEASONS[parse(start).getMonth()]}` : place;
}

export const dailyCostOf = (c?: CountryInfo['costs'] | CityInfo['costs']) =>
  (c ? { stay: Math.round(c.stay), food: Math.round(c.food), transport: Math.round(c.transport) } : undefined);
