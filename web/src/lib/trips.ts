import { useSyncExternalStore } from 'react';
import type { HeldVisa } from './visas';
import type { ExploreTrip } from './api';
import { ApiError, getMe, getMyTrips, putMyTrip } from './api';
import { daysBetween } from './dates';

// ---- The trip ----
// One trip can be missing pieces: who is going, when, or where. The Board shows it wherever it fits, and the trip page asks for
// what is missing.

export interface Person {
  id: string; name: string; from?: string; passports?: string[]; me?: boolean;
  /** Visas they hold (a Schengen visa until 2028), which let them into those countries whatever their passport needs */
  visas?: HeldVisa[];
  /** What they can spend, each, in euros: on flights, and on the whole trip (flights included) */
  budgetFlight?: number; budgetTrip?: number;
  /** Lives where the trip goes, so needs no flights: set by hand; when not set, seen from their home city (see livesThere) */
  local?: boolean;
  /** On a shared trip: the Detour account this person is (so each person's own phone knows which one is "me") */
  user?: number;
}

/** A place suggested while there is no destination: the conversation that found it is kept with the trip. */
export interface Idea {
  place: string; country: string; kind: 'city' | 'country'; why: string; tags: string[];
  /** A short plan, day by day, written with the idea */
  days?: { days: string; place: string; text: string }[];
  /** A whole trip from Explore added as this idea: going with it uses its route and days */
  route?: ExploreTrip;
}
export interface ChatMsg { role: 'assistant' | 'user'; text: string; choices?: string[] }

export interface Destination {
  name: string; kind: 'city' | 'country'; country: string; countryCode?: string; lat?: number; lon?: number;
}

export interface StopPlan { name: string; nights: number; lat?: number; lon?: number }

export type BlockType = 'hero' | 'countdown' | 'route' | 'highlights' | 'note' | 'photos' | 'budget' | 'people' | 'days' | 'places'
  | 'postcard' | 'daystrip' | 'weather' | 'eat' | 'stay' | 'facts' | 'packing';
export type BlockSize = 'half' | 'full' | 'hero';
/** One block of the vision board. Its style is one of a few looks its type offers (see VisionBoard.tsx); none = the first. */
export interface Block { id: string; type: BlockType; size: BlockSize; style?: string; bg?: 'card' | 'none'; text?: string; items?: string[] }
/** Story: one column, read top to bottom, like a magazine. Moodboard: two columns of tiles with the photos between them. */
export type BoardLayout = 'story' | 'mood';
/** Kept so trips saved by the first version still read; the board has one look now. */
export type Theme = 'paper' | 'night' | 'blossom';

// ---- The trip's tabs ----

/** A place the group wants to go to: from the city guide, a pasted link (TikTok, Maps...) or typed in. */
/** A thing the AI picked for the trip: a real place, the stop it is in, and why */
export interface AiPick { name: string; place: string; kind: string; why: string; /** The English Wikipedia page about it, for its picture */ wiki?: string; part?: 'Morning' | 'Afternoon' | 'Night' }
export interface AiTip { kind: string; title: string; text: string }
export interface SavedPlace {
  id: string; name: string; stop?: string; area?: string; note?: string; kind?: string;
  source: 'guide' | 'link' | 'typed'; link?: string; via?: string; addedAt: string;
  /** A shared link's own look: its picture (a video's cover), whether it is a video, who posted it and its caption */
  post?: { image?: string; video?: boolean; author?: string; caption?: string; embed?: string; at: string };
  /** Where it is, when known (a Google Maps listing found on Explore) */
  lat?: number; lon?: number;
  /** Ticked off: been there, or sorted */
  done?: boolean;
  /** Taken from another itinerary: still to fit into the days (a to do until it is on one) */
  toSchedule?: boolean;
}
/** A to do of the group's own */
export interface Todo { id: string; text: string; done?: boolean; at: string }
export type PartOfDay = 'Breakfast' | 'Morning' | 'Lunch' | 'Afternoon' | 'Late afternoon' | 'Dinner' | 'Evening' | 'Night' | 'All day';
export interface DayItem { id: string; when: PartOfDay; time?: string; kind: string; name: string; area?: string; hours?: number; note?: string; placeId?: string; lat?: number; lon?: number }
export interface Day { id: string; stop: string; title: string; items: DayItem[] }
export interface PoolPlace { name: string; area?: string; kind?: string; hours?: number; note?: string }
export interface Schedule {
  days: Day[]; pool: Record<string, PoolPlace[]>; stay: { stop: string; area: string; why: string }[];
  tips: { stop: string; text: string }[]; ai: string[]; made: string;
}
export type BookingKind = 'flight' | 'train' | 'bus' | 'boat' | 'car' | 'stay' | 'other';
export interface Booking {
  id: string; kind: BookingKind; title: string; from?: string; to?: string; date?: string; time?: string; until?: string;
  code?: string; link?: string; price?: number; who?: string[]; note?: string;
  /** Where it is (a hotel's street address, a car's pick-up desk): for directions on the day */
  address?: string;
  /** A flight: its number, and the way back when the booking is a return */
  flightNo?: string; back?: { date?: string; time?: string; flightNo?: string };
  /** A flight booking's flights one by one, connections included: the way there ('out') and the way home ('back') */
  legs?: FlightLeg[];
}
export interface FlightLeg {
  dir: 'out' | 'back'; date?: string; flightNo?: string;
  /** Found by looking the number up: the airline, the airports and times (HH:MM, local), a day later on landing, the wait after it */
  airline?: string; logo?: string; from?: string; fromName?: string; to?: string; toName?: string; dep?: string; arr?: string; nextDay?: number; minutes?: number; layover?: number;
}
export interface Expense { id: string; what: string; amount: number; paidBy: string; split: string[]; date: string; category: string; bookingId?: string }
/** What was set aside for each part of the trip (whole group, euros), and the group's Splitwise or Tricount */
export interface Money {
  budget?: Record<string, number>; links?: { splitwise?: string; tricount?: string };
  /** Parts of the budget set by the day instead (a night, for where you sleep): the amount, and whether it is each person's */
  daily?: Record<string, { amount: number; each: boolean }>;
}

