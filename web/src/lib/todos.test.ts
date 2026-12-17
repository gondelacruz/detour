import { describe, expect, it } from 'vitest';
import { dropTodo, tickTodo, todosOf } from './todos';
import type { Trip } from './trips';

const base = (over: Partial<Trip> = {}): Trip => ({
  id: 't', title: 'Spain', people: [{ id: 'a', name: 'You', me: true }, { id: 'b', name: 'Maya' }], board: { theme: 'paper', blocks: [] },
  createdAt: '2026-01-01', updatedAt: '2026-01-01', destination: { name: 'Spain', kind: 'country', country: 'Spain' },
  plan: { option: 'B', label: '', stops: [{ name: 'Madrid', nights: 2 }, { name: 'Granada', nights: 2 }] }, ...over,
});

describe('the to do list', () => {
  it('suggests what is left, open first', () => {
    const l = todosOf(base(), 'United Kingdom');
    expect(l.map((x) => x.text)).toEqual(['Decide when to go', 'Book flights', 'Book where to stay in Madrid', 'Book where to stay in Granada', 'Check visas and passports']);
  });
  it('sees what is done', () => {
    const t = base({ dates: { start: '2027-03-01', end: '2027-03-05', flexible: false },
      bookings: [{ id: 'f', kind: 'flight', title: 'BA' }, { id: 's', kind: 'stay', title: 'Hotel in Granada' }] });
    const l = todosOf(t, 'Spain');
    expect(l.filter((x) => !x.done).map((x) => x.key)).toEqual(['stay:madrid']);
    expect(l.find((x) => x.key === 'flights')!.seen).toBe(true);
    expect(l.some((x) => x.kind === 'visa')).toBe(false);
  });
  it('places from another itinerary need a time until they are on a day', () => {
    const t = base({ places: [{ id: 'p1', name: 'Alhambra', stop: 'Granada', source: 'typed', toSchedule: true, addedAt: '' }] });
    expect(todosOf(t).find((x) => x.kind === 'visit')).toMatchObject({ text: 'Find a time to visit Alhambra', done: false, placeId: 'p1' });
    const on = { ...t, schedule: { days: [{ id: 'd', stop: 'Granada', title: '', items: [{ id: 'i', when: 'Morning' as const, kind: 'sight', name: 'Alhambra', placeId: 'p1' }] }], pool: {}, stay: [], tips: [], ai: [], made: '' } };
    expect(todosOf(on).find((x) => x.kind === 'visit')!.done).toBe(true);
  });
  it('ticks and takes away', () => {
    let t = base({ todos: [{ id: 'x', text: 'Buy a plug adapter', at: '' }] });
    const visa = todosOf(t, 'France').find((x) => x.kind === 'visa')!;
    t = tickTodo(t, visa);
    expect(todosOf(t, 'France').find((x) => x.kind === 'visa')!.done).toBe(true);
    t = dropTodo(t, todosOf(t, 'France').find((x) => x.kind === 'flights')!);
    expect(todosOf(t, 'France').some((x) => x.kind === 'flights')).toBe(false);
    t = tickTodo(t, todosOf(t).find((x) => x.kind === 'own')!);
    expect(t.todos![0].done).toBe(true);
  });
  it('asks flights only of those who do not live there', () => {
    const t = base({ people: [{ id: 'a', name: 'You', me: true, from: 'London' }, { id: 'b', name: 'Maya', from: 'Madrid, Spain' }] });
    expect(todosOf(t).find((x) => x.kind === 'flights')!.sub).toBe('For you');
    const both = base({ people: [{ id: 'a', name: 'You', me: true, from: 'Madrid' }, { id: 'b', name: 'Maya', from: 'Granada' }] });
    expect(todosOf(both).some((x) => x.kind === 'flights')).toBe(false);
    const booked = { ...t, bookings: [{ id: 'f', kind: 'flight' as const, title: 'BA', who: ['a'] }] };
    expect(todosOf(booked).find((x) => x.kind === 'flights')!.done).toBe(true);
  });
});
