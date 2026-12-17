import { addDays, daysBetween, todayIso, weekday } from './dates';
import type { LiveOption } from './api';
import { LEN, LongWeekend, waysOf, When } from './roamState';

// Flexible dates and group flights, as the first app's Book flights worked them out (dyndates.js), kept apart from the screens so
// they can be tested. Flexible dates: every pair of dates that fits what was asked, a few spread over it checked with live prices
// (a live search costs, so not every pair is). Group flights: each person flies from their own city to the same place, and
// everyone lands within a day of each other; the cheapest is the lowest total, the best trades a little price for landing closer.

export type Pair = { depart: string; ret: string; nights: number };
export const GROUP_WINDOW_HOURS = 24;
const GROUP_HOUR_COST = 12;        // euros one hour of landing apart counts for, when picking the best

/** The window flexible dates look in: the months picked (from tomorrow on), else the next two months */
function windowOf(months?: string[], from = todayIso()): { start: string; end: string } {
  const tomorrow = addDays(from, 1);
  if (!months?.length) return { start: tomorrow, end: addDays(from, 60) };
  const sorted = [...months].sort();
  const first = `${sorted[0]}-01`;
  const [y, m] = sorted[sorted.length - 1].split('-').map(Number);
  const last = addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`, -1);
  return { start: first > tomorrow ? first : tomorrow, end: last };
}

/** Every pair of dates that fits the dates asked for: exact dates are one pair; weekends Friday to Sunday; holidays their long
    weekends; weekday evenings leave Monday to Thursday; any dates leave any day, for the length asked (up to two nights more). */
export function datePairs(w: When, holidays: LongWeekend[] = [], from = todayIso()): Pair[] {
  if (w.kind === 'dates') return [{ depart: w.start, ret: w.end, nights: Math.max(0, daysBetween(w.start, w.end)) }];
  const months = 'months' in w ? w.months : undefined;
  const { start, end } = windowOf(months, from);
  const inWindow = (d: string) => d >= start && d <= end;
  const len = 'len' in w && w.len ? LEN[w.len].nights : 0;
  const out = new Map<string, Pair>();
  const add = (depart: string, nights: number) => { if (inWindow(depart) && nights > 0) out.set(`${depart}|${nights}`, { depart, ret: addDays(depart, nights), nights }); };
  const ways = waysOf(w);
  const span = Math.max(0, daysBetween(start, end));
  if (!ways.length) {
    const n = len || 4;
    for (let i = 0; i <= span; i += 1) for (let k = n; k <= n + 2; k += 1) add(addDays(start, i), k);
  }
  ways.forEach((way) => {
    if (way === 'weekends') {
      if (w.kind === 'weekends' && w.start) { add(w.start, 2); return; }
      for (let i = 0; i <= span; i += 1) { const d = addDays(start, i); if (weekday(d) === 4) add(d, 2); }
    } else if (way === 'holidays') {
      if (w.kind === 'holidays' && w.start && w.end) { add(w.start, Math.max(1, daysBetween(w.start, w.end))); return; }
      holidays.forEach((h) => add(h.start, Math.max(1, daysBetween(h.start, h.end))));
    } else {
      const n = len || 3;
      for (let i = 0; i <= span; i += 1) { const d = addDays(start, i); if (weekday(d) <= 3) add(d, n); }
    }
  });
  return [...out.values()].sort((a, b) => a.depart.localeCompare(b.depart) || a.nights - b.nights);
}

/** `count` pairs spread over the whole list (earliest to latest), leaving out the ones already checked */
export function samplePairs(pairs: Pair[], count: number, checked: Pair[] = []): Pair[] {
  const done = new Set(checked.map((p) => `${p.depart}|${p.ret}`));
  const left = pairs.filter((p) => !done.has(`${p.depart}|${p.ret}`));
  if (left.length <= count) return left;
  const picked: Pair[] = [];
  for (let k = 0; k < count; k += 1) picked.push(left[Math.round((k * (left.length - 1)) / (count - 1 || 1))]);
  return picked.filter((p, i) => picked.indexOf(p) === i);
}

/** Among the pairs checked: the cheapest of all, and the cheapest stay close to the length asked for (up to two nights longer) */
export function pickPairs<T extends { price: number | null; nights: number }>(results: T[], minNights = 1): { cheapest: T | null; best: T | null } {
  const priced = results.filter((r) => r.price !== null);
  if (!priced.length) return { cheapest: null, best: null };
  const lowest = (l: T[]) => l.reduce((a, b) => (b.price! < a.price! ? b : a));
  const cheapest = lowest(priced);
  const near = priced.filter((r) => r.nights <= minNights + 2);
  return { cheapest, best: near.length ? lowest(near) : cheapest };
}

/** When a flight lands, as minutes since 1970 in the destination's clock (all that matters is comparing flights there) */
export function arrivalOf(depart: string, minutes: number) {
  const [y, m, d] = depart.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 60000 + minutes;
}

export type GroupPick = { picks: number[]; total: number; spreadHours: number };
/** lists[i]: the options of person i, each {price, arrival}. The cheapest and the best way for everyone to land within a day. */
export function groupPlan(lists: { price: number; arrival: number }[][], windowHours = GROUP_WINDOW_HOURS): { cheapest: GroupPick | null; best: GroupPick | null } {
  if (!lists.length || lists.some((l) => !l.length)) return { cheapest: null, best: null };
  const combos: GroupPick[] = [];
  lists.forEach((list) => list.forEach((anchor) => {
    const low = anchor.arrival, high = low + windowHours * 60;
    const picks: number[] = [];
    for (const l of lists) {
      let at = -1;
      l.forEach((o, i) => { if (o.arrival >= low && o.arrival <= high && (at === -1 || o.price < l[at].price)) at = i; });
      if (at === -1) return;
      picks.push(at);
    }
    const arrivals = picks.map((i, who) => lists[who][i].arrival);
    combos.push({ picks, total: picks.reduce((s, i, who) => s + lists[who][i].price, 0), spreadHours: (Math.max(...arrivals) - Math.min(...arrivals)) / 60 });
  }));
  if (!combos.length) return { cheapest: null, best: null };
  const cheapest = combos.reduce((a, b) => (b.total < a.total || (b.total === a.total && b.spreadHours < a.spreadHours) ? b : a));
  const cost = (c: GroupPick) => c.total + c.spreadHours * GROUP_HOUR_COST;
  return { cheapest, best: combos.reduce((a, b) => (cost(b) < cost(a) ? b : a)) };
}
export const groupLists = (options: LiveOption[][], depart: string) => options.map((l) => l.map((o) => ({ price: o.price, arrival: arrivalOf(depart, o.arrive) })));
export const apartText = (h: number) => (h < 1 ? 'within an hour' : `${Math.round(h)} h apart`);