export interface Trip {
  id: string;
  title: string;
  /** What the trip is for ("Eid", "Sara's birthday"): its name was made from it, and stays when a place is picked */
  occasion?: string;
  destination?: Destination;
  /** No destination yet: the feeling the group is after */
  vibe?: { regions: string[]; feelings: string[]; chat?: ChatMsg[]; ideas?: Idea[]; saved?: string[] };
  dates?: { start: string; end: string; flexible: boolean };
  /** No dates yet: what limits them */
  dateLimits?: { limits: string[]; months: string[]; note: string; daysOff?: number };
  people: Person[];
  peopleUnsure?: boolean;
  plan?: { option: string; label: string; stops: StopPlan[] };
  /** Per person per day in euros, from the server's cost data */
  costs?: { stay: number; food: number; transport: number };
  highlights?: string[];
  /** todoHidden: the open to dos when the to do card was closed on the trip's home; it comes back when a new one appears */
  board: { theme: Theme; blocks: Block[]; layout?: BoardLayout; todoHidden?: string[]; v?: number };
  /** The pictures the group picked for the top of the trip, in order: web addresses, or `local:<id>` for a photo of their own
      kept on the device it was added from (lib/cover.ts) */
  cover?: string[];
  /** No destination yet: what the group thinks of each place in the running, by the place's name */
  picks?: Record<string, PlacePick>;
  /** What Detour filled in by itself once, so it is not done again after the group clears it */
  auto?: { schedule?: boolean; places?: boolean };
  places?: SavedPlace[];
  /** The packing list's ticked things (the vision board's packing card) */
  packed?: string[];
  /** The schedule items the group has done, ticked off on the day (trip/Today.tsx) */
  doneItems?: string[];
  /** What the AI wrote for this trip, kept with it (trip/BoardTab.tsx and trip/ForYou.tsx). `basis` says what it was written from */
  /** Things taken off the trip's Vision board */
  visionHidden?: string[];
  ai?: {
    picks?: { at: string; basis: string; line: string; picks: AiPick[] };
    advice?: { at: string; basis: string; tips: AiTip[]; picks: AiPick[] };
  };
  schedule?: Schedule;
  bookings?: Booking[];
  expenses?: Expense[];
  money?: Money;
  /** Liked on Explore: an idea, until it has dates (lib/ideas.ts) */
  explore?: { id: string; summary: string; picture?: string; themes: string[]; best: number[]; day_each: number | null; total_each: number | null };
  /** Pinned to the front of the Board, when */
  pinned?: string;
  /** The group's own to dos; and the suggested ones (by their key) they ticked off or took away */
  todos?: Todo[];
  todoState?: Record<string, 'done' | 'hidden'>;
  /** For a place in the running that is a country: the city the group chose to fly into, by the country's name */
  flyInto?: Record<string, string>;
  /** An idea's place in the person's own order, by how much they want it (0 = most); none yet: after the placed ones, newest first */
  rank?: number;
  /** Shared with others (lib/sharing.ts): the shared copy on the server, its version this copy is up to, your part in it, who is in it,
      and a fingerprint of the copy last agreed with the server (to see changes not sent yet). Only on this person's devices. */
  shared?: SharedMeta;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
}

