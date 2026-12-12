import { describe, expect, it } from 'vitest';
import { buildMonth, nextLongWeekend } from './calendar';

const holidays = new Map([['2027-01-06', 'Epiphany'], ['2027-03-26', 'Good Friday']]);
const japan = { id: 'j', title: 'Japan in blossom', start: '2027-03-26', end: '2027-04-05', link: true };

describe('buildMonth', () => {
  it('starts on Monday and marks free stretches once', () => {
    const jan = buildMonth(2027, 0, '2026-12-12', holidays, []);
    // 1 Jan 2027 is a Friday: four empty cells first
    expect(jan.cells.slice(0, 4).every((c) => c.kind === 'empty')).toBe(true);
    const tags = jan.cells.filter((c) => c.kind === 'day' && c.free?.tag).map((c) => (c.kind === 'day' ? [c.day, c.free?.tag] : []));
    expect(tags[0]).toEqual([1, '+ Add trip']);
    expect(tags).toContainEqual([6, '+ Add']);   // the Epiphany holiday on its own
  });

  it('turns trip days into one strip per week row', () => {
    const mar = buildMonth(2027, 2, '2026-12-12', holidays, [japan]);
    const segments = mar.cells.filter((c) => c.kind === 'trip' && c.segment).map((c) => (c.kind === 'trip' ? [c.date, c.segment] : []));
    expect(segments).toEqual([
      ['2027-03-26', { length: 3, title: 'Japan in blossom', sub: '26 Mar – 5 Apr' }],
      ['2027-03-29', { length: 3, title: 'Japan in blossom', sub: 'continues' }],
    ]);
    // the holiday inside the trip is not a free day
    expect(mar.cells.some((c) => c.kind === 'day' && c.date === '2027-03-26')).toBe(false);
  });

  it('leaves past days plain', () => {
    const dec = buildMonth(2026, 11, '2026-12-12', holidays, []);
    const fifth = dec.cells.find((c) => c.kind === 'day' && c.day === 5);
    expect(fifth && fifth.kind === 'day' && fifth.past && !fifth.free).toBe(true);
  });
});

describe('nextLongWeekend', () => {
  it('bridges a Wednesday holiday with two days off', () => {
    const idea = nextLongWeekend('2026-12-12', [{ date: '2027-01-06', name: 'Epiphany' }], []);
    expect(idea?.days).toBe(5);
    expect(idea?.daysOff).toEqual(['2027-01-07', '2027-01-08']);
    expect(idea?.text).toBe('Epiphany is Wed 6 Jan. Take Thu 7 and Fri 8 off and get 5 days.');
  });

  it('skips holidays inside a trip and plain Fridays', () => {
    expect(nextLongWeekend('2026-12-12', [{ date: '2027-03-26', name: 'Good Friday' }], [])).toBeNull();
  });
});
