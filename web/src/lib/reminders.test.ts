import { describe, expect, it } from 'vitest';
import { dueReminders, reminderStore, remindersOf } from './reminders';
import { Trip } from './trips';

const trip: Trip = {
  id: 'sp', title: 'Spain', createdAt: '', updatedAt: '', board: { theme: 'paper', blocks: [] },
  people: [{ id: 'me', name: 'You', me: true, from: 'London' }],
  destination: { name: 'Spain', kind: 'country', country: 'Spain' }, dates: { start: '2030-04-10', end: '2030-04-14', flexible: false },
  bookings: [
    { id: 'f', kind: 'flight', title: 'BA', legs: [
      { dir: 'out', date: '2030-04-10', flightNo: 'BA460', fromName: 'London', toName: 'Madrid', dep: '07:30' },
      { dir: 'out', date: '2030-04-10', flightNo: 'IB1', fromName: 'Madrid', toName: 'Seville', dep: '13:00' },
      { dir: 'back', date: '2030-04-14', flightNo: 'BA461', dep: '18:00' }] },
    { id: 's', kind: 'stay', title: 'Hotel Urban', date: '2030-04-10', until: '2030-04-12', address: 'Carrera de San Jerónimo 34', code: 'HU4471' },
    { id: 't', kind: 'other', title: 'Prado tickets', date: '2030-04-11', time: '10:00', code: 'PR-2231' },
  ],
  ai: { advice: { at: '', basis: '', picks: [], tips: [{ kind: 'booking', title: 'Alhambra tickets', text: 'Book now.' }, { kind: 'food', title: 'Eat late', text: '' }] } },
};

describe('reminders', () => {
  const list = remindersOf(trip, 'GB', new Date(2030, 2, 1, 12));
  const byKind = (k: string) => list.filter((r) => r.kind === k);

  it('checks in once each way, 24 hours before', () => {
    const c = byKind('checkin');
    expect(c.map((r) => r.title)).toEqual(['Check in for BA460', 'Check in for BA461']);
    expect(new Date(c[0].at).getTime()).toBe(new Date(2030, 3, 9, 7, 30).getTime());
  });

  it('covers the hotel, the tickets, packing and booking ahead', () => {
    expect(byKind('stay')[0].text).toContain('Carrera de San Jerónimo 34');
    expect(byKind('tickets')[0].title).toBe('Tomorrow: Prado tickets at 10:00');
    expect(new Date(byKind('pack')[0].at).getTime()).toBe(new Date(2030, 3, 8, 18).getTime());
    expect(byKind('book').map((r) => r.title)).toEqual(['Book ahead: Alhambra tickets']);
    expect(list.map((r) => r.at)).toEqual([...list.map((r) => r.at)].sort());
  });

  it('is due from its time until the day it is about', () => {
    expect(dueReminders(list, new Date(2030, 2, 1, 12))).toEqual([]);
    const day = new Date(2030, 3, 10, 9, 15);
    const due = dueReminders(remindersOf(trip, 'GB', day), day).map((r) => r.kind);
    expect(due).toContain('stay');
    expect(due).toContain('checkin');
    expect(due).not.toContain('tickets');
  });

  it('keeps the next two months for the server', () => {
    const store = reminderStore(list, true, new Date(2030, 0, 1));
    expect(store.list).toEqual([]);
    expect(reminderStore(list, false, new Date(2030, 2, 1)).list.length).toBe(list.length);
  });

  it('none for a trip that is over', () => {
    expect(remindersOf(trip, 'GB', new Date(2030, 4, 1))).toEqual([]);
  });
});
