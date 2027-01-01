import { describe, expect, it } from 'vitest';
import { cleanVisas, untilText, validOn, visaFor, visaLine } from './visas';

describe('held visas', () => {
  const schengen = { zone: 'Schengen', until: '2028-12' };
  it('covers the Schengen area until its last month', () => {
    expect(visaFor([schengen], 'ES', '2027-05-01')).toEqual(schengen);
    expect(visaFor([schengen], 'it', '2028-12-30')).toEqual(schengen);
    expect(visaFor([schengen], 'ES', '2029-01-01')).toBeNull();
    expect(visaFor([schengen], 'GB', '2027-05-01')).toBeNull();
  });
  it('covers the one country of a country visa', () => {
    expect(visaFor([{ zone: 'United States' }], 'US')).toBeTruthy();
    expect(visaFor([{ zone: 'United States' }], 'CA')).toBeNull();
  });
  it('reads and cleans', () => {
    expect(visaLine(schengen)).toBe('Schengen visa until Dec 2028');
    expect(untilText({ zone: 'Japan' })).toBe('');
    expect(validOn({ zone: 'Japan', until: '2020-01' })).toBe(false);
    expect(cleanVisas([schengen, { zone: 'schengen' }, { zone: '' }, { zone: 'Japan', until: 'soon' }, 3])).toEqual([schengen, { zone: 'Japan' }]);
  });
});
