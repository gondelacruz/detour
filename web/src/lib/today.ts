import { addDays, daysBetween, todayIso } from './dates';
import { slotOf, sortItems, stopOnDay } from './schedule';
import { Booking, Day, DayItem, Trip } from './trips';

// The trip on the day: which day of it today is, what is next, the tickets for today and where everyone sleeps tonight.
// All from the trip as it is kept on this phone, so it works with no signal.

export interface TodayInfo {
  /** 0 for the trip's first day; -1 for the day before it starts */
  index: number; date: string; total: number;
  day?: Day; stop: string;
  items: DayItem[];
  /** The item to do now or next, none when the day is done */
  next?: DayItem;
  /** Bookings that happen today: flights, trains, tickets, a check-in or check-out */
  tickets: { booking: Booking; what: string; time?: string }[];
  /** Where you sleep tonight (none on the last day) */
  tonight?: Booking;
  tomorrow?: Day;
}

const SLOT_HOUR: Record<string, number> = { Breakfast: 8, Morning: 10, Lunch: 13, Afternoon: 15, Dinner: 20, Night: 22 };
const hourOf = (it: DayItem) => (it.time ? Number(it.time.slice(0, 2)) + Number(it.time.slice(3, 5)) / 60 : SLOT_HOUR[slotOf(it)]);

/** The trip today, from the day before it starts to its last day; null on any other day. */
export function todayOf(t: Trip, now = new Date(), today = todayIso()): TodayInfo | null {
  if (!t.dates?.start || !t.dates.end || !t.destination) return null;
  const index = daysBetween(t.dates.start, today);
  const total = daysBetween(t.dates.start, t.dates.end) + 1;
  if (index < -1 || index >= total) return null;
  const day = index >= 0 ? t.schedule?.days[index] : undefined;
  const items = day ? sortItems(day.items).filter((it) => it.kind !== 'stay') : [];
  const done = new Set(t.doneItems || []);
  const hour = now.getHours() + now.getMinutes() / 60;
  // Next: the first thing not ticked off that has not ended yet (an hour's grace, or its own length)
  const next = items.find((it) => !done.has(it.id) && hourOf(it) + Math.max(1, it.hours || 1) > hour);
  const bookings = t.bookings || [];
  const tickets: TodayInfo['tickets'] = [];
  for (const b of bookings) {
    if (b.kind === 'stay') {
      if (b.date === today) tickets.push({ booking: b, what: 'Check in', time: b.time });
      if (b.until === today) tickets.push({ booking: b, what: 'Check out' });
      continue;
    }
    const legs = (b.legs || []).filter((l) => l.date === today);
    if (legs.length) { legs.forEach((l) => tickets.push({ booking: b, what: `${l.flightNo || 'Flight'} ${l.from || ''} → ${l.to || ''}`.replace(/\s+/g, ' ').trim(), time: l.dep })); continue; }
    if (b.date === today) tickets.push({ booking: b, what: b.title, time: b.time });
    else if (b.back?.date === today) tickets.push({ booking: b, what: `${b.back.flightNo || b.title} home`, time: b.back.time });
  }
  tickets.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  const stop = index >= 0 ? stopOnDay(t, index) : (t.plan?.stops[0]?.name || t.destination.name);
  const tonight = index < total - 1 ? bookings.find((b) => b.kind === 'stay' && b.date && b.date <= today && (!b.until || b.until > today)) : undefined;
  return { index, date: today, total, day, stop, items, next, tickets, tonight, tomorrow: t.schedule?.days[index + 1] };
}

/** Directions from where you are to a place (the map app works them out) */
export const directionsLink = (place: string, near = '') => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${place} ${near}`.trim())}`;

export const tomorrowOf = (iso: string) => addDays(iso, 1);
