import type { ExploreTrip } from './api';
import { applyAll } from './applyPlan';
import { MONTHS_SHORT } from './dates';
import { defaultBlocks, Person, Trip, uid, updateTrip } from './trips';

// A trip liked on Explore becomes an idea: a trip of your own with no dates yet, its route and its days from Explore, and the same
// page as every trip (vision board, schedule, places, the dates you have in mind, flights to track, expenses). The Board shows
// ideas under Ideas until they have dates.

/** A trip of your own, from one liked on Explore */
export function ideaFromExplore(t: ExploreTrip, me: Person): Trip {
  const now = new Date().toISOString();
  const one = t.stops.length === 1;
  const first = t.stops[0];
  const trip: Trip = {
    id: uid(),
    title: t.title,
    destination: { name: one ? first.name : t.country, kind: one ? 'city' : 'country', country: t.country, countryCode: t.code || '', lat: first?.lat ?? undefined, lon: first?.lon ?? undefined },
    people: [me],
    plan: { option: 'explore', label: t.title, stops: t.stops.map((s) => ({ name: s.name, nights: s.nights, lat: s.lat ?? undefined, lon: s.lon ?? undefined })) },
    highlights: t.plan.map((p) => p.text.split(/[,;.]/)[0]).filter((x) => x.length < 48).slice(0, 6),
    // The months it is at its best, as the months in mind until dates are picked
    dateLimits: t.best.length ? { limits: ['Only in certain months'], months: t.best.slice(0, 4).map((m) => MONTHS_SHORT[m - 1]), note: '' } : undefined,
    explore: { id: t.id, summary: t.summary, picture: t.picture, themes: t.themes, best: t.best, day_each: t.day_each, total_each: t.total_each },
    board: { theme: 'paper', blocks: [], v: 2 },
    createdAt: now,
    updatedAt: now,
  };
  trip.board.blocks = defaultBlocks(trip);
  return t.plan.length ? applyAll(trip, t.plan) : trip;
}

export const isIdea = (t: Trip) => !!t.explore && !t.dates;

/** Ideas in the person's own order, the one they want most first; ones not placed yet come after them, newest first */
export const byInterest = (list: Trip[]) => [...list].sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.createdAt.localeCompare(a.createdAt));

/** The new order, from ids: each idea gets its place (only those whose place changed are saved) */
export function setInterest(ideas: Trip[], ids: string[]) {
  ids.forEach((id, i) => { if (ideas.find((t) => t.id === id)?.rank !== i) updateTrip(id, (t) => ({ ...t, rank: i })); });
}

/** Moves one id to a new index */
export function moveId(ids: string[], id: string, to: number) {
  const rest = ids.filter((x) => x !== id);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, id);
  return rest;
}
