import { useEffect, useState } from 'react';
import { useAccount } from './account';
import { cityInfo, countryInfo, Fare, faresFrom, flyInto, FlyInto, visaFor, VisaCheck } from './api';
import { HeldVisa, visaFor as heldVisaFor, visaName } from './visas';
import { countries } from './countries';
import { daysBetween, MONTHS, MONTHS_SHORT } from './dates';
import { Idea, Person, sameCity, Trip } from './trips';

// What the group weighs a place in the running by: flights from each home, the weather in their month, roughly what it costs each,
// and whether anyone needs a visa. Every answer is kept for the session, so moving between the tabs asks the server once.

export interface PersonFare { person: Person; origin: string; fare?: Fare }
export interface Facts {
  loading: boolean;
  country: string; code?: string;
  /** The city flights and weather are for: the place itself, or for a country the airport to fly into */
  city?: string;
  /** A country: why that airport, and the others to switch to (the group's own choice wins over the pick) */
  flyInto?: FlyInto & { chosen: boolean };
  month?: string; high?: number; weather?: string;
  costs?: { stay: number; food: number; transport: number };
  fares: PersonFare[];
  /** The cheapest flight among the group, and the dearest (the one budgets are tested against) */
  flightFrom?: number; flightMax?: number;
  /** Flights, stay, food and getting around, for one person, from the dearest home */
  each?: number; nightEach?: number;
  visa?: { label: string; group: VisaCheck['group']; who: string };
}

/** The month the trip is in, 1 to 12: its dates, or the first month it could be. */
export function tripMonth(t: Trip): number | undefined {
  if (t.dates) return Number(t.dates.start.slice(5, 7));
  const m = t.dateLimits?.months?.[0];
  const i = m ? MONTHS_SHORT.indexOf(m.slice(0, 3)) : -1;
  return i >= 0 ? i + 1 : undefined;
}
export const tripNights = (t: Trip) => (t.dates ? Math.max(1, daysBetween(t.dates.start, t.dates.end)) : 4);
export const monthName = (t: Trip) => { const m = tripMonth(t); return m ? MONTHS[m - 1] : undefined; };

const cache = new Map<string, Promise<unknown>>();
function once<T>(key: string, get: () => Promise<T>): Promise<T> {
  if (!cache.has(key)) cache.set(key, get().catch((err) => { cache.delete(key); throw err; }));
  return cache.get(key) as Promise<T>;
}
const codeOf = (country: string) => countries().find((c) => c.name.toLowerCase() === country.toLowerCase())?.code;
const weatherWord = (high: number, rain: number) => `${high >= 26 ? 'hot' : high >= 19 ? 'warm' : high >= 12 ? 'mild' : 'cold'}${rain > 110 ? ', rainy' : rain < 30 ? ', dry' : ''}`;

/** Where each person flies from: their home city, or for you, the one on your account. Someone marked as living there is left out. */
export function originsOf(t: Trip, homeCity?: string): { person: Person; origin: string }[] {
  return t.people.filter((p) => !p.local).map((p) => ({ person: p, origin: p.from || (p.me ? homeCity || '' : '') })).filter((x) => x.origin);
}

