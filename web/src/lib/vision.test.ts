import { describe, expect, it } from 'vitest';
import { AiPick, Trip } from './trips';
import { hasPick, likedFor, pickToDay, pickToPlaces } from './vision';

const base = (id: string, extra: Partial<Trip>): Trip => ({ id, title: id, createdAt: '', updatedAt: '', board: { theme: 'paper', blocks: [] }, people: [{ id: 'me', name: 'You', me: true }], ...extra });
const trip = base('sp', {
  destination: { name: 'Spain', kind: 'country', country: 'Spain' },
  plan: { option: 'A', label: '', stops: [{ name: 'Madrid', nights: 2 }, { name: 'Granada', nights: 2 }] },
  schedule: { pool: {}, stay: [], tips: [], ai: [], made: '', days: [{ id: 'a', stop: 'Madrid', title: 'Museums', items: [] }, { id: 'b', stop: 'Granada', title: 'Alhambra', items: [] }] },
});

describe('the vision board', () => {
  it('finds the ideas liked on Explore for the same place only', () => {
    const spain = base('i1', { explore: { id: 'x' } as Trip['explore'], destination: { name: 'Spain', kind: 'country', country: 'Spain' } });
    const kenya = base('i2', { explore: { id: 'y' } as Trip['explore'], destination: { name: 'Kenya', kind: 'country', country: 'Kenya' } });
    const notLiked = base('i3', { destination: { name: 'Spain', kind: 'country', country: 'Spain' } });
    expect(likedFor([trip, spain, kenya, notLiked], trip).map((t) => t.id)).toEqual(['i1']);
  });

  it('puts a pick on a day or in places, and knows it did', () => {
    const pick: AiPick = { name: 'Cava Baja tapas', place: 'Madrid', kind: 'food', part: 'Night', why: '' };
    expect(hasPick(trip, pick)).toBeNull();
    const onDay = pickToDay(trip, pick, 0);
    expect(onDay.schedule!.days[0].items.map((x) => x.name)).toContain('Cava Baja tapas');
    expect(hasPick(onDay, pick)).toBe('day');
    expect(hasPick(pickToPlaces(trip, pick), pick)).toBe('places');
  });
});
