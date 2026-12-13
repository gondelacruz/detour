import { CityInfo, CountryInfo, PlaceHit } from './api';
import { daysBetween } from './dates';
import { dailyCostOf, PlanOption, splitNights, titleFor } from './plan';
import { Block, BlockType, defaultBlocks, Trip, uid } from './trips';

/** A trip that had no destination, given one: the plan, costs and highlights, a proper name, and the board blocks that need a place. */
export function withDestination(t: Trip, hit: PlaceHit, how: { city: CityInfo | null } | { option: PlanOption; info: CountryInfo }): Trip {
  const named = !t.destination;          // the name was the shortlist's ("Lisbon or Porto?"): now it is the place's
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