export interface ShareMember { id: number; name: string; role: string; you: boolean }
export interface SharedMeta { id: string; version: number; role: 'owner' | 'editor'; invite?: string; members?: ShareMember[]; hash?: string;
  activity?: { who: string; text: string; at: string }[] }

/** A place in the running: who likes it, what was said about it, and its own small vision board (made first, then anyone's to edit) */
export interface PlacePick { likes: string[]; comments: { id: string; who: string; text: string; at: string }[]; blocks?: Block[]; layout?: BoardLayout }

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const nightsOf = (t: Trip) => (t.dates ? daysBetween(t.dates.start, t.dates.end) : t.plan?.stops.reduce((n, s) => n + s.nights, 0) || 0);
export const daysOf = (t: Trip) => (t.dates ? daysBetween(t.dates.start, t.dates.end) + 1 : nightsOf(t) ? nightsOf(t) + 1 : 0);

/** The blocks a new trip's vision board starts with, from what is known about it: a story read top to bottom. */
export function defaultBlocks(t: Pick<Trip, 'destination' | 'dates' | 'plan' | 'people' | 'highlights'>): Block[] {
  const b = (type: BlockType, size: BlockSize, extra: Partial<Block> = {}): Block => ({ id: uid(), type, size, ...extra });
  const blocks: Block[] = [b('hero', 'full')];
  // With a place, the board opens on the journey: the trip drawn on a map
  if (t.destination) blocks.push(b('days', 'full', { style: 'map' }));
  if (t.dates) blocks.push(b('countdown', 'full', { style: 'big' }));
  if (t.destination) blocks.push(b('postcard', 'full', { style: 'postcard' }));
  blocks.push(b('note', 'full', { style: 'quote', text: '' }));
  blocks.push(b('daystrip', 'full', { style: 'strip' }));
  blocks.push(b('highlights', 'full', { style: 'numbered', items: (t.highlights || []).slice(0, 3) }));
  if (t.destination) blocks.push(b('weather', 'half', { style: 'big' }), b('facts', 'half', { style: 'tiles' }));
  if (t.destination) blocks.push(b('places', 'full', { style: 'rail' }));
  blocks.push(b('eat', 'full', { style: 'tiles' }));
  if (t.destination) blocks.push(b('photos', 'full', { style: 'collage' }));
  blocks.push(b('stay', 'full', { style: 'card' }));
  if (!t.destination && t.plan && t.plan.stops.length > 1) blocks.push(b('route', 'full'));
  blocks.push(b('budget', 'half', { style: 'ring' }));
  blocks.push(b('people', 'half', { style: 'avatars' }));
  blocks.push(b('packing', 'full', { style: 'check' }));
  return blocks;
}

/** Boards made before the picture cards came (postcard, the days, weather, good to know, eating, staying, packing) get them once,
    each where a new board has it. A card the group then removes stays removed. */
export const BOARD_V = 2;
export function withNewBlocks(t: Trip): Trip {
  if ((t.board.v || 0) >= BOARD_V) return t;
  const have = new Set(t.board.blocks.map((x) => x.type));
  const fresh = defaultBlocks(t);
  const out = [...t.board.blocks];
  fresh.forEach((blk, i) => {
    if (have.has(blk.type) || !['postcard', 'daystrip', 'weather', 'facts', 'eat', 'stay', 'packing'].includes(blk.type)) return;
    // After the block that comes before it on a new board, else at the end
    const prev = fresh.slice(0, i).reverse().find((x) => out.some((o) => o.type === x.type));
    const at = prev ? out.findIndex((o) => o.type === prev.type) + 1 : out.length;
    out.splice(at, 0, blk);
  });
  return { ...t, board: { ...t.board, blocks: out, v: BOARD_V } };
}

// ---- The store ----
// Kept in this browser (localStorage). Signed in, each trip is also kept on the server (/api/me/trips, one row a trip), so the
// phone and the laptop see the same trips: the copy edited last wins. Only the trips that changed are sent, and sent again until
// the server has them (after a failed try, a little later each time; at once when the connection comes back). useSaveState
// tells the app when something is not saved, so it can say so.

