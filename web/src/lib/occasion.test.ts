import { describe, expect, it } from 'vitest';
import { occasionOfHolidays, occasionSaid, occasionTitle } from './occasion';

describe('occasions', () => {
  it('finds one in what was said', () => {
    expect(occasionSaid(['Sun and beaches', 'It is for Eid'])).toBe('Eid');
    expect(occasionSaid(["for Sara's birthday"])).toBe("Sara's birthday");
    expect(occasionSaid(['my bday!'])).toBe('Birthday');
    expect(occasionSaid(['Big city energy'])).toBeNull();
  });
  it('finds one in the holidays of the dates', () => {
    expect(occasionOfHolidays(['Arafat Day', 'Eid al-Adha Holiday'])).toBe('Eid');
    expect(occasionOfHolidays(['Commemoration Day'])).toBeNull();
  });
  it('names the trip', () => {
    expect(occasionTitle('Eid', ['Josemaria'])).toBe('Eid with Josemaria');
    expect(occasionTitle('Eid', ['Josemaria Lopez', 'Ana'])).toBe('Eid with Josemaria and Ana');
    expect(occasionTitle('Christmas', ['A', 'B', 'C', 'D'])).toBe('Christmas with A and 3 others');
    expect(occasionTitle('Eid', [])).toBe('Eid trip');
    expect(occasionTitle('Honeymoon', [])).toBe('Honeymoon');
  });
});
