import { describe, expect, it } from 'vitest';
import { roundTrip } from '../screens/Track';

describe('fare links', () => {
  it('turns a one-way link into a round trip for everyone on the leg', () => {
    expect(roundTrip('https://www.aviasales.com/search/LON1004MAD1', '2030-04-14', 2)).toBe('https://www.aviasales.com/search/LON1004MAD14042');
    expect(roundTrip('https://www.aviasales.com/search/LON1004MAD1?marker=9', '2030-04-14')).toBe('https://www.aviasales.com/search/LON1004MAD14041?marker=9');
    expect(roundTrip('https://www.aviasales.com/search/LON1004MAD14042', '2030-04-15', 2)).toBe('https://www.aviasales.com/search/LON1004MAD15042');
    expect(roundTrip('https://www.aviasales.com/search/LON1004MAD1', null)).toBe('https://www.aviasales.com/search/LON1004MAD1');
  });
});
