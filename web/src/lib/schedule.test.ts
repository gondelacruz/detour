import { describe, expect, it } from 'vitest';
import { dropItem, fromDoc, journeyNodes, moveItem, partOf, slotIn, slotOf, sortItems } from './schedule';
import { DayItem, Trip } from './trips';

const base: Trip = { id: 't', title: 'Portugal', people: [], board: { theme: 'paper', blocks: [] }, createdAt: '', updatedAt: '' };
const item = (id: string, when: DayItem['when'], kind = 'sight', time?: string): DayItem => ({ id, when, kind, name: id, time });

describe('the schedule', () => {
  it('reads the server plan', () => {
    const s = fromDoc({ days: [{ id: 'd1', stop: 'Lisbon', title: 'Arrive', items: [{ id: 'i1', when: 'Sometime', kind: 'sight', name: 'Tram 28' }] }], pool: {}, stay: [], tips: [{ stop: 'Lisbon', text: 'Get a card' }], guide: { ai: [] } });
    expect(s.days[0].items[0].when).toBe('Afternoon');
    expect(s.tips).toEqual([{ stop: 'Lisbon', text: 'Get a card' }]);
  });
  it('orders a day and moves an item', () => {
    expect(sortItems([item('c', 'Evening'), item('a', 'All day'), item('b', 'Morning')]).map((i) => i.id)).toEqual(['a', 'b', 'c']);
    const days = [{ id: 'd1', stop: 'A', title: '', items: [item('x', 'Morning')] }, { id: 'd2', stop: 'A', title: '', items: [] }];
    expect(moveItem(days, 'x', 'd2').map((d) => d.items.length)).toEqual([0, 1]);
  });
  it('the journey: a spot a day, or the stops, at most eight', () => {
    expect(journeyNodes({ ...base, plan: { option: 'B', label: '', stops: [{ name: 'Lisbon', nights: 3 }, { name: 'Porto', nights: 1 }] } }).map((n) => [n.title, n.label]))
      .toEqual([['Lisbon', '3 nights'], ['Porto', '1 night']]);
    const days = Array.from({ length: 12 }, (_, i) => ({ id: `d${i}`, stop: 'Tokyo', title: '', items: [item(`travel${i}`, 'Morning', 'travel'), item(`spot${i}`, 'Afternoon')] }));
    const nodes = journeyNodes({ ...base, schedule: { days, pool: {}, stay: [], tips: [], ai: [], made: '' } });
    expect(nodes).toHaveLength(8);
    expect(nodes[0]).toMatchObject({ label: 'Day 1', title: 'spot0' });
    expect(nodes[7]).toMatchObject({ label: 'Day 12', title: 'spot11' });
  });
  it('the day editor: slots, and dragging between them', () => {
    expect(slotOf(item('a', 'Evening', 'food'))).toBe('Dinner');
    expect(slotOf(item('a', 'Evening'))).toBe('Night');
    expect(slotOf(item('a', 'Late afternoon'))).toBe('Afternoon');
    const day = [item('b', 'Breakfast', 'food'), item('m', 'Morning'), item('l', 'Lunch', 'food'), item('p', 'Afternoon', 'sight', '15:00'), item('q', 'Late afternoon')];
    // an afternoon thing dropped before lunch becomes a morning thing, after the morning one
    const moved = dropItem(day, 'p', 'Morning');
    expect(moved.map((i) => i.id)).toEqual(['b', 'm', 'p', 'l', 'q']);
    expect(moved.find((i) => i.id === 'p')).toMatchObject({ when: 'Morning', time: undefined });
    expect(moved.find((i) => i.id === 'q')?.when).toBe('Afternoon');
    expect(dropItem(day, 'q', 'Morning', 'm').map((i) => i.id)).toEqual(['b', 'q', 'm', 'l', 'p']);
    expect(sortItems(dropItem(day, 'q', 'Morning', 'm')).map((i) => i.id)).toEqual(['b', 'q', 'm', 'l', 'p']);
  });
});

describe('parts of the day', () => {
  it('puts meals with their part and places to eat at its meal', () => {
    expect(partOf('Breakfast')).toBe('Morning');
    expect(partOf('Lunch')).toBe('Afternoon');
    expect(partOf('Dinner')).toBe('Night');
    expect(slotIn('Afternoon', 'food')).toBe('Lunch');
    expect(slotIn('Afternoon', 'museum')).toBe('Afternoon');
    expect(slotIn('Night')).toBe('Night');
  });
});
