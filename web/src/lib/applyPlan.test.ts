import { describe, expect, it } from 'vitest';
import { activities, addToDay, addToPlaces, applyAll, daysIn, entryFor, itemsFor, replaceDay } from './applyPlan';
import { Trip } from './trips';

const trip: Trip = {
  id: 't', title: 'Lisbon', people: [], board: { theme: 'paper', blocks: [] }, createdAt: '', updatedAt: '',
  destination: { name: 'Lisbon', country: 'Portugal' } as Trip['destination'],
  dates: { start: '2027-04-01', end: '2027-04-03', flexible: false },
  plan: { option: 'A', label: '', stops: [{ name: 'Lisbon', nights: 2 }] },
};
const plan = [
  { days: '1', place: 'Lisbon', text: 'Walk the Alfama at dawn. Lunch in Baixa. Sunset at Graça.' },
  { days: '2–3', place: 'Sintra', text: 'Pena Palace. Quinta da Regaleira; Cabo da Roca. Seafood in Cascais.' },
];

describe('using an Explore itinerary on a trip', () => {
  it('reads the days and the things to do', () => {
    expect(daysIn(plan[1])).toEqual([2, 3]);
    expect(daysIn({ days: '4', place: '', text: '' })).toEqual([4]);
    expect(activities(plan[0].text)).toEqual(['Walk the Alfama at dawn', 'Lunch in Baixa', 'Sunset at Graça']);
    expect(entryFor(plan, 3)).toBe(plan[1]);
  });
  it('shares a range of days out between them, through the day', () => {
    expect(itemsFor(plan[1], 2).map((i) => i.name)).toEqual(['Pena Palace', 'Quinta da Regaleira']);
    expect(itemsFor(plan[1], 3).map((i) => i.name)).toEqual(['Cabo da Roca', 'Seafood in Cascais']);
    expect(itemsFor(plan[0]).map((i) => i.when)).toEqual(['Morning', 'Afternoon', 'Late afternoon']);
  });
  it('the whole itinerary fills each day, keeping the trip’s stops', () => {
    const t = applyAll(trip, plan);
    expect(t.schedule!.days).toHaveLength(3);
    expect(t.schedule!.days.map((d) => d.items.length)).toEqual([3, 2, 2]);
    expect(t.schedule!.days[1].stop).toBe('Lisbon');
  });
  it('one day replaces a day, adds to one, or goes to the places', () => {
    const full = applyAll(trip, plan);
    const replaced = replaceDay(full, plan[1], 0, 2);
    expect(replaced.schedule!.days[0].items.map((i) => i.name)).toEqual(['Pena Palace', 'Quinta da Regaleira']);
    expect(replaceDay(full, plan[1], 0, 3).schedule!.days[0].title).toBe('Cabo da Roca');
    const added = addToDay(full, plan[1], 0, 2);
    expect(added.schedule!.days[0].items).toHaveLength(5);
    expect(addToDay(added, plan[1], 0, 2).schedule!.days[0].items).toHaveLength(5);
    const kept = addToPlaces(trip, plan[0], 'Slow Lisbon');
    expect(kept.places!.map((p) => p.name)).toEqual(['Walk the Alfama at dawn', 'Lunch in Baixa', 'Sunset at Graça']);
    expect(kept.places![0].stop).toBe('Lisbon');
  });
});
