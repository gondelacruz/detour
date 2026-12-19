import { ItineraryDoc } from './api';
import { addDays } from './dates';
import { Day, DayItem, PartOfDay, Schedule, Trip, uid } from './trips';

// The trip's days: made by the server's day planner (the same one as the current app), then the group's to change.

/** The parts of a day as the day editor shows them, in order: each one a place to put things. */
export type Slot = 'Breakfast' | 'Morning' | 'Lunch' | 'Afternoon' | 'Dinner' | 'Night';
export const SLOTS: Slot[] = ['Breakfast', 'Morning', 'Lunch', 'Afternoon', 'Dinner', 'Night'];
export const PARTS: PartOfDay[] = [...SLOTS, 'All day'];
const ORDER: Record<string, number> = { 'All day': -1, Breakfast: 0, Morning: 1, Lunch: 2, Afternoon: 3, 'Late afternoon': 3.5, Dinner: 4, Evening: 4.5, Night: 5 };
const PART_ORDER = (w: string) => ORDER[w] ?? 3;
const MEALS = new Set(['food']);

/** Which of the editor's slots an item sits in (older plans have late afternoons, evenings and whole days). */
export function slotOf(it: Pick<DayItem, 'when' | 'kind'>): Slot {
  switch (it.when) {
    case 'Late afternoon': return 'Afternoon';
    case 'Evening': return MEALS.has(it.kind) ? 'Dinner' : 'Night';
    case 'All day': return 'Morning';
    default: return (SLOTS as string[]).includes(it.when) ? (it.when as Slot) : 'Afternoon';
  }
}

/** The day as the editor draws it: three parts, each holding its meal and the rest (breakfast with the morning, lunch with the
    afternoon, dinner with the night). */
export type DayPart = 'Morning' | 'Afternoon' | 'Night';
export const DAY_PARTS: DayPart[] = ['Morning', 'Afternoon', 'Night'];
const PART_SLOTS: Record<DayPart, [meal: Slot, rest: Slot]> = { Morning: ['Breakfast', 'Morning'], Afternoon: ['Lunch', 'Afternoon'], Night: ['Dinner', 'Night'] };
export const slotsOf = (p: DayPart): Slot[] => PART_SLOTS[p];
export const partOf = (s: Slot): DayPart => DAY_PARTS.find((p) => PART_SLOTS[p].includes(s))!;
/** Where something put in a part of the day goes: a place to eat is that part's meal. */
export const slotIn = (p: DayPart, kind?: string): Slot => PART_SLOTS[p][kind && MEALS.has(kind) ? 0 : 1];

/** A day's items after one is dragged: `id` goes into `slot` before the item `before` (or at the slot's end). Every item takes its
    slot as its part of the day, so the order shown is the order kept; the moved one loses its set time. */
export function dropItem(items: DayItem[], id: string, slot: Slot, before?: string): DayItem[] {
  const moving = items.find((i) => i.id === id);
  if (!moving) return items;
  const rest = sortItems(items.filter((i) => i.id !== id)).map((i) => ({ ...i, when: slotOf(i) as PartOfDay }));
  const moved: DayItem = { ...moving, when: slot, time: undefined };
  const out: DayItem[] = [];
  for (const s of SLOTS) {
    const here = rest.filter((i) => i.when === s);
    if (s === slot) {
      const at = before ? here.findIndex((i) => i.id === before) : -1;
      here.splice(at < 0 ? here.length : at, 0, moved);
    }
    out.push(...here);
  }
  return out;
}

/** Kinds that are not a place to go to (getting there, a free afternoon, the hotel). */
export const NOT_A_SPOT = new Set(['travel', 'free', 'stay', 'flight', 'note', 'relax']);

export function fromDoc(doc: ItineraryDoc): Schedule {
  const part = (w: string): PartOfDay => (w in ORDER ? (w as PartOfDay) : 'Afternoon');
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

/** A day's items in the order of the day: all-day first, then by part of the day; within a part by time, else as they were put. */
export function sortItems(items: DayItem[]): DayItem[] {
  return [...items].sort((a, b) => PART_ORDER(a.when) - PART_ORDER(b.when) || (a.time && b.time ? a.time.localeCompare(b.time) : 0));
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
