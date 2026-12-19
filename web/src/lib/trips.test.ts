import { describe, expect, it } from 'vitest';
import { defaultBlocks, mergeTrips, Trip, withNewBlocks } from './trips';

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
    expect(blocks.map((b) => b.type)).toEqual(['hero', 'note', 'daystrip', 'highlights', 'eat', 'stay', 'route', 'budget', 'people', 'packing']);
  });
  it('with a place and dates, opens on the journey, then counts down', () => {
    const blocks = defaultBlocks({ people: [], destination: { name: 'Lisbon', kind: 'city', country: 'Portugal' }, dates: { start: '2027-01-01', end: '2027-01-05', flexible: false } });
    expect(blocks.map((b) => b.type)).toEqual(['hero', 'days', 'countdown', 'postcard', 'note', 'daystrip', 'highlights', 'weather', 'facts', 'places', 'eat', 'photos', 'stay', 'budget', 'people', 'packing']);
    expect(blocks.find((b) => b.type === 'budget')?.size).toBe('half');
  });
});

describe('older vision boards', () => {
  it('get the picture cards once, each after the card it follows on a new board', () => {
    const t = { id: 'o', title: 'Spain', people: [], createdAt: '', updatedAt: '', destination: { name: 'Spain', kind: 'country' as const, country: 'Spain' },
      dates: { start: '2030-04-01', end: '2030-04-05', flexible: false },
      board: { theme: 'paper' as const, blocks: ['hero', 'days', 'countdown', 'note', 'highlights', 'budget'].map((type, i) => ({ id: `b${i}`, type: type as never, size: 'full' as const })) } };
    const up = withNewBlocks(t as never);
    const types = up.board.blocks.map((b) => b.type);
    expect(types.slice(0, 5)).toEqual(['hero', 'days', 'countdown', 'postcard', 'note']);
    expect(types).toContain('packing');
    expect(up.board.v).toBe(2);
    // The group removes the postcard: it does not come back
    const removed = { ...up, board: { ...up.board, blocks: up.board.blocks.filter((b) => b.type !== 'postcard') } };
    expect(withNewBlocks(removed).board.blocks.map((b) => b.type)).not.toContain('postcard');
  });
});
