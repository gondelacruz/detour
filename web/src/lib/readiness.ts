import { stopRanges } from './schedule';
import { todosOf } from './todos';
import { daysOf, flyersOf, Trip } from './trips';

// How ready a trip is, part by part, for the top of its Overview: flights for everyone who flies, a bed for every night, the
// days planned, and the to do list.

export interface ReadyPart { key: 'flights' | 'stays' | 'days' | 'todo'; label: string; done: number; of: number; line: string; to: string }

const PLANNED = (kind: string) => !['travel', 'free', 'stay', 'flight', 'note'].includes(kind);

export function readiness(t: Trip, homeCountry?: string): { parts: ReadyPart[]; share: number } {
  const parts: ReadyPart[] = [];
  const bookings = t.bookings || [];
  const flyers = flyersOf(t);
  if (flyers.length) {
    const done = flyers.filter((p) => bookings.some((b) => b.kind === 'flight' && (b.who || []).includes(p.id))).length;
    parts.push({ key: 'flights', label: 'Flights', done, of: flyers.length, to: 'bookings',
      line: done === flyers.length ? 'Everyone has flights' : `${flyers.length - done} still to book` });
  }
  const ranges = stopRanges(t);
  if (ranges.length) {
    const nights = ranges.reduce((n, r) => n + r.nights, 0);
    const covered = ranges.filter((r) => bookings.some((b) => b.kind === 'stay' && (b.to || '').toLowerCase() === r.name.toLowerCase())).reduce((n, r) => n + r.nights, 0);
    const missing = ranges.filter((r) => !bookings.some((b) => b.kind === 'stay' && (b.to || '').toLowerCase() === r.name.toLowerCase())).map((r) => r.name);
    parts.push({ key: 'stays', label: 'Stays', done: covered, of: nights, to: 'bookings',
      line: missing.length ? `No bed yet in ${missing.join(', ')}` : 'A bed every night' });
  }
  const n = daysOf(t) || t.schedule?.days.length || 0;
  if (n) {
    const planned = (t.schedule?.days || []).slice(0, n).filter((d) => d.items.filter((x) => PLANNED(x.kind)).length >= 2).length;
    parts.push({ key: 'days', label: 'Days', done: planned, of: n, to: 'schedule',
      line: planned === n ? 'Every day planned' : `${n - planned} day${n - planned === 1 ? '' : 's'} to fill` });
  }
  const todos = todosOf(t, homeCountry);
  if (todos.length) {
    const done = todos.filter((x) => x.done).length;
    parts.push({ key: 'todo', label: 'To do', done, of: todos.length, to: 'foryou',
      line: done === todos.length ? 'All sorted' : todos.find((x) => !x.done)!.text });
  }
  const share = parts.length ? parts.reduce((s, p) => s + (p.of ? p.done / p.of : 1), 0) / parts.length : 0;
  return { parts, share };
}
