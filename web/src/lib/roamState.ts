import { useEffect, useState, useSyncExternalStore } from 'react';
import { CountryInfo, countryInfo, holidaysFor, searchPlaces } from './api';
import { useAccount } from './account';
import { addDays, daysBetween, MONTHS, MONTHS_SHORT, pad, rangeText, shortDate, todayIso, weekday } from './dates';
import { Person } from './trips';

// What Roam's search holds, shared by the map and a city's own page: who is going (you from your city with your passports, and
// anyone added), where (anywhere, a country or a city, or a few words for the AI) and when. When is exact dates, or flexible:
// any dates, weekends only, public holidays with the weekend they touch, or leaving on a weekday evening, in any of a few months
// and for a length of stay. Kept on this device.

export type Place = { name: string; kind: 'city' | 'country'; country?: string };
export type Where = (Place & { lat: number; lon: number }) | null;
export type Len = 'any' | 'short' | 'week' | 'two';
export type When =
  | { kind: 'dates'; start: string; end: string }
  | { kind: 'any'; len?: Len; months?: string[] }
  | { kind: 'weekends'; start?: string; months?: string[]; len?: Len; also?: Way[] }
  | { kind: 'holidays'; start?: string; end?: string; name?: string; months?: string[]; len?: Len; also?: Way[] }
  | { kind: 'nights'; len?: Len; months?: string[]; also?: Way[] };
/** Flexible ways to go, as many as you like: the first one is what prices are looked up for */
export type Way = 'weekends' | 'holidays' | 'nights';
export const WAY_TEXT: Record<Way, string> = { weekends: 'Weekends', holidays: 'Holidays and long weekends', nights: 'Leave on a weekday evening' };
export const waysOf = (w: When): Way[] => (w.kind === 'weekends' || w.kind === 'holidays' || w.kind === 'nights' ? [w.kind, ...(w.also || []).filter((x) => x !== w.kind)] : []);
/** The same months and length, with these ways to go (none: any dates) */
export function withWays(w: When, ways: Way[]): When {
  const months = 'months' in w ? w.months : undefined;
  const len = 'len' in w ? w.len : undefined;
  if (!ways.length) return { kind: 'any', months, len };
  return { kind: ways[0], months, len, also: ways.slice(1) } as When;
}
export type Layer = 'none' | 'visa' | 'price';
export type Ask = { text: string; countries: string[]; say: string };
export type Mix = { kind: 'layover' | 'pair' | 'meet'; target: string; country?: string };
export type Saved = { people: Person[]; me?: Pick<Person, 'from' | 'passports'>; meOff?: boolean; where: Where; anywhere?: boolean; when: When; layer: Layer; ask?: Ask | null; view?: 'map' | 'list'; mix?: Mix | null };
export type LongWeekend = { start: string; end: string; name: string };
export type Timing = { depart?: string; nights?: number };

export const VISA_COLOURS = { free: '#1f9e83', electronic: '#8cc98a', visa: '#c62839', banned: '#6d6c66' } as const;
export const VISA_TEXT = { free: 'Visa free', electronic: 'e-Visa or ETA', visa: 'Visa needed', banned: 'Not allowed' } as const;
export const LEN: Record<Len, { text: string; nights: number }> = { any: { text: 'Any length', nights: 0 }, short: { text: 'A few days', nights: 3 }, week: { text: 'A week', nights: 7 }, two: { text: 'Two weeks', nights: 14 } };
export const euros = (n: number) => `€${Math.round(n).toLocaleString('en-GB')}`;
const DAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ---- Kept on this device, the same for every screen that shows it ----
const KEY = 'detour.v2.roam';
const empty: Saved = { people: [], where: null, when: { kind: 'any' }, layer: 'none', ask: null, view: 'map' };
function migrate(w: unknown): When {
  const v = w as { kind?: string; month?: number; year?: number; len?: Len } | null;
  if (!v || typeof v !== 'object') return { kind: 'any' };
  // Before months could be several: one month
  if (v.kind === 'month' && v.month && v.year) return { kind: 'any', len: v.len, months: [`${v.year}-${pad(v.month)}`] };
  return ['dates', 'any', 'weekends', 'holidays', 'nights'].includes(v.kind || '') ? (v as When) : { kind: 'any' };
}
// The search itself (where, when, who else) lasts for the visit: Roam opens empty, with only you. What you set about yourself (where
// you fly from, your passports) and how the map looks are kept on the device.
const KEEP = ['me', 'layer', 'view'] as const;
const pick = (v: Record<string, unknown> | null, keys: readonly string[], keep: boolean) =>
  Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([k]) => keys.includes(k) === keep));
