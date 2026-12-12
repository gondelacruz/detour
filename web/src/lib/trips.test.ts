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
  it('adds a route for several stops, and days only with dates', () => {
    const blocks = defaultBlocks({ people: [{ id: 'me', name: 'You', me: true }], plan: { option: 'B', label: '', stops: [{ name: 'Tokyo', nights: 4 }, { name: 'Kyoto', nights: 3 }] } });
    expect(blocks.map((b) => b.type)).toEqual(['hero', 'route', 'highlights', 'budget', 'note']);
  });
});
