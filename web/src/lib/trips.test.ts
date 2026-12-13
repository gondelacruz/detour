import { describe, expect, it } from 'vitest';
import { defaultBlocks, mergeTrips, Trip } from './trips';

const base = (id: string, updatedAt: string, title = id): Trip => ({
  id, title, people: [], board: { theme: 'paper', blocks: [] }, createdAt: '2026-01-01T00:00:00Z', updatedAt,
});

describe('mergeTrips', () => {
  it('keeps the newer copy of each trip and both sides\' new trips', () => {
    const merged = mergeTrips([base('a', '2026-02-02', 'phone'), base('b', '2026-01-05')], [base('a', '2026-02-01', 'laptop'), base('c', '2026-01-03')]);
    expect(merged.map((t) => t.id).sort()).toEqual(['a', 'b', 'c']);
    expect(merged.find((t) => t.id === 'a')?.title).toBe('phone');
  });
});

describe('defaultBlocks', () => {
  it('reads as a story: a route for several stops, and nothing that needs a place or dates without them', () => {
    const blocks = defaultBlocks({ people: [{ id: 'me', name: 'You', me: true }], plan: { option: 'B', label: '', stops: [{ name: 'Tokyo', nights: 4 }, { name: 'Kyoto', nights: 3 }] } });
    expect(blocks.map((b) => b.type)).toEqual(['hero', 'note', 'highlights', 'route', 'budget', 'people']);
  });
  it('with a place and dates, counts down first and ends with the journey', () => {
    const blocks = defaultBlocks({ people: [], destination: { name: 'Lisbon', kind: 'city', country: 'Portugal' }, dates: { start: '2027-01-01', end: '2027-01-05', flexible: false } });
    expect(blocks.map((b) => b.type)).toEqual(['hero', 'countdown', 'note', 'highlights', 'places', 'photos', 'budget', 'people', 'days']);
    expect(blocks.find((b) => b.type === 'budget')?.size).toBe('half');
  });
});
