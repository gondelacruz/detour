import type { ExploreTrip } from './api';
import { stopOnDay } from './schedule';
import { Day, DayItem, PartOfDay, SavedPlace, Schedule, Trip, daysOf, uid } from './trips';

// An itinerary found on Explore, used on one of your own trips: all of it, or one of its days. Explore writes a day as a few
// sentences ("Walk the Alfama at dawn, then lunch in Baixa. Sunset at the Graça viewpoint."); here each sentence becomes a
// spot in the day, in order through the day.

export type PlanEntry = ExploreTrip['plan'][number];

/** The days an entry covers: "3" → [3], "2–4" → [2, 3, 4] */
export function daysIn(entry: PlanEntry): number[] {
  const m = entry.days.match(/(\d+)\s*(?:[–—-]\s*(\d+))?/);
  if (!m) return [];
  const a = +m[1], b = m[2] ? +m[2] : a;
  return b >= a && b - a < 30 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a];
}

/** The sentences of a day's text: the things to do */
export function activities(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|;\s+/)
    .map((s) => s.trim().replace(/[.;]+$/, ''))
    .filter((s) => s.length > 2)
    .slice(0, 8);
}

const ORDER: PartOfDay[] = ['Morning', 'Afternoon', 'Late afternoon', 'Evening'];
const partFor = (i: number, n: number): PartOfDay => ORDER[Math.min(ORDER.length - 1, Math.floor((i * ORDER.length) / Math.max(n, 1)))];

/** One day of an Explore itinerary as spots for a trip's day (a range of days shares its sentences out between them) */
export function itemsFor(entry: PlanEntry, day?: number): Omit<DayItem, 'id'>[] {
  const all = activities(entry.text);
  const range = daysIn(entry);
  const k = day != null && range.length > 1 ? range.indexOf(day) : -1;
  const mine = k >= 0 ? all.filter((_, i) => Math.floor((i * range.length) / all.length) === k) : all;
  return mine.map((name, i) => ({ when: partFor(i, mine.length), kind: 'sight', name, area: entry.place, note: undefined }));
}

/** The entry that covers day n (from 1), or the nearest one before it */
export function entryFor(plan: PlanEntry[], n: number): PlanEntry | undefined {
  return plan.find((e) => daysIn(e).includes(n)) || [...plan].reverse().find((e) => (daysIn(e)[0] || 0) <= n);
}

const emptySchedule = (): Schedule => ({ days: [], pool: {}, stay: [], tips: [], ai: [], made: new Date().toISOString() });

/** The trip's days, as they are or one empty day for each day of the trip */
export function daysOfTrip(t: Trip): Day[] {
  if (t.schedule?.days.length) return t.schedule.days;
  const n = Math.max(1, daysOf(t));
  return Array.from({ length: n }, (_, i) => ({ id: uid(), stop: stopOnDay(t, i), title: `Day ${i + 1}`, items: [] }));
}

const withItems = (items: Omit<DayItem, 'id'>[]) => items.map((it) => ({ ...it, id: uid() }));
const titleOf = (entry: PlanEntry, day?: number) => itemsFor(entry, day)[0]?.name || entry.place;

/** The whole itinerary on the trip: each day of the trip gets the matching day of the itinerary (the trip's own stops stay) */
export function applyAll(t: Trip, plan: PlanEntry[]): Trip {
  const days = daysOfTrip(t).map((d, i) => {
    const e = entryFor(plan, i + 1);
    return e ? { ...d, title: titleOf(e, i + 1), items: withItems(itemsFor(e, i + 1)) } : d;
  });
  return { ...t, schedule: { ...(t.schedule || emptySchedule()), days } };
}

/** One day of the itinerary in place of one of the trip's days (index from 0) */
export function replaceDay(t: Trip, entry: PlanEntry, index: number, day?: number): Trip {
  const days = daysOfTrip(t).map((d, i) => (i === index ? { ...d, title: titleOf(entry, day), items: withItems(itemsFor(entry, day)) } : d));
  return { ...t, schedule: { ...(t.schedule || emptySchedule()), days } };
}

/** One day of the itinerary added to one of the trip's days, leaving what is there */
export function addToDay(t: Trip, entry: PlanEntry, index: number, day?: number): Trip {
  const days = daysOfTrip(t).map((d, i) => {
    if (i !== index) return d;
    const have = new Set(d.items.map((x) => x.name.toLowerCase()));
    return { ...d, items: [...d.items, ...withItems(itemsFor(entry, day).filter((x) => !have.has(x.name.toLowerCase())))] };
  });
  return { ...t, schedule: { ...(t.schedule || emptySchedule()), days } };
}

/** One day of the itinerary kept in the trip's places, to fit in later */
export function addToPlaces(t: Trip, entry: PlanEntry, from: string, day?: number): Trip {
  const have = new Set((t.places || []).map((p) => p.name.toLowerCase()));
  const stops = t.plan?.stops.map((s) => s.name) || [];
  const stop = stops.find((s) => s.toLowerCase() === entry.place.toLowerCase());
  const added: SavedPlace[] = itemsFor(entry, day)
    .filter((x) => !have.has(x.name.toLowerCase()))
    .map((x) => ({ id: uid(), name: x.name, stop, area: entry.place, kind: x.kind, source: 'typed', via: `From “${from}” on Explore`, toSchedule: true, addedAt: new Date().toISOString() }));
  return { ...t, places: [...(t.places || []), ...added] };
}

/** What to ask Explore for: other ways to spend these days in this place */
export function itineraryQuery(t: Trip): string {
  const n = daysOf(t);
  const where = t.plan?.stops.length ? t.plan.stops.map((s) => s.name).join(', ') : t.destination?.name || t.title;
  return `${n ? `${n}-day ` : ''}itineraries for ${where}: different styles of trip, same place`;
}