const LOCAL_KEY = 'detour.v2.trips';
const SYNC_KEY = 'detour.v2.synced';     // {email, at: {trip id: the updatedAt the server has}}
type Listener = () => void;

let trips: Trip[] = load();
const listeners = new Set<Listener>();
let signedIn = false;
let email = '';
let synced: Record<string, string> = {};
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let pushing = false;
let failures = 0;                        // tries in a row that did not reach the server
let failingSince = 0;
const refused = new Set<string>();       // "id@updatedAt": a copy the server would not keep (too big); tried again once changed
let localFull = false;

function load(): Trip[] {
  try { const v = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

function loadSynced(forEmail: string): Record<string, string> {
  try { const v = JSON.parse(localStorage.getItem(SYNC_KEY) || 'null'); return v && v.email === forEmail && v.at && typeof v.at === 'object' ? v.at : {}; } catch { return {}; }
}

function keepSynced() {
  try { localStorage.setItem(SYNC_KEY, JSON.stringify({ email, at: synced })); } catch { /* full: sent again next time, which is harmless */ }
}

const copyKey = (t: Trip) => `${t.id}@${t.updatedAt}`;
const unsavedTrips = () => trips.filter((t) => synced[t.id] !== t.updatedAt && !refused.has(copyKey(t)));

// ---- Whether everything is saved ----
export interface SaveState {
  signedIn: boolean;
  /** Trips changed here that the server does not have yet */
  unsaved: number;
  /** Tries to send them keep failing (no connection, or the server is down), since this time */
  failingSince: number;
  /** Trips the server would not keep as they are (too big) */
  refused: string[];
  /** This browser's storage is full: the latest changes may not be kept here */
  localFull: boolean;
}
let saveState: SaveState = { signedIn: false, unsaved: 0, failingSince: 0, refused: [], localFull: false };
const saveListeners = new Set<Listener>();

function updateSaveState() {
  const next: SaveState = {
    signedIn, unsaved: signedIn ? unsavedTrips().length : 0, failingSince: signedIn && failures ? failingSince : 0,
    refused: signedIn ? trips.filter((t) => refused.has(copyKey(t)) && !t.deleted).map((t) => t.title) : [], localFull,
  };
  if (JSON.stringify(next) === JSON.stringify(saveState)) return;
  saveState = next;
  saveListeners.forEach((l) => l());
}

export function useSaveState(): SaveState {
  return useSyncExternalStore((l) => { saveListeners.add(l); return () => saveListeners.delete(l); }, () => saveState);
}

/** "Try now" */
export function retrySaving() { failures = 0; schedulePush(0); }

function saveHere() {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(trips)); localFull = false; } catch { localFull = true; }
}

function emit(save = true) {
  if (save) { saveHere(); schedulePush(); }
  listeners.forEach((l) => l());
  updateSaveState();
}

function schedulePush(delay = 1200) {
  if (!signedIn) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { flush(); }, delay);
}

async function flush() {
  if (pushing || !signedIn) return;
  pushing = true;
  let took = false;
  try {
    for (const t of unsavedTrips()) {
      try {
        const r = await putMyTrip(t);
        if (r.stored) synced[t.id] = t.updatedAt;
        else if (r.trip?.updatedAt) {
          // The server's copy was edited later, on another device: it wins, unless this one has changed again since
          synced[t.id] = r.trip.updatedAt;
          const now = trips.find((x) => x.id === t.id);
          if (now && now.updatedAt <= r.trip.updatedAt) { trips = trips.map((x) => (x.id === t.id ? r.trip : x)); took = true; }
        }
        failures = 0;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) { signedIn = false; break; }
        if (err instanceof ApiError && (err.status === 413 || err.status === 400)) { refused.add(copyKey(t)); continue; }
        if (!failures) failingSince = Date.now();
        failures += 1;
        break;
      }
    }
    keepSynced();
  } finally {
    pushing = false;
  }
  if (took) { saveHere(); listeners.forEach((l) => l()); }
  updateSaveState();
  if (signedIn && unsavedTrips().length) schedulePush(failures ? Math.min(60000, 3000 * 2 ** Math.min(failures - 1, 5)) : 300);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { failures = 0; schedulePush(0); });
  // Closing the app or switching away: send what is left now rather than in a second
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && unsavedTrips().length) schedulePush(0); });
}

