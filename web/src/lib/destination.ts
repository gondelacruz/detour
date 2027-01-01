import { CityInfo, CountryInfo, ExploreTrip, PlaceHit } from './api';
import { applyAll } from './applyPlan';
import { daysBetween } from './dates';
import { dailyCostOf, PlanOption, splitNights, titleFor } from './plan';
import { Block, BlockType, defaultBlocks, Idea, Trip, uid } from './trips';

/** A trip that had no destination, given one: the plan, costs and highlights, a proper name, and the board blocks that need a place. */
export function withDestination(t: Trip, hit: PlaceHit, how: { city: CityInfo | null } | { option: PlanOption; info: CountryInfo }): Trip {
  const named = !t.destination && !t.occasion;   // the name was the shortlist's ("Lisbon or Porto?"): now it is the place's; one made from an occasion stays
  let next: Trip;
  if ('city' in how) {
    next = {
      ...t,
      destination: { name: hit.name, kind: 'city', country: hit.country, countryCode: hit.country_code, lat: hit.lat, lon: hit.lon },
      plan: { option: 'city', label: hit.name, stops: splitNights(t.dates ? daysBetween(t.dates.start, t.dates.end) : 3, [{ name: hit.name, lat: hit.lat, lon: hit.lon }]) },
      costs: dailyCostOf(how.city?.costs), highlights: how.city?.highlights,
    };
    if (named) next.title = titleFor(hit.name, t.dates?.start);
  } else {
    next = {
      ...t,
      destination: { name: hit.name, kind: 'country', country: hit.country, countryCode: hit.country_code, lat: hit.lat, lon: hit.lon },
      plan: { option: how.option.id, label: how.option.title, stops: how.option.stops },
      costs: dailyCostOf(how.info.costs), highlights: (how.info.places || []).flatMap((p) => p.highlights).slice(0, 6),
    };
    if (named) next.title = titleFor(how.option.id === 'C' ? how.option.stops[0].name : hit.name, t.dates?.start);
  }
  // Blocks that only make sense with a place, added once
  const has = new Set(t.board.blocks.map((b) => b.type));
  const wanted = defaultBlocks(next).filter((b) => !has.has(b.type));
  const blocks: Block[] = [...t.board.blocks, ...wanted.map((b) => ({ ...b, id: uid() }))];
  const order: BlockType[] = ['hero', 'days', 'countdown', 'note', 'highlights', 'places', 'photos', 'route', 'budget', 'people'];
  if (!has.has('days')) blocks.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  return { ...next, board: { ...t.board, blocks } };
}

/** The route an idea stands for: the Explore trip it came from, or one made from the days written with it (the nights at each
    place, in order); null when it has neither */
export function routeOfIdea(idea: Idea): ExploreTrip | null {
  if (idea.route) return idea.route;
  if (!idea.days?.length) return null;
  const stops: { name: string; nights: number; lat: null; lon: null }[] = [];
  let total = 0;
  for (const d of idea.days) {
    const [a, b] = d.days.split(/[-–]/).map((n) => parseInt(n, 10));
    const count = Math.max(1, (b || a) - a + 1);
    total = Math.max(total, b || a);
    const place = d.place || (idea.kind === 'city' ? idea.place : '');
    if (!place) continue;
    const last = stops[stops.length - 1];
    if (last && last.name === place) last.nights += count; else stops.push({ name: place, nights: count, lat: null, lon: null });
  }
  if (!stops.length) return null;
  // The last day is the day home: one night fewer there
  if (stops.length > 1 || stops[0].nights > 1) stops[stops.length - 1].nights = Math.max(1, stops[stops.length - 1].nights - 1);
  const nights = stops.reduce((n, s) => n + s.nights, 0);
  return {
    id: `idea-${idea.place}`, title: idea.place, country: idea.country, code: null, themes: idea.tags, best: [], summary: idea.why,
    stops, plan: idea.days.map((d) => ({ days: d.days.replace('-', '–'), place: d.place || idea.place, text: d.text })),
    days: Math.max(nights, total - 1), day_each: null, total_each: null,
  };
}

/** A trip that had no destination, given a whole route (an Explore trip, or an idea's days): its stops, and its days on the schedule */
export function withRoute(t: Trip, r: ExploreTrip, hit?: PlaceHit | null): Trip {
  const one = r.stops.length === 1;
  const total = t.dates ? daysBetween(t.dates.start, t.dates.end) : r.days;
  const scale = total / Math.max(1, r.days);
  const next: Trip = {
    ...t,
    destination: { name: hit?.name || (one ? r.stops[0].name : r.country), kind: one ? 'city' : 'country', country: r.country, countryCode: hit?.country_code || r.code || '', lat: hit?.lat ?? r.stops[0].lat ?? undefined, lon: hit?.lon ?? r.stops[0].lon ?? undefined },
    plan: { option: 'explore', label: r.title, stops: r.stops.map((s) => ({ name: s.name, nights: Math.max(1, Math.round(s.nights * scale)), lat: s.lat ?? undefined, lon: s.lon ?? undefined })) },
    highlights: r.plan.map((p) => p.text.split(/[,;.]/)[0]).filter((x) => x.length < 48).slice(0, 6),
  };
  if (!t.destination && !t.occasion) next.title = r.title === r.country || r.title === r.stops[0]?.name ? titleFor(r.title, t.dates?.start) : r.title;
  const has = new Set(t.board.blocks.map((b) => b.type));
  const wanted = defaultBlocks(next).filter((b) => !has.has(b.type));
  const placed = { ...next, board: { ...t.board, blocks: [...t.board.blocks, ...wanted.map((b) => ({ ...b, id: uid() }))] } };
  return r.plan.length ? applyAll(placed, r.plan) : placed;
}
