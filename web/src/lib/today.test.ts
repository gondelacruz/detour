import { describe, expect, it } from 'vitest';
import { todayOf } from './today';
import { Trip } from './trips';

const trip: Trip = {
  id: 't', title: 'Spain', createdAt: '', updatedAt: '', board: { theme: 'paper', blocks: [] }, people: [{ id: 'me', name: 'You', me: true }],
  destination: { name: 'Spain', kind: 'country', country: 'Spain' }, dates: { start: '2027-04-01', end: '2027-04-04', flexible: false },
  plan: { option: 'A', label: '', stops: [{ name: 'Madrid', nights: 2 }, { name: 'Granada', nights: 1 }] },
  schedule: { pool: {}, stay: [], tips: [], ai: [], made: '', days: [
    { id: 'd1', stop: 'Madrid', title: 'Old town', items: [] },
    { id: 'd2', stop: 'Madrid', title: 'Museums', items: [
      { id: 'a', when: 'Morning', kind: 'museum', name: 'Prado' },
      { id: 'b', when: 'Lunch', kind: 'food', name: 'Mercado de San Miguel' },
      { id: 'c', when: 'Night', kind: 'sight', name: 'Flamenco show', time: '21:30' },
    ] },
    { id: 'd3', stop: 'Granada', title: 'Alhambra', items: [] }, { id: 'd4', stop: 'Granada', title: 'Home', items: [] },
  ] },
  bookings: [
    { id: 's1', kind: 'stay', title: 'Hotel Urban', to: 'Madrid', date: '2027-04-01', until: '2027-04-03' },
    { id: 's2', kind: 'stay', title: 'Alhambra Palace', to: 'Granada', date: '2027-04-03', until: '2027-04-04' },
    { id: 't1', kind: 'train', title: 'AVE Madrid → Granada', date: '2027-04-03', time: '09:05', code: 'QX81' },
    { id: 'f1', kind: 'flight', title: 'Iberia', legs: [{ dir: 'back', date: '2027-04-04', flightNo: 'IB 3170', from: 'GRX', to: 'LHR', dep: '16:40' }] },
  ],
};
const at = (h: number) => new Date(2027, 3, 2, h, 0);

describe('the trip on the day', () => {
  it('is only there from the day before to the last day', () => {
    expect(todayOf(trip, at(9), '2027-03-30')).toBeNull();
    expect(todayOf(trip, at(9), '2027-03-31')!.index).toBe(-1);
    expect(todayOf(trip, at(9), '2027-04-05')).toBeNull();
  });
  it('knows what is next by the time of day', () => {
    expect(todayOf(trip, at(9), '2027-04-02')!.next?.name).toBe('Prado');
    expect(todayOf(trip, at(13), '2027-04-02')!.next?.name).toBe('Mercado de San Miguel');
    expect(todayOf(trip, at(16), '2027-04-02')!.next?.name).toBe('Flamenco show');
    expect(todayOf(trip, at(23), '2027-04-02')!.next).toBeUndefined();
    expect(todayOf({ ...trip, doneItems: ['a'] }, at(9), '2027-04-02')!.next?.name).toBe('Mercado de San Miguel');
  });
  it('has the tickets for today and where you sleep tonight', () => {
    const d = todayOf(trip, at(8), '2027-04-03')!;
    expect(d.tickets.map((x) => x.what)).toEqual(['AVE Madrid → Granada', 'Check out', 'Check in']);
    expect(d.tonight?.title).toBe('Alhambra Palace');
    const last = todayOf(trip, at(8), '2027-04-04')!;
    expect(last.tickets.map((x) => x.what)).toEqual(['IB 3170 GRX → LHR', 'Check out']);
    expect(last.tonight).toBeUndefined();
  });
});