function read(store: () => Storage): Record<string, unknown> | null {
  try { return JSON.parse(store().getItem(KEY) || 'null'); } catch { return null; }
}
function load(): Saved {
  const kept = pick(read(() => localStorage), KEEP, true), visit = pick(read(() => sessionStorage), KEEP, false);
  const v = { ...empty, ...kept, ...visit } as Saved;
  return { ...v, when: migrate(v.when) };
}
let saved = load();
const listeners = new Set<() => void>();
export function setRoam(patch: Partial<Saved>) {
  saved = { ...saved, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(pick(saved as unknown as Record<string, unknown>, KEEP, true)));
    sessionStorage.setItem(KEY, JSON.stringify(pick(saved as unknown as Record<string, unknown>, KEEP, false)));
  } catch { /* full: kept for this visit */ }
  listeners.forEach((l) => l());
}
export function useRoam(): [Saved, (patch: Partial<Saved>) => void] {
  const v = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => saved);
  return [v, setRoam];
}

// ---- Dates ----
/** The Friday of the next weekend (today when it is Friday) */
export function nextFriday(from = todayIso()) {
  let d = from;
  while (weekday(d) !== 4) d = addDays(d, 1);
  return d;
}
/** The next day that is one of `days` (0 Monday … 6 Sunday), from a date on */
function nextOf(from: string, days: number[]) {
  let d = from;
  while (!days.includes(weekday(d))) d = addDays(d, 1);
  return d;
}

/** A public holiday stretched to the weekend it touches: a Monday or Tuesday holiday starts on the Saturday before, a Thursday or
    Friday one ends on the Sunday after. */
export function longWeekend(start: string, end: string): { start: string; end: string } {
  let s = start, e = end;
  const ws = weekday(s);
  if (ws === 0) s = addDays(s, -2); else if (ws === 1) s = addDays(s, -3); else if (ws === 6) s = addDays(s, -1);
  const we = weekday(e);
  if (we === 3) e = addDays(e, 3); else if (we === 4) e = addDays(e, 2); else if (we === 5) e = addDays(e, 1);
  return { start: s, end: e };
}

export function useLongWeekends(country: string | undefined): LongWeekend[] {
  const [list, setList] = useState<LongWeekend[]>([]);
  useEffect(() => {
    if (!country) return;
    let live = true;
    holidaysFor(country).then((d) => {
      if (!live) return;
      const today = todayIso();
      const out: LongWeekend[] = [];
      d.holidays.forEach((h) => {
        const w = longWeekend(h.start, h.end);
        if (w.end < today) return;
        const last = out[out.length - 1];
        if (last && w.start <= addDays(last.end, 1)) { last.end = w.end > last.end ? w.end : last.end; last.name = `${last.name}, ${h.name}`; }
        else out.push({ ...w, name: h.name });
      });
      setList(out.slice(0, 12));
    }).catch(() => live && setList([]));
    return () => { live = false; };
  }, [country]);
  return list;
}

export const monthKey = (year: number, month: number) => `${year}-${pad(month)}`;
const monthName = (k: string, short = true) => {
  const [y, m] = k.split('-').map(Number);
  return `${(short ? MONTHS_SHORT : MONTHS)[m - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ''}`;
};
const monthsText = (l?: string[]) => (l && l.length ? [...l].sort().map((k) => monthName(k, l.length === 1)).join(', ') : '');
const lenText = (l?: Len) => (l && l !== 'any' ? ` · ${LEN[l].text.toLowerCase()}` : '');
/** The first day to price from: in the first month picked (or from tomorrow) */
const firstDay = (months?: string[]) => {
  const tomorrow = addDays(todayIso(), 1);
  const m = months && months.length ? `${[...months].sort()[0]}-01` : tomorrow;
  return m > tomorrow ? m : tomorrow;
};