async function load(t: Trip, idea: Idea, homeCity?: string): Promise<Facts> {
  const month = tripMonth(t);
  const nights = tripNights(t);
  let pick: FlyInto | undefined;
  let city: string | undefined, country = idea.country, costs: Facts['costs'], high: number | undefined, rain = 60, cities: string[] = [];
  if (idea.kind === 'city') {
    const info = await once(`city:${idea.place}:${month}`, () => cityInfo(idea.place, month)).catch(() => null);
    city = info?.name || idea.place; country = info?.country || country; costs = info?.costs;
    high = info?.climate?.month?.high; rain = info?.climate?.month?.rain_mm ?? rain;
    cities = [city];
  } else {
    const info = await once(`country:${idea.place}`, () => countryInfo(idea.place)).catch(() => null);
    costs = info?.costs; cities = info?.cities.slice(0, 4) || []; city = cities[0]; country = info?.country || idea.place;
    // The airport to fly into: the group's own choice, else the pick for this trip (who flies from where, when, what it is about)
    const ym = t.dates?.start.slice(0, 7) || (month ? `${month >= new Date().getMonth() + 1 ? new Date().getFullYear() : new Date().getFullYear() + 1}-${String(month).padStart(2, '0')}` : undefined);
    const about = [t.title, t.plan?.stops.map((s) => s.name).join(', '), (t.highlights || []).join(', '), t.dateLimits?.note].filter(Boolean).join('. ');
    pick = await flyInto(country, originsOf(t, homeCity).map((o) => o.origin), ym, about).catch(() => undefined);
    const own = t.flyInto?.[idea.place];
    const fly = own || pick?.city;
    if (fly) { city = fly; cities = [fly, ...cities.filter((c) => c !== fly)]; }
    if (city) {
      const c = await once(`city:${city}:${month}`, () => cityInfo(city!, month)).catch(() => null);
      high = c?.climate?.month?.high; rain = c?.climate?.month?.rain_mm ?? rain;
    }
  }
  const depart = t.dates?.start;
  // Someone who lives in the city flown into has no flight to pay for
  const flyers = originsOf(t, homeCity).filter((o) => !sameCity(o.origin, city) && !(idea.kind === 'city' && sameCity(o.origin, idea.place)));
  const fares: PersonFare[] = await Promise.all(flyers.map(async ({ person, origin }) => {
    const all = await once(`fares:${origin}:${nights}:${depart || ''}`, () => faresFrom(origin, nights, depart)).catch(() => null);
    const options = cities.map((c) => all?.fares[c]).filter(Boolean) as Fare[];
    // To the airport flown into when there is a fare for it; else the cheapest of the country's cities
    return { person, origin, fare: (city && all?.fares[city]) || options.sort((a, b) => a.flight - b.flight)[0] };
  }));
  const prices = fares.map((f) => f.fare?.flight).filter((n): n is number => n != null);
  const flightMax = prices.length ? Math.max(...prices) : undefined;
  const stay = fares.find((f) => f.fare)?.fare?.stay ?? costs?.stay;
  const each = costs || stay != null ? Math.round((flightMax || 0) + (stay ?? 0) * nights + ((costs?.food || 0) + (costs?.transport || 0)) * (nights + 1)) : undefined;
  // Visas: every passport anyone holds, against the country; the hardest one is what the group needs
  const code = codeOf(country);
  let visa: Facts['visa'];
  // Someone holding a valid visa for the country (a Schengen visa, for Spain) needs nothing more, whatever their passport
  const onDay = t.dates?.end || t.dates?.start;
  const held = code ? t.people.map((p) => ({ p, v: heldVisaFor(p.visas, code, onDay) })).filter((x): x is { p: Person; v: HeldVisa } => !!x.v) : [];
  const passports = t.people.filter((p) => !held.some((h) => h.p.id === p.id))
    .flatMap((p) => (p.passports || []).map((name) => ({ p, code: codeOf(name) }))).filter((x) => x.code);
  if (code && (passports.length || held.length)) {
    const checks = await Promise.all(passports.map((x) => once(`visa:${x.code}:${code}`, () => visaFor(x.code!, code)).then((v) => ({ ...x, v })).catch(() => null)));
    const got = checks.filter(Boolean) as { p: Person; v: VisaCheck }[];
    const rank = { free: 0, electronic: 1, visa: 2, banned: 3 };
    // One person's several passports: their easiest one counts
    const best = new Map<string, { p: Person; v: VisaCheck }>();
    for (const g of got) { const now = best.get(g.p.id); if (!now || rank[g.v.group] < rank[now.v.group]) best.set(g.p.id, g); }
    const each = [...best.values()];
    const holder = (h: { p: Person; v: HeldVisa }) => `${h.p.me ? 'your' : `${h.p.name}'s`} ${visaName(h.v)}`;
    if (each.length || held.length) {
      const worst = each.length ? each.reduce((a, b) => (rank[b.v.group] > rank[a.v.group] ? b : a)) : null;
      visa = !worst || worst.v.group === 'free'
        ? { label: 'None', group: 'free', who: held.length ? `with ${held.map(holder).join(' and ')}` : each.length > 1 ? `for all ${each.length} passports` : 'for your passport' }
        : { label: worst.v.label, group: worst.v.group, who: `for ${worst.p.me ? 'your' : `${worst.p.name}'s`} passport` };
    }
  }
  return {
    flyInto: pick ? { ...pick, city: city || pick.city, chosen: !!t.flyInto?.[idea.place] } : undefined,
    loading: false, country, code, city, month: month ? MONTHS[month - 1] : undefined, high: high != null ? Math.round(high) : undefined,
    weather: high != null ? weatherWord(high, rain) : undefined, costs, fares,
    flightFrom: prices.length ? Math.min(...prices) : undefined, flightMax, each, nightEach: stay != null ? Math.round(stay) : undefined, visa,
  };
}

/** The facts for every place in the running, filled in as they come. */
export function useFacts(trip: Trip, ideas: Idea[]): Record<string, Facts> {
  const account = useAccount();
  const [facts, setFacts] = useState<Record<string, Facts>>({});
  const key = JSON.stringify([ideas.map((i) => i.place), trip.people.map((p) => [p.from, p.passports, p.visas]), trip.dates, trip.dateLimits?.months, account.homeCity, trip.flyInto]);
  useEffect(() => {
    let live = true;
    ideas.forEach((idea) => {
      load(trip, idea, account.homeCity).then((f) => { if (live) setFacts((now) => ({ ...now, [idea.place]: f })); })
        .catch(() => { if (live) setFacts((now) => ({ ...now, [idea.place]: { loading: false, country: idea.country, fares: [] } })); });
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return facts;
}
