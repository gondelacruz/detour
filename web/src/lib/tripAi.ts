import { apiPost } from './api';
import { addDays } from './dates';
import { Day, DayItem, PartOfDay, Trip, StopPlan, uid } from './trips';

/* Talking to the AI about the trip on screen, as the first app's itinerary assistant does: the trip goes to /api/itinerary/chat as
   an itinerary (the server keeps nothing), and what comes back is a reply, a few answers to tap and maybe a proposal: a list of
   changes (add, remove, move, rename a day, spend some days somewhere else) that the page makes to the trip's schedule. */

export interface ItinOp { op: 'add' | 'remove' | 'move' | 'title' | 'place'; day?: number; id?: string; when?: string; title?: string; from?: number; to?: number; name?: string;
  item?: { name: string; kind: string; when: string; area?: string; hours?: number; note?: string } }
export interface ItinReply { say: string; suggestions?: string[]; proposal?: { summary: string; auto?: boolean; ops: ItinOp[] } | null }

export const itineraryChat = (document: object, messages: { role: 'user' | 'assistant'; text: string }[], day?: number) =>
  apiPost<ItinReply>('itinerary/chat', { document, messages, ...(day ? { day } : {}) }, 100000);

const DOC_WHEN: Record<PartOfDay, [string, string?]> = {
  Breakfast: ['Morning', 'breakfast'], Morning: ['Morning'], Lunch: ['Afternoon', 'lunch'], Afternoon: ['Afternoon'],
  'Late afternoon': ['Late afternoon'], Dinner: ['Evening', 'dinner'], Evening: ['Evening'], Night: ['Evening'], 'All day': ['All day'],
};
const OK_ID = /^[A-Za-z0-9_-]{4,24}$/;

/** The trip as the server's itinerary. Item ids are kept (they are already the right shape), so changes can name them. */
export function toDocument(t: Trip) {
  const days = t.schedule?.days || [];
  return {
    id: t.id.replace(/[^A-Za-z0-9_.:-]/g, '') || 'trip',
    title: t.title,
    depart: t.dates?.start,
    people: Math.max(1, t.people?.length || 1),
    stops: t.plan?.stops?.length ? t.plan.stops : [{ name: t.destination?.name || t.title, nights: Math.max(0, days.length - 1) }],
    days: days.map((d) => ({
      id: OK_ID.test(d.id) ? d.id : undefined, stop: d.stop, title: d.title,
      items: d.items.slice(0, 12).map((i) => {
        const [when, meal] = DOC_WHEN[i.when] || ['Afternoon'];
        return { id: i.id, when, kind: i.kind, name: i.name, area: i.area || '', hours: i.hours || 0, note: i.note || '', ...(i.time ? { time: i.time } : {}), ...(meal ? { meal } : {}) };
      }),
    })),
    pool: t.schedule?.pool || {},
  };
}

/** A part of the day from the server, in this app's words: a meal keeps its name */
function partOf(when: string | undefined, kind: string, before?: PartOfDay): PartOfDay {
  if (before && DOC_WHEN[before]?.[0] === when) return before;
  if (kind === 'food' && when === 'Evening') return 'Dinner';
  if (kind === 'food' && when === 'Afternoon') return 'Lunch';
  return (['Morning', 'Afternoon', 'Late afternoon', 'Evening', 'All day'].includes(when || '') ? when : 'Afternoon') as PartOfDay;
}

/** The trip with a proposal made. Ops come checked by the server, in order, against the trip as it is. */
export function applyOps(t: Trip, ops: ItinOp[]): Trip {
  if (!t.schedule) return t;
  const days: Day[] = t.schedule.days.map((d) => ({ ...d, items: [...d.items] }));
  const find = (id?: string) => { for (const d of days) { const k = d.items.findIndex((i) => i.id === id); if (k >= 0) return { d, k }; } return null; };
  let placed = false;
  for (const op of ops) {
    if (op.op === 'add' && op.item && op.day && days[op.day - 1]) {
      const i = op.item;
      const item: DayItem = { id: uid(), when: partOf(i.when, i.kind), kind: i.kind, name: i.name, ...(i.area ? { area: i.area } : {}), ...(i.hours ? { hours: i.hours } : {}), ...(i.note ? { note: i.note } : {}) };
      days[op.day - 1].items.push(item);
    } else if (op.op === 'remove') {
      const at = find(op.id);
      if (at) at.d.items.splice(at.k, 1);
    } else if (op.op === 'move') {
      const at = find(op.id);
      if (!at) continue;
      const [it] = at.d.items.splice(at.k, 1);
      const moved = op.when ? { ...it, when: partOf(op.when, it.kind, it.when) } : it;
      (op.day && days[op.day - 1] ? days[op.day - 1] : at.d).items.push(moved);
    } else if (op.op === 'title' && op.day && days[op.day - 1] && op.title) {
      days[op.day - 1].title = op.title;
    } else if (op.op === 'place' && op.from && op.name) {
      for (let n = op.from; n <= (op.to || op.from); n++) if (days[n - 1]) days[n - 1].stop = op.name;
      placed = true;
    }
  }
  const next: Trip = { ...t, schedule: { ...t.schedule, days } };
  if (placed && t.plan) next.plan = { ...t.plan, stops: stopsFromDays(t.plan.stops, days) };
  return next;
}

/** The trip's places from its days, as the first app does: each run of days in one place, its nights the days in it (the last place
    one less), with the trip's nights kept */
export function stopsFromDays(before: StopPlan[], days: Day[]): StopPlan[] {
  const runs: { stop: string; n: number }[] = [];
  for (const d of days) { const last = runs[runs.length - 1]; if (last && last.stop === d.stop) last.n++; else runs.push({ stop: d.stop, n: 1 }); }
  const total = before.reduce((n, s) => n + (s.nights || 0), 0);
  const stops = runs.map((r, k) => ({ ...(before.find((s) => s.name === r.stop) || { name: r.stop }), nights: k === runs.length - 1 ? r.n - 1 : r.n }));
  let diff = total - stops.reduce((n, s) => n + s.nights, 0);
  for (let k = stops.length - 1; k >= 0 && diff !== 0; k--) { const c = diff > 0 ? diff : Math.max(diff, -stops[k].nights); stops[k].nights += c; diff -= c; }
  return stops;
}

/** "Day 3 · Sat 26 Dec" style label of the day open on screen, for the server's `day` */
export const dayDate = (t: Trip, n: number) => (t.dates ? addDays(t.dates.start, n - 1) : undefined);

/** Words that mean a new trip rather than a change to this one: those go to the full-screen planner */
export const NEW_TRIP = /\b(new trip|another trip|plan (me )?a trip|plan a (holiday|vacation|weekend)|somewhere else entirely)\b/i;
/** Words that ask for a whole trip to be planned, on screens that are not a trip */
export const PLANNING = /\b(plan|itinerary|trip|holiday|vacation|getaway|weekend in|days in|nights in|honeymoon)\b/i;
