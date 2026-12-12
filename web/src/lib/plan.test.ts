import { describe, expect, it } from 'vitest';
import { countryOptions, splitNights, titleFor } from './plan';

describe('splitNights', () => {
  it('spends every night and gives the first stop the most', () => {
    const stops = splitNights(10, [{ name: 'Tokyo' }, { name: 'Kyoto' }, { name: 'Osaka' }]);
    expect(stops.reduce((n, s) => n + s.nights, 0)).toBe(10);
    expect(stops[0].nights).toBeGreaterThanOrEqual(stops[1].nights);
  });
  it('never has more stops than nights', () => {
    expect(splitNights(2, [{ name: 'a' }, { name: 'b' }, { name: 'c' }]).length).toBe(2);
  });
});

describe('countryOptions', () => {
  const info = { country: 'Japan', code: 'JP', cities: ['Tokyo'], dots: ['Tokyo', 'Nagoya', 'Sapporo', 'Fukuoka', 'Hiroshima'].map((name) => ({ name, lat: 0, lon: 0, curated: 0 })) };
  it('offers three ways, sized to the dates', () => {
    const opts = countryOptions(info, { start: '2027-03-26', end: '2027-04-05' });
    expect(opts.map((o) => o.id)).toEqual(['A', 'B', 'C']);
    expect(opts.every((o) => o.days === 11)).toBe(true);
    expect(opts[0].stops.reduce((n, s) => n + s.nights, 0)).toBe(10);
  });
  it('names the trip after the season', () => {
    expect(titleFor('Japan', '2027-03-26')).toBe('Japan in spring');
  });
});
