import { flightLookup, LiveSegment } from './api';
import { addDays, daysBetween } from './dates';
import { Booking, DayItem, FlightLeg, Trip } from './trips';

// Booked flights made into tickets: each flight looked up by its number on its date (the airline, its logo, the airports, the times
// and the waits between), and the landing put on the right day of the schedule.

export const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const length = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`);
export const airlineCode = (no?: string) => (no || '').toUpperCase().replace(/\s+/g, '').match(/^([A-Z0-9]{2})\d/)?.[1] || '';
/** The airline's logo: the one Google gave with the flight, else Google's by its two-letter code */
export const logoOf = (l: { logo?: string; flightNo?: string; number?: string }) =>
  l.logo || (airlineCode(l.flightNo || l.number) ? `https://www.gstatic.com/flights/airline_logos/70px/${airlineCode(l.flightNo || l.number)}.png` : '');

/** One direction's flights filled in from what was found: flights not typed but part of the same journey are added. */
export function legsFromSegments(dir: FlightLeg['dir'], date: string, segs: LiveSegment[]): FlightLeg[] {
  return segs.map((s) => ({
    dir, date: addDays(date, Math.floor(s.depart / 1440)), flightNo: s.number, airline: s.airline, logo: s.logo || undefined,
    from: s.from, fromName: s.from_name, to: s.to, toName: s.to_name, dep: clock(s.depart), arr: clock(s.arrive),
    nextDay: Math.floor(s.arrive / 1440) - Math.floor(s.depart / 1440) || undefined, minutes: s.length, layover: s.layover || undefined,
  }));
}

/** Looks up both directions. Where nothing is found the flights stay as typed. Never throws. */
export async function lookUp(legs: FlightLeg[], from?: string, to?: string, home?: string): Promise<{ legs: FlightLeg[]; found: number }> {
  let found = 0;
  const out: FlightLeg[] = [];
  for (const dir of ['out', 'back'] as const) {
    const mine = legs.filter((l) => l.dir === dir);
    const numbers = mine.map((l) => l.flightNo || '').filter(Boolean);
    const a = dir === 'out' ? from : home || to, b = dir === 'out' ? to : from;
    const date = mine[0]?.date;
    if (!numbers.length || !date || !a || !b) { out.push(...mine); continue; }
    try {
      const r = await flightLookup(a, b, date, numbers);
      // The server only answers found when the flights it gives hold at least one of the numbers (it also reads "Emirates 201")
      if (r.found && r.segments?.length) {
        out.push(...legsFromSegments(dir, date, r.segments));
        found += 1;
        continue;
      }
    } catch { /* kept as typed */ }
    out.push(...mine);
  }
  return { legs: out, found };
}

/** Who a booking's flights are for, as the schedule says it: '' for you (or a trip of one), else "Sara", "Sara and Omar". */
function whoFlies(t: Trip, b: Booking): string {
  const people = (b.who || []).map((id) => t.people.find((p) => p.id === id)).filter(Boolean) as Trip['people'];
  if (!people.length || people.some((p) => p.me) || t.people.length < 2) return '';
  const names = people.map((p) => p.name);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The schedule with this booking's landing (on the day it lands) and the flight home (on its day), replacing what it put there before.
    Your own flights move plans made before you land; someone else's landing is put on the day with their name. */
export function withFlightsOnDays(t: Trip, b: Booking): Trip {
  if (!t.schedule || !t.dates) return t;
  const start = t.dates.start;
  const tag = `fl${b.id}`.replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
  const days = t.schedule.days.map((d) => ({ ...d, items: d.items.filter((i) => !i.id.startsWith(tag)) }));
  const legs = b.legs || [];
  const put = (date: string | undefined, item: Omit<DayItem, 'id'>, k: string) => {
    if (!date) return;
    const i = daysBetween(start, date);
    if (i < 0 || i >= days.length) return;
    days[i] = { ...days[i], items: [...days[i].items, { ...item, id: `${tag}${k}` }] };
  };
  const partOf = (hhmm?: string): DayItem['when'] => { const h = Number((hhmm || '12').slice(0, 2)); return h < 12 ? 'Morning' : h < 18 ? 'Afternoon' : 'Evening'; };
  const out = legs.filter((l) => l.dir === 'out');
  const land = out[out.length - 1];
  const them = whoFlies(t, b);
  if (land && them) {
    const date = land.date && land.nextDay ? addDays(land.date, land.nextDay) : land.date;
    put(date, { when: partOf(land.arr), time: land.arr, kind: 'flight', name: `${them} land${them.includes(' and ') ? '' : 's'} in ${land.toName || land.to || t.destination?.name || 'the city'}`,
      area: out.map((l) => l.flightNo).filter(Boolean).join(' → ') || undefined, note: land.airline || undefined }, 'a');
  } else if (land) {
    const date = land.date && land.nextDay ? addDays(land.date, land.nextDay) : land.date;
    // Nothing planned before the plane lands: those plans move to after it
    const order = ['Breakfast', 'Morning', 'Lunch', 'Afternoon', 'Late afternoon', 'Dinner', 'Evening', 'Night'];
    const at = partOf(land.arr), i = date ? daysBetween(start, date) : -1;
    if (i >= 0 && i < days.length) days[i] = { ...days[i], items: days[i].items.map((it) => order.indexOf(it.when) >= 0 && order.indexOf(it.when) < order.indexOf(at) && !it.time ? { ...it, when: at } : it) };
    put(date, { when: at, time: land.arr, kind: 'flight', name: `Land in ${land.toName || land.to || t.destination?.name || 'the city'}`,
      area: out.map((l) => l.flightNo).filter(Boolean).join(' → ') || undefined, note: land.airline ? `${land.airline}${out.length > 1 ? `, via ${out.slice(0, -1).map((l) => l.to).join(', ')}` : ''}` : undefined }, 'a');
  }
  const back = legs.filter((l) => l.dir === 'back');
  if (back[0]) {
    put(back[0].date, { when: back[0].dep ? partOf(back[0].dep) : 'Morning', time: back[0].dep, kind: 'flight', name: `${them ? `${them}'s flight` : 'Flight'} home from ${back[0].fromName || back[0].from || t.destination?.name || 'the airport'}`,
      area: back.map((l) => l.flightNo).filter(Boolean).join(' → ') || undefined, note: back[0].airline }, 'b');
  }
  return { ...t, schedule: { ...t.schedule, days } };
}
