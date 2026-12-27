import { describe, expect, it } from 'vitest';
import { readiness } from './readiness';
import { Trip } from './trips';

const trip: Trip = {
  id: 't', title: 'Spain', createdAt: '', updatedAt: '', board: { theme: 'paper', blocks: [] },
  people: [{ id: 'me', name: 'You', me: true, from: 'London' }, { id: 'm', name: 'Maya', from: 'Paris' }],
  destination: { name: 'Spain', kind: 'country', country: 'Spain' }, dates: { start: '2030-04-01', end: '2030-04-05', flexible: false },
  plan: { option: 'A', label: '', stops: [{ name: 'Madrid', nights: 2 }, { name: 'Granada', nights: 2 }] },
  schedule: { pool: {}, stay: [], tips: [], ai: [], made: '', days: [
    { id: 'a', stop: 'Madrid', title: 'A', items: [{ id: '1', when: 'Morning', kind: 'museum', name: 'Prado' }, { id: '2', when: 'Lunch', kind: 'food', name: 'Mercado' }] },
    { id: 'b', stop: 'Madrid', title: 'B', items: [{ id: '3', when: 'Morning', kind: 'travel', name: 'Train' }] },
  ] },
  bookings: [{ id: 's', kind: 'stay', title: 'Hotel Urban', to: 'Madrid' }, { id: 'f', kind: 'flight', title: 'BA', who: ['me'] }],
};

describe('how ready a trip is', () => {
  it('counts flights, beds, days and to dos', () => {
    const { parts, share } = readiness(trip, 'GB');
    const by = Object.fromEntries(parts.map((p) => [p.key, p]));
    expect([by.flights.done, by.flights.of]).toEqual([1, 2]);
    expect([by.stays.done, by.stays.of]).toEqual([2, 4]);
    expect(by.stays.line).toBe('No bed yet in Granada');
    expect([by.days.done, by.days.of]).toEqual([1, 5]);
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThan(1);
  });
});
