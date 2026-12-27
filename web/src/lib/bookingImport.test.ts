import { describe, expect, it } from 'vitest';
import { alreadyIn, toBooking, whoOf } from './bookingImport';
import { Trip } from './trips';

const trip: Trip = {
  id: 't', title: 'Thailand', createdAt: '', updatedAt: '', board: { theme: 'paper', blocks: [] },
  people: [{ id: 'me', name: 'Ana', me: true }, { id: 'o', name: 'Omar' }, { id: 's', name: 'Sara' }],
  destination: { name: 'Thailand', kind: 'country', country: 'Thailand' }, dates: { start: '2027-03-04', end: '2027-03-18', flexible: false },
  plan: { option: 'A', label: '', stops: [{ name: 'Bangkok', nights: 4 }, { name: 'Chiang Mai', nights: 9 }] },
};

describe('reading a confirmation into the trip', () => {
  it('matches names on the ticket to the people going', () => {
    expect(whoOf(['ANA RUIZ', 'Omar Haddad'], trip.people, 'flight')).toEqual(['me', 'o']);
    expect(whoOf(['Omar Haddad', 'J SMITH'], trip.people, 'stay')).toEqual(['o', 'me']);   // a stranger is you
    expect(whoOf(['Mr John Smith'], trip.people, 'flight')).toEqual(['me']);           // one stranger on a flight: you
    expect(whoOf([], trip.people, 'stay')).toEqual(['me', 'o', 's']);                   // a stay with no names: everyone
  });
  it('makes a return flight with its legs, and a stay in the trip\'s own city', () => {
    const fl = toBooking({ kind: 'flight', title: 'Emirates', code: 'X7K2PQ', price: 1240.5, currency: 'EUR', who: ['Ana'],
      legs: [{ dir: 'out', date: '2027-03-04', flightNo: 'EK 142', from: 'MAD', to: 'DXB', dep: '14:35' }, { dir: 'back', date: '2027-03-18', flightNo: 'EK 373', dep: '09:10' }] }, trip);
    expect(fl.flightNo).toBe('EK 142');
    expect(fl.date).toBe('2027-03-04');
    expect(fl.until).toBe('2027-03-18');
    expect(fl.time).toBe('14:35');
    expect(fl.back).toEqual({ date: '2027-03-18', time: '09:10', flightNo: 'EK 373' });
    expect(fl.price).toBe(1240.5);
    const st = toBooking({ kind: 'stay', title: 'Hotel Indigo', to: 'Bangkok, Thailand', date: '2027-03-04', until: '2027-03-08', price: 9800, currency: 'THB' }, trip);
    expect(st.to).toBe('Bangkok');
    expect(st.price).toBeUndefined();
    expect(st.note).toBe('Paid 9,800 THB');
    expect(alreadyIn({ ...trip, bookings: [{ ...st, id: 'x', code: undefined }] }, st)).toBe(true);
  });
});