/** The newer copy of each trip, from both lists. Deleted trips stay as markers so a deletion reaches the other device. */
export function mergeTrips(mine: Trip[], theirs: Trip[]): Trip[] {
  const byId = new Map<string, Trip>();
  [...theirs, ...mine].forEach((t) => {
    const have = byId.get(t.id);
    if (!have || t.updatedAt > have.updatedAt) byId.set(t.id, t);
  });
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Brings this browser and the account together: the server's newer trips come here, and this browser's newer ones (and
    trips made before signing in) are sent. Called at start, when the app comes back into view, and every few minutes. */
export async function syncTrips(): Promise<{ signedIn: boolean; email?: string }> {
  try {
    const me = await getMe();
    if (me.user.email !== email) { email = me.user.email; synced = loadSynced(email); refused.clear(); }
    signedIn = true;
    const theirs = ((await getMyTrips()).trips || []).filter((t) => t && typeof t.id === 'string' && typeof t.updatedAt === 'string');
    theirs.forEach((t) => { synced[t.id] = t.updatedAt; });
    // The server forgot a trip it had (an account moved, say): send it again
    Object.keys(synced).forEach((id) => { if (!theirs.some((t) => t.id === id)) delete synced[id]; });
    keepSynced();
    const merged = mergeTrips(trips, theirs);
    if (JSON.stringify(merged) !== JSON.stringify(trips)) { trips = merged; saveHere(); listeners.forEach((l) => l()); }
    schedulePush(0);
    updateSaveState();
    return { signedIn: true, email: me.user.email };
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) { signedIn = false; updateSaveState(); return { signedIn: false }; }
    if (!(err instanceof ApiError)) console.warn('Could not reach the server; trips are kept in this browser for now:', err);
    return { signedIn };
  }
}

/** Signing out: this browser keeps its trips, and stops sending them */
export function stopSavingTrips() {
  signedIn = false; email = ''; synced = {}; failures = 0; refused.clear(); clearTimeout(pushTimer);
  try { localStorage.removeItem(SYNC_KEY); } catch { /* fine */ }
  updateSaveState();
}

const subscribe = (l: Listener) => { listeners.add(l); return () => listeners.delete(l); };
/** For lib/sharing.ts: every trip as kept, told of each change, and a trip put back as it came from the shared copy (not re-stamped) */
export const allTrips = () => trips;
export const subscribeTrips = subscribe;
export function putTrip(t: Trip) {
  trips = trips.some((x) => x.id === t.id) ? trips.map((x) => (x.id === t.id ? t : x)) : [...trips, t];
  emit();
}
const live = () => trips;

export function useTrips(): Trip[] {
  const all = useSyncExternalStore(subscribe, live);
  return all.filter((t) => !t.deleted);
}

export function useTrip(id: string | undefined): Trip | undefined {
  return useTrips().find((t) => t.id === id);
}

export function saveTrip(trip: Trip) {
  const stamped = { ...trip, updatedAt: new Date().toISOString() };
  trips = trips.some((t) => t.id === trip.id) ? trips.map((t) => (t.id === trip.id ? stamped : t)) : [...trips, stamped];
  emit();
  return stamped;
}

export function updateTrip(id: string, change: (t: Trip) => Trip) {
  const t = trips.find((x) => x.id === id);
  if (t) saveTrip(change(t));
}

export function deleteTrip(id: string) {
  updateTrip(id, (t) => ({ ...t, deleted: true }));
}

const cityKey = (s?: string) => (s || '').split(',')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
/** "Madrid" and "Madrid, Spain" (and "Málaga" and "Malaga") are the same city */
export const sameCity = (a?: string, b?: string) => !!cityKey(a) && cityKey(a) === cityKey(b);

/** Someone who lives where the trip goes needs no flights: as set by hand, else when their home city is one of the trip's
    places (the destination, a stop, or the city flown into for a country). */
export function livesThere(t: Pick<Trip, 'destination' | 'plan' | 'flyInto'>, p: Person): boolean {
  if (p.local != null) return p.local;
  if (!p.from) return false;
  const places = [t.destination?.name, ...(t.plan?.stops || []).map((s) => s.name), ...Object.values(t.flyInto || {})];
  return places.some((x) => sameCity(p.from, x));
}

/** The people on a trip who fly to it */
export const flyersOf = (t: Trip) => t.people.filter((p) => !livesThere(t, p));
