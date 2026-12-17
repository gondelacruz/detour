import { dateOfDay, sortItems } from './schedule';
import { shortDate } from './dates';
import { flyersOf, Trip } from './trips';

// The trip's to do list: what is left to organise. Most of it Detour sees for itself (no dates yet, no flight booked, a stay to
// book in each place, visas when going abroad, tickets for what needs them, places taken from another itinerary that are not on a
// day yet); the group adds their own. A suggested one is done when Detour sees it done (a flight in Bookings), or when ticked.

export type TodoKind = 'dates' | 'who' | 'flights' | 'stay' | 'visa' | 'tickets' | 'visit' | 'own';
export interface TodoView {
  key: string; kind: TodoKind; text: string; sub?: string; done: boolean;
  /** Done because Detour sees it done: it cannot be unticked here */
  seen?: boolean;
  placeId?: string;
}

const TICKETS = /\b(ticket|tickets|book ahead|booking needed|reserv|in advance|timed entry|sells out)/i;
const NEEDS_TICKETS = new Set(['museum', 'tour', 'show', 'event', 'activity']);

/** homeCountry: the account's (a code like GB, or a name) */
export function todosOf(t: Trip, homeCountry?: string): TodoView[] {
  const state = t.todoState || {};
  const out: TodoView[] = [];
  const add = (v: Omit<TodoView, 'done'> & { done?: boolean }) => {
    if (state[v.key] === 'hidden') return;
    out.push({ ...v, done: !!v.seen || !!v.done || state[v.key] === 'done' });
  };
  const bookings = t.bookings || [];
  const isIdea = !!t.explore && !t.dates;

  if (!t.dates) add({ key: 'dates', kind: 'dates', text: 'Decide when to go', sub: t.dateLimits?.months.length ? `Thinking ${t.dateLimits.months.join(', ')}` : undefined });
  else add({ key: 'dates', kind: 'dates', text: 'Decide when to go', seen: true });
  if (t.peopleUnsure) add({ key: 'who', kind: 'who', text: "Decide who's going" });
  if (t.destination) {
    // Only those who fly in: someone who lives there needs no flights
    const travel = bookings.filter((b) => ['flight', 'train', 'bus', 'boat'].includes(b.kind));
    const flyers = flyersOf(t);
    const booked = (id: string) => travel.some((b) => !(b.who || []).length || (b.who || []).includes(id));
    const names = flyers.map((p) => (p.me ? 'you' : p.name));
    if (flyers.length) {
      add({ key: 'flights', kind: 'flights', text: 'Book flights', seen: flyers.every((p) => booked(p.id)),
        sub: t.people.length > 1 ? (flyers.length === t.people.length ? `For all ${t.people.length} of you` : `For ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}`) : undefined });
    }
    const stops = t.plan?.stops.length ? [...new Set(t.plan.stops.map((s) => s.name))] : [t.destination.name];
    const stays = bookings.filter((b) => b.kind === 'stay');
    stops.forEach((stop) => {
      const booked = stays.some((b) => [b.title, b.to, b.from, b.note].some((x) => x?.toLowerCase().includes(stop.toLowerCase()))) || (stops.length === 1 && stays.length > 0);
      add({ key: `stay:${stop.toLowerCase()}`, kind: 'stay', text: stops.length > 1 ? `Book where to stay in ${stop}` : 'Book where to stay', seen: booked });
    });
    // Home is a country code on the account (GB), or a name; the trip's country has its code when it was picked from a search
    const home = (homeCountry || '').toLowerCase(), code = (t.destination.countryCode || '').toLowerCase();
    const abroad = !!t.destination.country && (!home || (code && home.length === 2 ? code !== home : home !== t.destination.country.toLowerCase()));
    if (abroad) add({ key: 'visa', kind: 'visa', text: 'Check visas and passports', sub: `Everyone's passport for ${t.destination.country}` });
  }
  // Tickets for what needs them, on the days
  (t.schedule?.days || []).forEach((d, i) => {
    sortItems(d.items).forEach((it) => {
      if (!(NEEDS_TICKETS.has(it.kind) || TICKETS.test(it.note || ''))) return;
      const when = dateOfDay(t, i);
      add({ key: `tickets:${it.name.toLowerCase()}`, kind: 'tickets', text: `Book tickets for ${it.name}`, sub: `Day ${i + 1}${when ? ` · ${shortDate(when)}` : ''}${d.stop ? ` · ${d.stop}` : ''}` });
    });
  });
  // Places taken from another itinerary: find them a time
  const onADay = new Set((t.schedule?.days || []).flatMap((d) => d.items.flatMap((it) => [it.placeId, it.name.toLowerCase()])));
  (t.places || []).filter((p) => p.toSchedule && !p.done).forEach((p) => {
    const there = onADay.has(p.id) || onADay.has(p.name.toLowerCase());
    add({ key: `visit:${p.id}`, kind: 'visit', text: `Find a time to visit ${p.name}`, sub: [p.stop || p.area, p.via].filter(Boolean).join(' · ') || undefined, placeId: p.id, seen: there });
  });
  (t.todos || []).forEach((x) => out.push({ key: `own:${x.id}`, kind: 'own', text: x.text, done: !!x.done }));
  // Ideas are still being decided: bookings are for later
  const list = isIdea ? out.filter((x) => !['flights', 'stay', 'tickets'].includes(x.kind)) : out;
  return [...list.filter((x) => !x.done), ...list.filter((x) => x.done)];
}

/** Ticks a to do off, or back on (one Detour sees done stays done) */
export function tickTodo(t: Trip, v: TodoView): Trip {
  if (v.seen) return t;
  if (v.kind === 'own') return { ...t, todos: (t.todos || []).map((x) => (`own:${x.id}` === v.key ? { ...x, done: !x.done } : x)) };
  if (v.kind === 'visit' && v.placeId) return { ...t, places: (t.places || []).map((p) => (p.id === v.placeId ? { ...p, done: !p.done } : p)) };
  const state = { ...(t.todoState || {}) };
  if (state[v.key] === 'done') delete state[v.key]; else state[v.key] = 'done';
  return { ...t, todoState: state };
}

/** Takes a to do away: one of the group's own is deleted, a suggested one is not suggested again */
export function dropTodo(t: Trip, v: TodoView): Trip {
  if (v.kind === 'own') return { ...t, todos: (t.todos || []).filter((x) => `own:${x.id}` !== v.key) };
  if (v.kind === 'visit' && v.placeId) return { ...t, places: (t.places || []).map((p) => (p.id === v.placeId ? { ...p, toSchedule: false } : p)) };
  return { ...t, todoState: { ...(t.todoState || {}), [v.key]: 'hidden' } };
}
