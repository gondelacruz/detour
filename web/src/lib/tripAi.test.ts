import { describe, expect, it } from 'vitest';
import { retitle, titleFor } from './tripAi';
import type { Day } from './trips';

const day = (over: Partial<Day> = {}): Day => ({ id: 'd', stop: 'Madrid', title: 'Prado', items: [{ id: 'a', when: 'Morning', kind: 'museum', name: 'Prado Museum' }], ...over });

describe('day titles after the AI', () => {
  it('names a day after its main plans', () => {
    expect(titleFor(day({ items: [{ id: 'a', when: 'Morning', kind: 'museum', name: 'Prado Museum' }, { id: 'l', when: 'Lunch', kind: 'food', name: 'Casa Lucio' }, { id: 'b', when: 'Afternoon', kind: 'walk', name: 'Retiro Park' }] })))
      .toBe('Prado Museum and Retiro Park');
    expect(titleFor(day({ items: [] }))).toBe('Free day in Madrid');
    expect(titleFor(day({ stop: 'Toledo', items: [{ id: 'c', when: 'Morning', kind: 'sight', name: 'Toledo Cathedral' }] }), true)).toBe('Toledo: Toledo Cathedral');
  });
  it('renames only the days that changed, and keeps a title the AI gave', () => {
    const before = [day(), day({ id: 'e', title: 'Old' })];
    const after = [day(), day({ id: 'e', title: 'Old', items: [{ id: 'x', when: 'Morning', kind: 'sight', name: 'Royal Palace' }] })];
    expect(retitle(before, after).map((d) => d.title)).toEqual(['Prado', 'Royal Palace']);
    const named = [day(), { ...after[1], title: 'Palace morning' }];
    expect(retitle(before, named)[1].title).toBe('Palace morning');
  });
});
