import { useEffect, useState, useSyncExternalStore } from 'react';
import { apiGet } from './api';
import { useAccount } from './account';
import { daysBetween, todayIso } from './dates';
import { dayLabel, dueReminders, remindersOf } from './reminders';
import { todosOf } from './todos';
import { Trip, useTrips } from './trips';
import { guideState, useGuideState } from '../components/Guide';

/* What the bell shows: the tour while it is new, tracked flights that dropped or are worth booking now, trips coming up with
   things left to organise, and what the friends you plan with changed. Each note has a key; the ones opened are kept as seen
   in this browser, and the bell counts the rest. */

export interface Note { key: string; kind: 'good' | 'warn' | 'info' | 'guide'; title: string; text: string; meta: string; to?: string; guide?: boolean; at?: string }
type Watch = { id: number; spec: { destination: string }; summary: string; change_day_eur: number | null; checked_at: string | null; notified_at: string | null;
  now: { total_eur: number } | null; advice: { verdict: string; headline: string; at: string } | null };

const SEEN_KEY = 'detour.v2.notesSeen';
const listeners = new Set<() => void>();
let seen: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') || {}; } catch { return {}; } })();
export function markSeen(keys: string[]) {
  const now = Date.now();
  let changed = false;
  keys.forEach((k) => { if (!seen[k]) { seen = { ...seen, [k]: now }; changed = true; } });
  if (!changed) return;
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* fine */ }
  listeners.forEach((l) => l());
}
export const useSeen = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => seen);

const euros = (n: number) => `€${Math.round(n).toLocaleString('en-GB')}`;
const inDays = (d: number) => (d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);

/** The notes for the trips kept here */
export function tripNotes(trips: Trip[], homeCountry?: string, today = todayIso(), now = new Date()): Note[] {
  const out: Note[] = [];
  trips.filter((t) => !t.deleted).forEach((t) => {
    // Coming up, with things left to organise
    if (t.dates && t.dates.end >= today) {
      const d = daysBetween(today, t.dates.start);
      const left = todosOf(t, homeCountry).filter((x) => !x.done && x.kind !== 'own' && x.kind !== 'visit');
      if (d >= 0 && d <= 45 && left.length) {
        out.push({ key: `soon:${t.id}:${left.map((x) => x.key).join(',')}`, kind: d <= 14 ? 'warn' : 'info', title: `${t.title} is ${inDays(d)}`,
          text: left.length === 1 ? `Still to do: ${left[0].text.toLowerCase()}.` : `${left.length} things still to do: ${left.slice(0, 2).map((x) => x.text.toLowerCase()).join(', ')}…`,
          meta: 'For you', to: `/trip/${t.id}/foryou` });
      }
    }
    // Reminders that are due: check in, pack, book ahead (one note each, until the day they are about)
    dueReminders(remindersOf(t, homeCountry, now), now).filter((r) => r.kind !== 'todo').forEach((r) => {   // left to do: the note above
      out.push({ key: `rem:${r.key}`, kind: r.kind === 'book' || r.kind === 'todo' ? 'warn' : 'info', title: r.kind === 'checkin' || r.kind === 'book' ? r.title : `${dayLabel(r, now)}: ${r.short}`, text: r.text, meta: t.title, to: r.to, at: r.at });
    });
    // What the others changed on a trip planned together (the newest few, not your own)
    const mine = t.shared?.members?.find((m) => m.you)?.name;
    (t.shared?.activity || []).filter((a) => a.who !== mine).slice(0, 3).forEach((a) => {
      out.push({ key: `shared:${t.id}:${a.at}:${a.who}`, kind: 'info', title: `${a.who} ${a.text}`, text: t.title, meta: 'Planned together', to: `/trip/${t.id}`, at: a.at });
    });
  });
  return out;
}

export function watchNotes(watches: Watch[]): Note[] {
  const out: Note[] = [];
  watches.forEach((w) => {
    if (w.advice?.verdict === 'buy') {
      out.push({ key: `buy:${w.id}:${w.notified_at || w.advice.at || ''}`, kind: 'good', title: `Book now: ${w.spec.destination}`, text: w.advice.headline || w.summary, meta: 'Flight tracker', to: '/track' });
    } else if (w.change_day_eur && w.change_day_eur < 0 && w.now) {
      out.push({ key: `drop:${w.id}:${w.checked_at || ''}`, kind: 'good', title: `${w.spec.destination} dropped ${euros(Math.abs(w.change_day_eur))}`,
        text: `${w.summary} is now ${euros(w.now.total_eur)}.`, meta: 'Flight tracker', to: '/track' });
    }
  });
  return out;
}

let watchCache: { at: number; list: Watch[] } | null = null;

/** Every note, newest kinds first: the tour while it is new, flights, trips */
export function useNotes(): Note[] {
  const trips = useTrips();
  const account = useAccount();
  const guide = useGuideState();
  const [watches, setWatches] = useState<Watch[]>(watchCache?.list || []);
  useEffect(() => {
    if (!account.signedIn) { setWatches([]); return; }
    if (watchCache && Date.now() - watchCache.at < 5 * 60000) { setWatches(watchCache.list); return; }
    let live = true;
    apiGet<{ watches: Watch[] }>('watches', undefined, 20000)
      .then((b) => { watchCache = { at: Date.now(), list: b.watches || [] }; if (live) setWatches(watchCache.list); }).catch(() => {});
    return () => { live = false; };
  }, [account.signedIn]);
  const notes: Note[] = [];
  if (guide !== 'seen') notes.push({ key: 'guide', kind: 'guide', title: 'Take the tour', text: 'A minute to see where everything is: your trips, the AI, flights for the group and price tracking.', meta: 'Welcome', guide: true });
  notes.push(...watchNotes(watches), ...tripNotes(trips, account.homeCountry));
  return notes;
}

/** How many notes have not been opened yet */
export function useUnseen(): number {
  const notes = useNotes();
  const s = useSeen();
  return notes.filter((n) => !s[n.key] && !(n.guide && guideState() === 'later')).length;
}
