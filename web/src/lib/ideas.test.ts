import { describe, expect, it } from 'vitest';
import { ideaFromExplore, isIdea } from './ideas';

const liked = {
  id: 'x1', title: 'Slow Lisbon and Sintra', country: 'Portugal', code: 'PT', themes: ['city'], best: [4, 5], summary: 'Tiles.',
  stops: [{ name: 'Lisbon', nights: 2, lat: 38.7, lon: -9.1 }, { name: 'Sintra', nights: 1, lat: 38.8, lon: -9.4 }],
  plan: [{ days: '1', place: 'Lisbon', text: 'Alfama at dawn. Lunch in Baixa.' }, { days: '2–4', place: 'Sintra', text: 'Pena Palace. Cabo da Roca.' }],
  days: 4, day_each: 90, total_each: 270,
};

describe('a liked trip becomes an idea', () => {
  it('has its route, its days, the months it is best in, and no dates', () => {
    const t = ideaFromExplore(liked, { id: 'me', name: 'You', me: true });
    expect(isIdea(t)).toBe(true);
    expect(t.destination).toMatchObject({ name: 'Portugal', kind: 'country', countryCode: 'PT' });
    expect(t.plan!.stops.map((s) => s.name)).toEqual(['Lisbon', 'Sintra']);
    expect(t.schedule!.days.map((d) => d.items.length)).toEqual([2, 1, 1, 0]);
    expect(t.dateLimits!.months).toEqual(['Apr', 'May']);
    expect(t.board.blocks.length).toBeGreaterThan(3);
  });
});
