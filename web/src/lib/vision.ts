import { AdviceRequest } from './api';
import { daysOfTrip } from './applyPlan';
import { sortItems } from './schedule';
import { categoryOf, Category } from './placeKinds';
import { AiPick, Day, DayItem, Schedule, SavedPlace, Trip, uid } from './trips';

// The trip page's Vision board and For you tabs: what was liked on Explore that fits this trip, the AI's picks from it, and
// putting any of them on a day or in the trip's places.

const low = (s?: string) => (s || '').toLowerCase().trim();
const namesOf = (t: Trip) => [t.destination?.name, t.destination?.country, ...(t.plan?.stops || []).map((s) => s.name)].map(low).filter(Boolean);
const near = (a: string, b: string) => a === b || (a.length > 3 && b.length > 3 && (a.includes(b) || b.includes(a)));

/** Trips liked on Explore (ideas) that go where this trip goes: the same country, or one of its stops */
export function likedFor(all: Trip[], t: Trip): Trip[] {
  const mine = namesOf(t);
  if (!mine.length) return [];
  return all.filter((x) => x.id !== t.id && x.explore && namesOf(x).some((n) => mine.some((m) => near(n, m))))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The trip's places that came from Explore (a day or a trip held down and added to this trip) */
export const fromExplore = (t: Trip): SavedPlace[] => (t.places || []).filter((p) => /on Explore/.test(p.via || ''));

/** The days of a liked trip that hold something to do */
export const daysWithThings = (x: Trip): Day[] => (x.schedule?.days || []).filter((d) => d.items.some((i) => !['travel', 'free', 'stay', 'flight'].includes(i.kind)));

/** What the picks were written from: when it changes (something new liked), the picks can be written again */
export const basisOf = (liked: Trip[], t: Trip) => [...liked.map((x) => x.id), ...fromExplore(t).map((p) => p.id)].sort().join(',');

const emptySchedule = (): Schedule => ({ days: [], pool: {}, stay: [], tips: [], ai: [], made: new Date().toISOString() });
const withDays = (t: Trip, days: Day[]): Trip => ({ ...t, schedule: { ...(t.schedule || emptySchedule()), days } });

const WHEN: Record<string, DayItem['when']> = { Morning: 'Morning', Afternoon: 'Afternoon', Night: 'Night' };

/** A pick on day `index` of the trip (a meal at its mealtime) */
export function pickToDay(t: Trip, p: AiPick, index: number): Trip {
  const days = daysOfTrip(t).map((d, i) => {
    if (i !== index || d.items.some((x) => low(x.name) === low(p.name))) return d;
    const part = p.part || (p.kind === 'night' ? 'Night' : 'Afternoon');
    const when: DayItem['when'] = p.kind === 'food' ? (part === 'Morning' ? 'Breakfast' : part === 'Night' ? 'Dinner' : 'Lunch') : WHEN[part];
    return { ...d, items: [...d.items, { id: uid(), when, kind: p.kind === 'night' ? 'sight' : p.kind, name: p.name, area: p.place, note: p.why || undefined }] };
  });
  return withDays(t, days);
}

/** A pick kept in the trip's places, to fit into a day later */
export function pickToPlaces(t: Trip, p: AiPick, via = 'Picked by the AI'): Trip {
  if ((t.places || []).some((x) => low(x.name) === low(p.name))) return t;
  const stop = t.plan?.stops.find((s) => low(s.name) === low(p.place))?.name;
  const place: SavedPlace = { id: uid(), name: p.name, stop, area: p.place, kind: p.kind === 'night' ? 'sight' : p.kind, note: p.why || undefined, source: 'typed', via, toSchedule: true, addedAt: new Date().toISOString() };
  return { ...t, places: [...(t.places || []), place] };
}

/** A whole day of a liked trip added to day `index` of this one */
export function dayToDay(t: Trip, from: Day, index: number): Trip {
  const days = daysOfTrip(t).map((d, i) => {
    if (i !== index) return d;
    const have = new Set(d.items.map((x) => low(x.name)));
    const add = from.items.filter((x) => !have.has(low(x.name)) && !['travel', 'flight', 'stay'].includes(x.kind)).map((x) => ({ ...x, id: uid() }));
    return { ...d, items: [...d.items, ...add] };
  });
  return withDays(t, days);
}

/** Everything a liked day does, kept in the trip's places */
export function dayToPlaces(t: Trip, from: Day, title: string): Trip {
  return from.items.filter((x) => !['travel', 'free', 'flight', 'stay'].includes(x.kind))
    .reduce((acc, x) => pickToPlaces(acc, { name: x.name, place: from.stop, kind: x.kind, why: x.note || '' }, `From “${title}” on Explore`), t);
}

/** Whether a pick is already on a day or in the places */
export function hasPick(t: Trip, p: AiPick): 'day' | 'places' | null {
  if ((t.schedule?.days || []).some((d) => d.items.some((x) => low(x.name) === low(p.name)))) return 'day';
  return (t.places || []).some((x) => low(x.name) === low(p.name)) ? 'places' : null;
}

/** The trip as the AI reads it (server/tripadvice.py) */
export function adviceRequest(t: Trip, liked: Trip[], home?: string): AdviceRequest {
  return {
    title: t.title, destination: t.destination?.name || t.title, country: t.destination?.country || '',
    start: t.dates?.start || '', end: t.dates?.end || '', people: Math.max(1, t.people.length), home: home || '',
    stops: (t.plan?.stops || []).map((s) => ({ name: s.name, nights: s.nights })),
    days: daysOfTrip(t).slice(0, 30).map((d) => ({ title: d.title.slice(0, 120), stop: (d.stop || '').slice(0, 80), items: sortItems(d.items).map((x) => x.name.slice(0, 120)).slice(0, 20) })),
    places: (t.places || []).map((p) => p.name.slice(0, 120)).slice(0, 80),
    booked: (t.bookings || []).map((b) => `${b.kind}: ${b.title}`.slice(0, 120)).slice(0, 30),
    liked: [
      ...liked.slice(0, 12).map((x) => ({ title: x.title.slice(0, 120), lines: daysWithThings(x).slice(0, 12).map((d) => `${d.stop}: ${d.title} (${d.items.map((i) => i.name).join(', ')})`.slice(0, 300)) })),
      ...(fromExplore(t).length ? [{ title: 'Saved to this trip from Explore', lines: fromExplore(t).slice(0, 12).map((p) => `${p.area || p.stop || ''}: ${p.name}`.slice(0, 300)) }] : []),
    ].slice(0, 15),
  };
}

// ---- The Vision board: everything saved for this trip from Explore or shared into the app, to put on the days ----

/** Shared from another app, saved from Explore, or saved here (typed in, the city guide, the AI's picks) */
export type ThingSource = 'explore' | 'shared' | 'saved';
export interface Thing {
  key: string; name: string; city: string; kind: string; note: string;
  source: ThingSource; from: string; link?: string;
  /** What kind of place it is, for the filters (restaurant, sight…) */
  cat: Category;
  /** A shared link's own look: its picture, whether it is a video, who posted it, its caption */
  post?: SavedPlace['post'];
  /** What a shared place was saved with ("TikTok · @madridfood") */
  via?: string;
  lat?: number; lon?: number;
  /** Where it came from: a place of this trip, or a day of a liked trip */
  placeId?: string; ideaId?: string;
}

const hostOf = (link?: string) => { try { return link ? new URL(link).hostname.replace(/^www\./, '') : ''; } catch { return ''; } };
const SOCIAL: [RegExp, string][] = [[/tiktok/, 'TikTok'], [/instagram/, 'Instagram'], [/youtube|youtu\.be/, 'YouTube'], [/pinterest|pin\.it/, 'Pinterest'],
  [/google\.[a-z.]+\/maps|maps\.app\.goo|goo\.gl/, 'Google Maps'], [/reddit/, 'Reddit'], [/tripadvisor/, 'Tripadvisor']];
/** Where a shared thing came from: TikTok, Instagram, a site's name (from its link, or the note it was saved with) */
export const sourceName = (link?: string) => SOCIAL.find(([re]) => re.test((link || '').toLowerCase()))?.[1] || hostOf(link) || 'a link';

/** What the Vision board shows: places shared into the app, places saved from Explore, and the things to do in the ideas liked
    on Explore that go where this trip goes. One card per thing; the hidden ones left out. */
export function boardThings(t: Trip, all: Trip[]): Thing[] {
  const out: Thing[] = [];
  const seen = new Set<string>();
  const hidden = new Set(t.visionHidden || []);
  const push = (x: Thing) => { const k = low(x.name); if (!k || seen.has(k) || hidden.has(x.key)) return; seen.add(k); out.push(x); };
  (t.places || []).forEach((p) => {
    const shared = p.source === 'link';
    const explore = !shared && /on Explore/.test(p.via || '');
    const from = shared ? sourceName(p.link || p.via) : explore ? (p.via || 'Explore').replace(/^From /, '').replace(/ on Explore$/, '').replace(/^[“"]|[”"]$/g, '')
      : p.source === 'guide' ? 'City guide' : p.via && p.via.length < 40 ? p.via : 'Added by you';
    push({ key: `p:${p.id}`, name: p.name, city: p.stop || p.area || '', kind: p.kind || 'sight', note: p.note || '', placeId: p.id, cat: categoryOf(p.kind, p.name), post: p.post, via: p.via, lat: p.lat, lon: p.lon,
      source: shared ? 'shared' : explore ? 'explore' : 'saved', from, link: p.link });
  });
  likedFor(all, t).forEach((idea) => {
    daysWithThings(idea).forEach((d) => d.items.filter((x) => !['travel', 'free', 'stay', 'flight', 'note'].includes(x.kind)).forEach((x) => {
      push({ key: `i:${idea.id}:${low(x.name)}`, name: x.name, city: d.stop, kind: x.kind, note: x.note || d.title, source: 'explore', from: idea.title, ideaId: idea.id, cat: categoryOf(x.kind, x.name) });
    }));
  });
  return out;
}

/** The day (index) a thing is on already, or -1 */
export const dayOfThing = (t: Trip, x: Thing) => (t.schedule?.days || []).findIndex((d) => d.items.some((i) => low(i.name) === low(x.name)));

/** Whether a thing is in one of the trip's stops */
export const onRoute = (t: Trip, x: Thing) => !x.city || (t.plan?.stops || []).some((s) => near(low(s.name), low(x.city))) || near(low(t.destination?.name), low(x.city));

const MEAL: Record<string, DayItem['when']> = { Breakfast: 'Breakfast', Morning: 'Morning', Lunch: 'Lunch', Afternoon: 'Afternoon', Dinner: 'Dinner', Night: 'Night' };
/** The part of the day a kind of thing goes in when nobody said */
export const whenFor = (kind: string): DayItem['when'] => (kind === 'food' ? 'Lunch' : kind === 'night' ? 'Night' : kind === 'view' ? 'Afternoon' : kind === 'market' || kind === 'museum' ? 'Morning' : 'Afternoon');

/** A thing on day `index` (at `when`, or the usual time for its kind); a place it came from is then no longer waiting for a day */
export function thingToDay(t: Trip, x: Thing, index: number, when?: string): Trip {
  const days = daysOfTrip(t).map((d, i) => {
    if (i !== index || d.items.some((it) => low(it.name) === low(x.name))) return d;
    return { ...d, items: [...d.items, { id: uid(), when: (when && MEAL[when]) || whenFor(x.kind), kind: x.kind === 'night' ? 'sight' : x.kind, name: x.name, area: x.city || undefined, note: x.note || undefined, placeId: x.placeId }] };
  });
  const next = withDays(t, days);
  return x.placeId ? { ...next, places: (next.places || []).map((p) => (p.id === x.placeId ? { ...p, toSchedule: false } : p)) } : next;
}

/** Off the board (the place itself stays in Places) */
export const hideThing = (t: Trip, x: Thing): Trip => ({ ...t, visionHidden: [...new Set([...(t.visionHidden || []), x.key])] });

/** Without the AI: the day in its own city with the least on it */
export function bestDay(t: Trip, x: Thing): number {
  const days = daysOfTrip(t);
  if (!days.length) return -1;
  const here = days.map((d, i) => ({ i, n: d.items.length, ok: !x.city || near(low(d.stop), low(x.city)) }));
  const pool = here.some((d) => d.ok) ? here.filter((d) => d.ok) : here;
  return pool.sort((a, b) => a.n - b.n || a.i - b.i)[0].i;
}


// ---- The board's filters: tags made from what is on it ----

export type TagGroup = 'type' | 'where' | 'from' | 'plan';
export interface Tag { group: TagGroup; id: string; label: string; n: number }
const TYPE_OF: Record<Category, [string, string]> = {
  restaurant: ['food', 'Food'], cafe: ['food', 'Food'], bar: ['night', 'Bars & nightlife'], sight: ['attraction', 'Attractions'],
  museum: ['attraction', 'Attractions'], nature: ['nature', 'Nature'], shopping: ['shops', 'Shops & markets'], activity: ['todo', 'Things to do'], other: ['other', 'Other'],
};
const typeOf = (x: Thing) => TYPE_OF[x.cat];
const fromOf = (x: Thing) => (x.source === 'explore' ? 'Explore' : x.source === 'saved' ? 'Added here' : x.from);

/** Every tag the board's things carry, each with how many have it (only groups with a choice to make) */
export function boardTags(t: Trip, things: Thing[]): Tag[] {
  const count = (group: TagGroup, pairs: [string, string][]) => {
    const m = new Map<string, Tag>();
    pairs.forEach(([id, label]) => { const g = m.get(id); if (g) g.n += 1; else m.set(id, { group, id, label, n: 1 }); });
    const list = [...m.values()];
    return list.length > 1 ? list : [];
  };
  return [
    ...count('type', things.map(typeOf)),
    ...count('where', things.map((x) => [low(x.city) || '-', x.city || 'No city'] as [string, string])),
    ...count('from', things.map((x) => [low(fromOf(x)), fromOf(x)] as [string, string])),
    ...count('plan', things.map((x) => (dayOfThing(t, x) >= 0 ? ['on', 'On a day'] : ['waiting', 'Not on a day yet']) as [string, string])),
  ];
}

/** The things with every group of chosen tags (any tag within a group) */
export function filterThings(t: Trip, things: Thing[], chosen: Tag[]): Thing[] {
  const by = (g: TagGroup) => chosen.filter((c) => c.group === g).map((c) => c.id);
  const test: Record<TagGroup, (x: Thing) => string> = {
    type: (x) => typeOf(x)[0], where: (x) => low(x.city) || '-', from: (x) => low(fromOf(x)),
    plan: (x) => (dayOfThing(t, x) >= 0 ? 'on' : 'waiting'),
  };
  return things.filter((x) => (Object.keys(test) as TagGroup[]).every((g) => { const ids = by(g); return !ids.length || ids.includes(test[g](x)); }));
}

/** Off whichever day it is on (to put it on another) */
export function thingOffDays(t: Trip, x: Thing): Trip {
  if (!t.schedule) return t;
  return { ...t, schedule: { ...t.schedule, days: t.schedule.days.map((d) => ({ ...d, items: d.items.filter((i) => low(i.name) !== low(x.name)) })) } };
}

/** Several things that came together (an Explore trip or day, a liked idea, one search): one card with their title */
export interface Group { key: string; title: string; things: Thing[]; ideaId?: string }
export type BoardItem = { thing: Thing } | { group: Group };

/** The board's cards: things saved on their own, and those that came together from one place on Explore as one card each, where
    the first of them was */
export function boardItems(things: Thing[]): BoardItem[] {
  const groupOf = (x: Thing) => (x.source !== 'explore' ? '' : x.ideaId ? `i:${x.ideaId}` : `v:${low(x.from)}`);
  const sizes = new Map<string, number>();
  things.forEach((x) => { const g = groupOf(x); if (g) sizes.set(g, (sizes.get(g) || 0) + 1); });
  const out: BoardItem[] = [];
  const made = new Map<string, Group>();
  things.forEach((x) => {
    const g = groupOf(x);
    if (!g || (sizes.get(g) || 0) < 2) { out.push({ thing: x }); return; }
    const had = made.get(g);
    if (had) { had.things.push(x); return; }
    const group: Group = { key: `g:${g}`, title: x.from, things: [x], ideaId: x.ideaId };
    made.set(g, group);
    out.push({ group });
  });
  return out;
}

/** Off the board for good: a saved place is deleted from the trip; a thing from a liked idea is hidden */
export function removeThings(t: Trip, xs: Thing[]): Trip {
  const ids = new Set(xs.map((x) => x.placeId).filter(Boolean));
  const keys = xs.filter((x) => !x.placeId).map((x) => x.key);
  return { ...t, places: (t.places || []).filter((p) => !ids.has(p.id)), visionHidden: keys.length ? [...new Set([...(t.visionHidden || []), ...keys])] : t.visionHidden };
}
