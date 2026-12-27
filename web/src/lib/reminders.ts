import { useEffect, useState } from 'react';
import { useAccount } from './account';
import { putMyData } from './api';
import { addDays, iso, longDate } from './dates';
import { todosOf } from './todos';
import { Booking, Trip, useTrips } from './trips';

/* Reminders: what to do and when, worked out from a trip's bookings, its to do list and the AI's tips. They show on the trip's For
   you tab and in the bell once they are due, and signed in they are kept on the server (the "reminders" item) so that a job can
   email each one once at its time. Times are worked out here, in the person's own time zone, and sent as UTC. */

export type ReminderKind = 'checkin' | 'leave' | 'stay' | 'car' | 'tickets' | 'pack' | 'book' | 'todo';
export interface Reminder {
  key: string; tripId: string; trip: string; kind: ReminderKind;
  /** When it is due (UTC), and the local day it is about, after which it is no use */
  at: string; until: string;
  title: string; text: string; to: string;
  /** For the list on the trip: the day it is about (the flight, the tickets) and a title without "today" or "tomorrow" */
  day: string; short: string;
}

const at = (day: string, time: string) => { const [y, m, d] = day.split('-').map(Number); const [h, mi] = time.split(':').map(Number); return new Date(y, m - 1, d, h || 0, mi || 0); };
const OK_TIME = /^\d{2}:\d{2}$/;

/** The flights of a booking one by one: its legs, or the booking itself and the way back */
function flightsOf(b: Booking): { date?: string; time?: string; no?: string; from?: string; to?: string }[] {
  if (b.legs?.length) {
    // A connection is not a new check-in: only the first leg each way
    const first = (dir: 'out' | 'back') => b.legs!.find((l) => l.dir === dir);
    return [first('out'), first('back')].filter(Boolean).map((l) => ({ date: l!.date, time: l!.dep, no: l!.flightNo, from: l!.fromName || l!.from, to: l!.toName || l!.to }));
  }
  const out = [{ date: b.date, time: b.time, no: b.flightNo, from: b.from, to: b.to }];
  if (b.back?.date) out.push({ date: b.back.date, time: b.back.time, no: b.back.flightNo, from: b.to, to: b.from });
  return out;
}

