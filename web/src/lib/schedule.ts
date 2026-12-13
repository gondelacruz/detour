import { ItineraryDoc } from './api';
import { addDays } from './dates';
import { Day, DayItem, PartOfDay, Schedule, Trip, uid } from './trips';

// The trip's days: made by the server's day planner (the same one as the current app), then the group's to change.

export const PARTS: PartOfDay[] = ['Morning', 'Afternoon', 'Late afternoon', 'Evening', 'All day'];
const PART_ORDER = (w: string) => { const i = PARTS.indexOf(w as PartOfDay); return i < 0 ? 5 : w === 'All day' ? -1 : i; };

/** Kinds that are not a place to go to (getting there, a free afternoon, the hotel). */
export const NOT_A_SPOT = new Set(['travel', 'free', 'stay', 'flight', 'note', 'relax']);

export function fromDoc(doc: ItineraryDoc): Schedule {
  const part = (w: string): PartOfDay => (PARTS.includes(w as PartOfDay) ? (w as PartOfDay) : 'Afternoon');
  return {
    days: doc.days.map((d) => ({
      id: d.id || uid(), stop: d.stop, title: d.title,
      items: d.items.map((i): DayItem => ({ id: i.id || uid(), when: part(i.when), time: i.time, kind: i.kind, name: i.name, area: i.area || undefined, hours: i.hours, note: i.note || undefined, lat: i.lat ?? undefined, lon: i.lon ?? undefined })),
    })),
    pool: doc.pool || {}, stay: doc.stay || [], tips: (doc.tips || []).map((t) => ({ stop: t.stop, text: t.text })),
    ai: doc.guide?.ai || [], made: new Date().toISOString(),
  };
}

/** The date of day i (0 first), when the trip has dates. */
export const dateOfDay = (t: Trip, i: number) => (t.dates ? addDays(t.dates.start, i) : undefined);

/** A day's items in the order of the day: all-day first, then by time or part of the day. */
export function sortItems(items: DayItem[]): DayItem[] {
  return [...items].sort((a, b) => (a.time && b.time ? a.time.localeCompare(b.time) : PART_ORDER(a.when) - PART_ORDER(b.when)));
}

export function moveItem(days: Day[], itemId: string, toDay: string): Day[] {
  const item = days.flatMap((d) => d.items).find((i) => i.id === itemId);
  if (!item) return days;
  return days.map((d) => ({ ...d, items: d.id === toDay ? [...d.items.filter((i) => i.id !== itemId), item] : d.items.filter((i) => i.id !== itemId) }));
}

export interface JourneyNode { key: string; label: string; title: string; place: string; country?: string; sub?: string }

/** The trip as a few pictures to join with arrows: a day's main spot when there is a schedule, else each stop. At most `max`. */
export function journeyNodes(t: Trip, max = 8): JourneyNode[] {
  const country = t.destination?.country;
  let nodes: JourneyNode[] = [];
  if (t.schedule?.days.length) {
    t.schedule.days.forEach((d, i) => {
      const spot = sortItems(d.items).find((it) => !NOT_A_SPOT.has(it.kind));
      if (spot) nodes.push({ key: d.id, label: `Day ${i + 1}`, title: spot.name, place: spot.name, country: d.stop, sub: d.stop });
    });
  } else if (t.plan?.stops.length) {
    nodes = t.plan.stops.map((s, i) => ({ key: `${s.name}-${i}`, label: `${s.nights} night${s.nights === 1 ? '' : 's'}`, title: s.name, place: s.name, country }));
    (t.highlights || []).slice(0, Math.max(0, 4 - nodes.length)).forEach((h, i) => nodes.push({ key: `h${i}`, label: 'Highlight', title: h, place: h, country: t.destination?.name }));
  }
  if (nodes.length <= max) return nodes;
  // keep the first and the last, and an even spread between
  const step = (nodes.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => nodes[Math.round(i * step)]);
}

export interface StopRange { name: string; nights: number; firstDay: number; checkin?: string; checkout?: string }

/** Each stop with the day it starts on and, with dates, its check-in and check-out. */
export function stopRanges(t: Trip): StopRange[] {
  let day = 0;
  return (t.plan?.stops || []).map((s) => {
    const r: StopRange = { name: s.name, nights: s.nights, firstDay: day, checkin: dateOfDay(t, day), checkout: dateOfDay(t, day + s.nights) };
    day += s.nights;
    return r;
  });
}

/** Where the group sleeps on night i, by the plan. */
export function stopOnDay(t: Trip, i: number): string {
  const ranges = stopRanges(t);
  return (ranges.find((r) => i >= r.firstDay && i < r.firstDay + r.nights) || ranges[ranges.length - 1])?.name || t.destination?.name || '';
}

export const mapsLink = (name: string, near = '') => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${near}`.trim())}`;