const WAY_SHORT: Record<Way, string> = { weekends: 'weekends', holidays: 'holidays', nights: 'weekday evenings' };
export function whenText(w: When) {
  if (w.kind === 'dates') return rangeText(w.start, w.end);
  const ways = waysOf(w);
  if (ways.length > 1) {
    const t = ways.map((x) => WAY_SHORT[x]);
    const line = `${t.slice(0, -1).join(', ')} or ${t[t.length - 1]}`;
    return `${line[0].toUpperCase()}${line.slice(1)}${'months' in w && w.months?.length ? ` in ${monthsText(w.months)}` : ''}${lenText('len' in w ? w.len : undefined)}`;
  }
  if (w.kind === 'weekends') return w.start ? `Weekend of ${shortDate(w.start)}` : `Weekends${w.months?.length ? ` in ${monthsText(w.months)}` : ' only'}`;
  if (w.kind === 'holidays') return w.start && w.end ? `${w.name ? `${w.name.split(',')[0]} · ` : ''}${rangeText(w.start, w.end)}` : 'Holidays and long weekends';
  if (w.kind === 'nights') return `Weekday evenings${w.months?.length ? ` in ${monthsText(w.months)}` : ''}${lenText(w.len)}`;
  return w.months?.length ? `${monthsText(w.months)}${lenText(w.len)}` : `Any dates${lenText(w.len)}`;
}
export const isFlexible = (w: When) => w.kind !== 'dates';

/** What the server prices with: the first month picked (from its middle); weekends Friday to Sunday; a holiday its long weekend;
    a weekday evening the next Thursday. */
export function departOf(w: When, holidays: LongWeekend[]): Timing {
  if (w.kind === 'dates') return { depart: w.start, nights: Math.max(0, daysBetween(w.start, w.end)) };
  if (w.kind === 'weekends') return { depart: w.start || nextFriday(firstDay(w.months)), nights: 2 };
  if (w.kind === 'holidays') {
    const h = w.start && w.end ? { start: w.start, end: w.end } : holidays[0];
    return h ? { depart: h.start, nights: Math.max(1, daysBetween(h.start, h.end)) } : { nights: 3 };
  }
  if (w.kind === 'nights') return { depart: nextOf(firstDay(w.months), [3]), nights: LEN[w.len || 'any'].nights || 3 };
  const nights = LEN[w.len || 'any'].nights;
  if (w.months?.length) {
    const mid = `${[...w.months].sort()[0]}-15`;
    return { depart: mid > todayIso() ? mid : addDays(todayIso(), 3), nights: nights || 7 };
  }
  return nights ? { nights } : {};
}
export const monthOf = (w: When, holidays: LongWeekend[]) => {
  const d = departOf(w, holidays).depart;
  return d ? Number(d.slice(5, 7)) : undefined;
};
/** How Explore is asked for trips that fit these dates */
export const tripsPrefix = (w: When) => (waysOf(w).length > 1 ? 'Short trips' : w.kind === 'weekends' ? 'Weekend trips' : w.kind === 'holidays' ? 'Long weekend trips'
  : w.kind === 'nights' ? 'Trips leaving on a weekday evening' : 'Trips');
export const dayName = (d: string) => DAY[weekday(d)];

// ---- The group ----
/** You (from your account, or what you set in Roam) and the people added; who of them flies from somewhere; your holidays */
export function useRoamGroup() {
  const account = useAccount();
  const [s] = useRoam();
  const me: Person = { id: 'me', me: true, name: account.name && account.name !== 'You' ? account.name : 'You',
    from: s.me?.from ?? account.homeCity, passports: s.me?.passports ?? account.passports, visas: account.visas };
  // You can take yourself off the search (booking for someone else) as long as someone else is on it
  const everyone = [me, ...s.people];
  const meOff = !!s.meOff && s.people.length > 0;
  const people = meOff ? s.people : everyone;
  const flying = people.filter((p) => p.from);
  const origins = new Set(flying.map((p) => (p.from || '').toLowerCase()));
  // Public holidays of the country you fly from (else your account's)
  const [homeCode, setHomeCode] = useState<string | undefined>();
  useEffect(() => {
    let live = true;
    setHomeCode(undefined);
    if (me.from) searchPlaces(me.from).then((r) => live && setHomeCode(r[0]?.country_code || undefined)).catch(() => {});
    return () => { live = false; };
  }, [me.from]);
  const holidays = useLongWeekends(me.from ? homeCode : account.homeCountry);
  const timing = departOf(s.when, holidays);
  const group = people.map((p) => ({ from: p.from, passports: p.passports, visas: p.visas?.length ? p.visas : undefined, name: p.me ? 'You' : p.name }));
  return { me, people, everyone, meOff, flying, apart: origins.size >= 2, holidays, timing, month: monthOf(s.when, holidays), group };
}

// What the map knows about a country, kept for the visit
const countryCache = new Map<string, Promise<CountryInfo>>();
export const getCountry = (name: string, month?: number) => {
  const k = `${name}|${month || ''}`;
  if (!countryCache.has(k)) countryCache.set(k, countryInfo(name, month).catch((e) => { countryCache.delete(k); throw e; }));
  return countryCache.get(k)!;
};
