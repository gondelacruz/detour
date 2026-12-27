import { describe, expect, it } from 'vitest';
import { AiPick, Trip } from './trips';
import { daysOfTrip } from './applyPlan';
import { bestDay, boardItems, boardTags, boardThings, dayOfThing, filterThings, hasPick, hideThing, likedFor, pickToDay, pickToPlaces, removeThings, thingOffDays, thingToDay } from './vision';

const base = (id: string, extra: Partial<Trip>): Trip => ({ id, title: id, createdAt: '', updatedAt: '', board: { theme: 'paper', blocks: [] }, people: [{ id: 'me', name: 'You', me: true }], ...extra });
const trip = base('sp', {
  destination: { name: 'Spain', kind: 'country', country: 'Spain' },
  plan: { option: 'A', label: '', stops: [{ name: 'Madrid', nights: 2 }, { name: 'Granada', nights: 2 }] },
  schedule: { pool: {}, stay: [], tips: [], ai: [], made: '', days: [{ id: 'a', stop: 'Madrid', title: 'Museums', items: [] }, { id: 'b', stop: 'Granada', title: 'Alhambra', items: [] }] },
});

describe('the vision board', () => {
  it('finds the ideas liked on Explore for the same place only', () => {
    const spain = base('i1', { explore: { id: 'x' } as Trip['explore'], destination: { name: 'Spain', kind: 'country', country: 'Spain' } });
    const kenya = base('i2', { explore: { id: 'y' } as Trip['explore'], destination: { name: 'Kenya', kind: 'country', country: 'Kenya' } });
    const notLiked = base('i3', { destination: { name: 'Spain', kind: 'country', country: 'Spain' } });
    expect(likedFor([trip, spain, kenya, notLiked], trip).map((t) => t.id)).toEqual(['i1']);
  });

  it('puts a pick on a day or in places, and knows it did', () => {
    const pick: AiPick = { name: 'Cava Baja tapas', place: 'Madrid', kind: 'food', part: 'Night', why: '' };
    expect(hasPick(trip, pick)).toBeNull();
    const onDay = pickToDay(trip, pick, 0);
    expect(onDay.schedule!.days[0].items.map((x) => x.name)).toContain('Cava Baja tapas');
    expect(hasPick(onDay, pick)).toBe('day');
    expect(hasPick(pickToPlaces(trip, pick), pick)).toBe('places');
  });
});