export function remindersOf(t: Trip, homeCountry?: string, now = new Date()): Reminder[] {
  if (t.deleted || !t.dates) return [];
  const today = iso(now);
  if (t.dates.end < today) return [];
  const out: Reminder[] = [];
  const base = { tripId: t.id, trip: t.title };
  const add = (r: Omit<Reminder, 'tripId' | 'trip' | 'at'> & { when: Date }) => {
    const { when, ...rest } = r;
    if (rest.until < today) return;
    out.push({ ...base, ...rest, key: `${t.id}:${rest.key}`, at: when.toISOString() });
  };
  const page = (tab: string) => `/trip/${t.id}${tab ? `/${tab}` : ''}`;

  (t.bookings || []).forEach((b) => {
    if (b.kind === 'flight') {
      flightsOf(b).forEach((f, i) => {
        if (!f.date) return;
        const dep = f.time && OK_TIME.test(f.time) ? at(f.date, f.time) : null;
        const when = dep ? new Date(dep.getTime() - 24 * 3600000) : at(addDays(f.date, -1), '09:00');
        const name = f.no || b.title;
        const route = f.from && f.to ? `${f.from} to ${f.to}` : f.to ? `to ${f.to}` : '';
        add({ key: `checkin:${b.id}:${i}`, kind: 'checkin', when, until: f.date, to: page('bookings'), day: f.date, short: `Check in for ${name}${f.to ? ` to ${f.to}` : ''}`,
          title: `Check in for ${name}`,
          text: `${route ? `${route}, ` : ''}${longDate(f.date)}${f.time ? ` at ${f.time}` : ''}. Online check-in usually opens 24 hours before.${b.code ? ` Booking ${b.code}.` : ''}` });
      });
    } else if ((b.kind === 'train' || b.kind === 'bus' || b.kind === 'boat') && b.date) {
      const dep = b.time && OK_TIME.test(b.time) ? at(b.date, b.time) : null;
      const when = dep ? new Date(Math.max(dep.getTime() - 3 * 3600000, at(b.date, '07:00').getTime())) : at(b.date, '08:00');
      add({ key: `leave:${b.id}`, kind: 'leave', when, until: b.date, to: page('bookings'), day: b.date,
        short: `${b.kind === 'train' ? 'Train' : b.kind === 'bus' ? 'Bus' : 'Boat'}${b.to ? ` to ${b.to}` : ''}${b.time ? ` at ${b.time}` : ''}`,
        title: `${b.kind === 'train' ? 'Train' : b.kind === 'bus' ? 'Bus' : 'Boat'}${b.to ? ` to ${b.to}` : ''} today${b.time ? ` at ${b.time}` : ''}`,
        text: `${b.title}${b.from ? ` from ${b.from}` : ''}.${b.code ? ` Booking ${b.code}.` : ''}` });
    } else if (b.kind === 'stay' && b.date) {
      add({ key: `stay:${b.id}`, kind: 'stay', when: at(b.date, '09:00'), until: b.date, to: page('bookings'), day: b.date, short: `Check in at ${b.title}`,
        title: `Check in at ${b.title} today`,
        text: `${b.address || b.to || ''}${b.until ? `${b.address || b.to ? ', ' : ''}until ${longDate(b.until)}` : ''}.${b.code ? ` Booking ${b.code}.` : ''}`.replace(/^\./, '').trim() });
    } else if (b.kind === 'car' && b.date) {
      add({ key: `car:${b.id}`, kind: 'car', when: at(b.date, '08:00'), until: b.date, to: page('bookings'), day: b.date, short: `Pick up the car${b.time ? ` at ${b.time}` : ''}`,
        title: `Pick up the car today${b.time ? ` at ${b.time}` : ''}`,
        text: `${b.title}${b.address ? `, ${b.address}` : ''}. Bring your licence and the card you paid with.${b.code ? ` Booking ${b.code}.` : ''}` });
    } else if (b.kind === 'other' && b.date) {
      add({ key: `tickets:${b.id}`, kind: 'tickets', when: at(addDays(b.date, -1), '18:00'), until: b.date, to: page('bookings'), day: b.date, short: `${b.title}${b.time ? ` at ${b.time}` : ''}`,
        title: `Tomorrow: ${b.title}${b.time ? ` at ${b.time}` : ''}`,
        text: `${b.address ? `${b.address}. ` : ''}${b.code ? `Have booking ${b.code} ready.` : 'Have the tickets ready on your phone.'}` });
    }
  });

  const start = t.dates.start;
  const where = t.destination?.name || t.title;
  const packed = (t.packed || []).length;
  add({ key: 'pack', kind: 'pack', when: at(addDays(start, -2), '18:00'), until: start, to: page('board'), day: addDays(start, -2),
    title: `Pack for ${where}`, short: `Pack for ${where}`, text: `The trip starts ${longDate(start)}.${packed ? ` ${packed} things ticked on your packing list.` : ' Your packing list is on the Vision board.'}` });

  // Tips that say to book ahead: a month before, or now if that is past
  (t.ai?.advice?.tips || []).filter((x) => x.kind === 'booking').forEach((x, i) => {
    const day = addDays(start, -30) > today ? addDays(start, -30) : today;
    add({ key: `book:${i}:${x.title.slice(0, 30)}`, kind: 'book', when: at(day, '09:00'), until: start, to: page('foryou'), day,
      title: `Book ahead: ${x.title}`, short: `Book ahead: ${x.title}`, text: x.text });
  });

  // A week before, what is still left to sort
  const left = todosOf(t, homeCountry).filter((x) => !x.done && x.kind !== 'own' && x.kind !== 'visit');
  if (left.length) {
    const title = `${left.length} thing${left.length === 1 ? '' : 's'} left before ${where}`;
    add({ key: 'todo', kind: 'todo', when: at(addDays(start, -7), '09:00'), until: start, to: page('foryou'), day: addDays(start, -7) > today ? addDays(start, -7) : today,
      title, short: title,
      text: left.slice(0, 3).map((x) => x.text).join(', ') + (left.length > 3 ? '…' : '.') });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** Every trip's reminders that are still to come or of use today */
export function allReminders(trips: Trip[], homeCountry?: string, now = new Date()): Reminder[] {
  return trips.flatMap((t) => remindersOf(t, homeCountry, now)).sort((a, b) => a.at.localeCompare(b.at));
}

/** Due now and still of use: what the bell shows */
export const dueReminders = (list: Reminder[], now = new Date()) => list.filter((r) => r.at <= now.toISOString() && r.until >= iso(now));

/** "Today", "Tomorrow", "Sat 16 Jan": the day a reminder is about */
export function dayLabel(r: Reminder, now = new Date()): string {
  const today = iso(now);
  if (r.day <= today) return 'Today';
  if (r.day === addDays(today, 1)) return 'Tomorrow';
  return longDate(r.day);
}

// ---- Email: a choice kept in this browser and sent with the list ----

const PREF_KEY = 'detour.v2.reminderMail';
export const mailOn = () => { try { return localStorage.getItem(PREF_KEY) !== 'off'; } catch { return true; } };
export function setMailOn(on: boolean) { try { localStorage.setItem(PREF_KEY, on ? 'on' : 'off'); } catch { /* fine */ } }

/** What is kept on the server: the next two months of reminders, at most 150 */
export function reminderStore(list: Reminder[], email: boolean, now = new Date()) {
  const cutoff = new Date(now.getTime() + 62 * 86400000).toISOString();
  return { email, list: list.filter((r) => r.at <= cutoff).slice(0, 150).map(({ key, at, until, title, text, to, trip }) => ({ key, at, until, title, text, to, trip })) };
}

// ---- Kept on the server while signed in ----

let lastSent = '';
const mailListeners = new Set<() => void>();
export function subscribeMail(l: () => void) { mailListeners.add(l); return () => { mailListeners.delete(l); }; }
export function changeMail(on: boolean) { setMailOn(on); lastSent = ''; mailListeners.forEach((l) => l()); }

/** Sends the reminders to the server when they changed (signed in only); the job there emails each once */
export function useReminderSync() {
  const trips = useTrips();
  const account = useAccount();
  const [, bump] = useState(0);
  useEffect(() => subscribeMail(() => bump((n) => n + 1)), []);
  const email = mailOn();
  useEffect(() => {
    if (!account.signedIn || !account.ready) return;
    const store = reminderStore(allReminders(trips, account.homeCountry), email);
    const text = JSON.stringify(store);
    if (text === lastSent) return;
    const timer = setTimeout(() => { putMyData('reminders', store).then(() => { lastSent = text; }).catch(() => { /* again on the next change */ }); }, 2500);
    return () => clearTimeout(timer);
  }, [trips, account.signedIn, account.ready, account.homeCountry, email]);
}
