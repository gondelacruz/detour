import { describe, expect, it } from 'vitest';
import { routeOfIdea } from './destination';

describe('an idea as a route', () => {
  it('turns written days into stops with nights, in order', () => {
    const r = routeOfIdea({ place: 'Portugal', country: 'Portugal', kind: 'country', why: 'Warm', tags: [], days: [
      { days: '1-2', place: 'Lisbon', text: 'Alfama' }, { days: '3', place: 'Sintra', text: 'Pena' }, { days: '4-5', place: 'Porto', text: 'Ribeira' }] })!;
    expect(r.stops.map((s) => [s.name, s.nights])).toEqual([['Lisbon', 2], ['Sintra', 1], ['Porto', 1]]);
    expect(r.days).toBe(4);
    expect(r.plan[0].days).toBe('1–2');
  });
  it('keeps an Explore trip as it is, and has nothing without days', () => {
    const route = { id: 'x', title: 'T', country: 'Spain', code: 'ES', themes: [], best: [], summary: '', stops: [{ name: 'Seville', nights: 3, lat: null, lon: null }], plan: [], days: 3, day_each: null, total_each: null };
    expect(routeOfIdea({ place: 'Seville', country: 'Spain', kind: 'city', why: '', tags: [], route })).toBe(route);
    expect(routeOfIdea({ place: 'Seville', country: 'Spain', kind: 'city', why: '', tags: [] })).toBeNull();
  });
});