describe('the Vision board', () => {
  const mk = (over: Partial<Trip>): Trip => ({ id: 'x', title: 'T', people: [], createdAt: '2030-01-01', updatedAt: '2030-01-01', ...over } as Trip);
  const trip = mk({ id: 't', destination: { name: 'Spain', kind: 'country', country: 'Spain' } as Trip['destination'], dates: { start: '2030-04-10', end: '2030-04-13', flexible: false },
    plan: { stops: [{ name: 'Madrid', nights: 2 }, { name: 'Granada', nights: 1 }] } as Trip['plan'],
    places: [
      { id: 'a', name: 'Templo de Debod', stop: 'Madrid', kind: 'view', source: 'link', link: 'https://www.tiktok.com/@x/video/1', addedAt: '' },
      { id: 'b', name: 'Mercado de San Miguel', stop: 'Madrid', kind: 'market', source: 'link', via: 'TikTok · @madridfood', addedAt: '' },
      { id: 'c', name: 'Calle de la Cava Baja', stop: 'Madrid', kind: 'food', source: 'typed', via: 'From “Madrid by night” on Explore', addedAt: '' },
      { id: 'd', name: 'Prado Museum', stop: 'Madrid', kind: 'museum', source: 'guide', addedAt: '' },
    ] });
  const idea = mk({ id: 'i', title: 'Andalusia', explore: {} as Trip['explore'], destination: { name: 'Spain', kind: 'country', country: 'Spain' } as Trip['destination'],
    schedule: { days: [{ id: 'd1', stop: 'Granada', title: 'Alhambra day', items: [{ id: 'x1', when: 'Morning', kind: 'sight', name: 'Alhambra' }, { id: 'x2', when: 'Morning', kind: 'travel', name: 'Train' }] }] } as unknown as Trip['schedule'] });

  it('holds every place of the trip (shared, from Explore, typed in) and what liked ideas do there', () => {
    const things = boardThings(trip, [trip, idea]);
    expect(things.map((x) => x.name)).toEqual(['Templo de Debod', 'Mercado de San Miguel', 'Calle de la Cava Baja', 'Prado Museum', 'Alhambra']);
    expect(things.map((x) => x.from)).toEqual(['TikTok', 'TikTok', 'Madrid by night', 'City guide', 'Andalusia']);
    expect(boardThings(hideThing(trip, things[0]), [idea]).map((x) => x.name)).not.toContain('Templo de Debod');
  });

  it('puts a thing on a day at its time, once', () => {
    const [debod] = boardThings(trip, []);
    let t = thingToDay(trip, debod, 1, 'Night');
    t = thingToDay(t, debod, 1);
    const day = t.schedule!.days[1];
    expect(day.items.filter((x) => x.name === 'Templo de Debod').map((x) => x.when)).toEqual(['Night']);
    expect(dayOfThing(t, debod)).toBe(1);
  });

  it('without the AI, picks the emptiest day in its own city', () => {
    const things = boardThings(trip, [idea]);
    const alhambra = things.find((x) => x.name === 'Alhambra')!;
    const days = daysOfTrip(trip);
    expect(days[bestDay(trip, alhambra)].stop).toBe('Granada');
  });

  it('tags what is on the board, and filters by them', () => {
    const things = boardThings(trip, [trip, idea]);
    const tags = boardTags(trip, things);
    const label = (g: string) => tags.filter((t) => t.group === g).map((t) => `${t.label} ${t.n}`);
    expect(label('type')).toEqual(['Attractions 3', 'Shops & markets 1', 'Food 1']);
    expect(label('where')).toEqual(['Madrid 4', 'Granada 1']);
    expect(label('from')).toEqual(['TikTok 2', 'Explore 2', 'Added here 1']);
    const food = tags.find((t) => t.label === 'Food')!, granada = tags.find((t) => t.label === 'Granada')!, attractions = tags.find((t) => t.label === 'Attractions')!;
    expect(filterThings(trip, things, [food]).map((x) => x.name)).toEqual(['Calle de la Cava Baja']);
    expect(filterThings(trip, things, [food, attractions]).map((x) => x.name)).toEqual(['Templo de Debod', 'Calle de la Cava Baja', 'Prado Museum', 'Alhambra']);
    expect(filterThings(trip, things, [attractions, granada]).map((x) => x.name)).toEqual(['Alhambra']);
  });

  it('moves a thing from one day to another', () => {
    const [debod] = boardThings(trip, []);
    const t = thingToDay(thingOffDays(thingToDay(trip, debod, 0), debod), debod, 2);
    expect(dayOfThing(t, debod)).toBe(2);
    expect(t.schedule!.days.flatMap((d) => d.items).filter((x) => x.name === 'Templo de Debod')).toHaveLength(1);
  });

  it('shows what came together from Explore as one card, and takes things off', () => {
    const more = { ...trip, places: [...trip.places!, { id: 'e', name: 'Casa Lucio', stop: 'Madrid', kind: 'food', source: 'typed' as const, via: 'From “Madrid by night” on Explore', addedAt: '' }] };
    const items = boardItems(boardThings(more, [idea]));
    const groups = items.flatMap((i) => ('group' in i ? [i.group] : []));
    expect(groups.map((g) => [g.title, g.things.map((x) => x.name)])).toEqual([['Madrid by night', ['Calle de la Cava Baja', 'Casa Lucio']]]);
    expect(items.filter((i) => 'thing' in i)).toHaveLength(4);
    const left = removeThings(more, groups[0].things.concat(boardThings(more, [idea]).filter((x) => x.name === 'Alhambra')));
    expect(left.places!.map((p) => p.name)).toEqual(['Templo de Debod', 'Mercado de San Miguel', 'Prado Museum']);
    expect(boardThings(left, [idea]).map((x) => x.name)).not.toContain('Alhambra');
  });
});
