import { ReadBooking } from './api';
import { Booking, BookingKind, Person, Trip, uid } from './trips';
import { stopRanges } from './schedule';

// Bookings read from a confirmation (lib/api readBookings), made into the trip's own: the names on the ticket matched to the
// people going, a hotel's city matched to the trip's stop, prices kept in euros (another currency goes in the note).

const KINDS: BookingKind[] = ['flight', 'train', 'bus', 'boat', 'car', 'stay', 'other'];
const first = (s: string) => s.trim().split(/\s+/)[0].toLowerCase();

/** The people a ticket names, by first name (or the whole name); none matched: you for a flight, everyone for the rest. */
export function whoOf(names: string[] | undefined, people: Person[], kind: BookingKind): string[] {
  const hits = new Set<string>();
  let strangers = 0;
  for (const n of names || []) {
    const low = n.toLowerCase();
    const p = people.find((x) => x.name !== 'You' && (x.name.toLowerCase() === low || first(x.name) === first(n) || low.includes(x.name.toLowerCase())));
    if (p) hits.add(p.id); else strangers += 1;
  }
  const me = people.find((p) => p.me);
  // A name that is nobody else going is most likely the one importing it
  if (me && strangers && !hits.has(me.id)) hits.add(me.id);
  if (hits.size) return [...hits];
  return kind === 'flight' && me ? [me.id] : people.map((p) => p.id);
}

/** The trip's stop a place is in, written as the trip writes it ("Bangkok" for "Bangkok, Thailand"), else as read. */
export function stopOf(t: Trip, place?: string): string | undefined {
  if (!place) return undefined;
  const low = place.toLowerCase();
  const stop = stopRanges(t).find((r) => low.includes(r.name.toLowerCase()) || r.name.toLowerCase().includes(low));
  return stop?.name || place;
}

export function toBooking(r: ReadBooking, t: Trip): Booking {
  const kind = (KINDS.includes(r.kind as BookingKind) ? r.kind : 'other') as BookingKind;
  const euros = r.price != null && (!r.currency || r.currency === 'EUR');
  const paid = r.price != null && !euros ? `Paid ${r.price.toLocaleString('en-GB')} ${r.currency}` : '';
  const legs = (r.legs || []).map((l) => ({ dir: l.dir, date: l.date, flightNo: l.flightNo, from: l.from, to: l.to, dep: l.dep, arr: l.arr }));
  const out = legs.filter((l) => l.dir === 'out'), back = legs.filter((l) => l.dir === 'back');
  const b: Booking = {
    id: uid(), kind, title: r.title, code: r.code, note: [r.note, paid].filter(Boolean).join(' · ') || undefined,
    price: euros ? r.price : undefined, who: whoOf(r.who, t.people, kind), address: r.address,
    date: r.date || out[0]?.date || legs[0]?.date, time: r.time || out[0]?.dep, until: r.until || (kind === 'flight' ? back[0]?.date : undefined),
    from: kind === 'stay' ? undefined : r.from, to: kind === 'stay' || kind === 'car' ? stopOf(t, r.to) : r.to,
  };
  if (kind === 'flight' && legs.length) {
    b.legs = legs;
    b.flightNo = out[0]?.flightNo;
    if (back.length) b.back = { date: back[0].date, time: back[0].dep, flightNo: back[0].flightNo };
  }
  (Object.keys(b) as (keyof Booking)[]).forEach((k) => b[k] === undefined && delete b[k]);
  return b;
}

/** A booking the trip already holds: the same code, or the same kind, name and date */
export const alreadyIn = (t: Trip, b: Booking) => (t.bookings || []).some((x) => (b.code && x.code && x.code.toUpperCase() === b.code.toUpperCase())
  || (x.kind === b.kind && x.title.toLowerCase() === b.title.toLowerCase() && x.date === b.date));
