import { describe, expect, it } from 'vitest';
import { arrivalOf, datePairs, groupPlan, pickPairs, samplePairs } from './bookDates';

describe('flexible dates', () => {
  it('exact dates are one pair', () => {
    expect(datePairs({ kind: 'dates', start: '2027-04-01', end: '2027-04-05' })).toEqual([{ depart: '2027-04-01', ret: '2027-04-05', nights: 4 }]);
  });
  it('weekends leave on Fridays in the months picked', () => {
    const p = datePairs({ kind: 'weekends', months: ['2027-04'] }, [], '2027-01-10');
    expect(p.map((x) => x.depart)).toEqual(['2027-04-02', '2027-04-09', '2027-04-16', '2027-04-23', '2027-04-30']);
    expect(p.every((x) => x.nights === 2)).toBe(true);
  });
  it('any dates: the length asked, up to two nights more, inside the window', () => {
    const p = datePairs({ kind: 'any', len: 'week', months: ['2027-05'] }, [], '2027-01-10');
    expect(new Set(p.map((x) => x.nights))).toEqual(new Set([7, 8, 9]));
    expect(p[0].depart).toBe('2027-05-01');
    expect(p[p.length - 1].depart).toBe('2027-05-31');
  });
  it('holidays are their long weekends', () => {
    expect(datePairs({ kind: 'holidays' }, [{ start: '2027-02-05', end: '2027-02-08', name: 'x' }], '2027-01-10')).toEqual([{ depart: '2027-02-05', ret: '2027-02-08', nights: 3 }]);
  });
  it('a sample spreads over the list and skips what was checked', () => {
    const pairs = Array.from({ length: 10 }, (_, i) => ({ depart: `2027-04-${String(i + 1).padStart(2, '0')}`, ret: 'x', nights: 3 }));
    const first = samplePairs(pairs, 3);
    expect(first.map((p) => p.depart)).toEqual(['2027-04-01', '2027-04-06', '2027-04-10']);
    expect(samplePairs(pairs, 3, first).some((p) => first.includes(p))).toBe(false);
  });
  it('best is the cheapest close to the length asked', () => {
    const r = [{ price: 100, nights: 9 }, { price: 140, nights: 4 }, { price: null, nights: 3 }];
    expect(pickPairs(r, 3)).toEqual({ cheapest: r[0], best: r[1] });
  });
});

describe('group flights', () => {
  const d = '2027-04-01';
  it('everyone lands within a day; best trades price for landing closer', () => {
    const a = [{ price: 100, arrival: arrivalOf(d, 600) }, { price: 130, arrival: arrivalOf(d, 1200) }];
    const b = [{ price: 90, arrival: arrivalOf(d, 1210) }];
    const p = groupPlan([a, b]);
    expect(p.cheapest!.picks).toEqual([0, 0]);
    expect(p.cheapest!.total).toBe(190);
    expect(p.best!.picks).toEqual([1, 0]);
  });
  it('nobody together: nothing', () => {
    expect(groupPlan([[{ price: 1, arrival: arrivalOf(d, 0) }], [{ price: 1, arrival: arrivalOf(d, 3000) }]])).toEqual({ cheapest: null, best: null });
  });
});
