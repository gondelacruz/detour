// What kind of place a saved place is, for the Places tab's sections: from the kind the link reader or guide gave, else guessed
// from its name ("Café Central", "Museo del Prado").

export type Category = 'restaurant' | 'cafe' | 'bar' | 'sight' | 'museum' | 'nature' | 'shopping' | 'activity' | 'other';
export const CATEGORIES: { id: Category; label: string; one: string }[] = [
  { id: 'restaurant', label: 'Restaurants', one: 'Restaurant' }, { id: 'cafe', label: 'Cafés', one: 'Café' }, { id: 'bar', label: 'Bars & nightlife', one: 'Bar' },
  { id: 'sight', label: 'Sights', one: 'Sight' }, { id: 'museum', label: 'Museums', one: 'Museum' }, { id: 'nature', label: 'Nature & beaches', one: 'Nature' },
  { id: 'shopping', label: 'Shops & markets', one: 'Shop' }, { id: 'activity', label: 'Things to do', one: 'Activity' }, { id: 'other', label: 'Other', one: 'Other' },
];

const BY_KIND: Record<string, Category> = {
  restaurant: 'restaurant', food: 'restaurant', lunch: 'restaurant', dinner: 'restaurant', cafe: 'cafe', coffee: 'cafe', bakery: 'cafe', breakfast: 'cafe',
  bar: 'bar', nightlife: 'bar', night: 'bar', club: 'bar', sight: 'sight', landmark: 'sight', viewpoint: 'sight', neighbourhood: 'sight', walk: 'sight',
  museum: 'museum', gallery: 'museum', nature: 'nature', beach: 'nature', park: 'nature', hike: 'nature', shopping: 'shopping', market: 'shopping',
  shop: 'shopping', activity: 'activity', tour: 'activity', show: 'activity', event: 'activity', experience: 'activity',
};
const BY_NAME: [RegExp, Category][] = [
  [/\b(caf[eé]|coffee|bakery|pasteler[ií]a|patisserie|boulangerie|tea ?room|brunch)\b/i, 'cafe'],
  [/\b(bar|pub|cocktail|rooftop|club|taverna|bodega|wine)\b/i, 'bar'],
  [/\b(restaurant|restaurante|ristorante|trattoria|bistro|brasserie|tapas|sushi|ramen|pizzeria|grill|kitchen|eatery|food hall|taqueria)\b/i, 'restaurant'],
  [/\b(museum|museo|mus[eé]e|gallery|galer[ií]a|galleria)\b/i, 'museum'],
  [/\b(beach|playa|praia|park|parque|garden|jard[ií]n|mount|mountain|lake|lago|falls|cove|island|trail|forest|valley)\b/i, 'nature'],
  [/\b(market|mercado|march[eé]|mercato|shop|store|mall|souk|bazaar|boutique)\b/i, 'shopping'],
  [/\b(tour|class|show|concert|cruise|tasting|workshop|flamenco)\b/i, 'activity'],
  [/\b(palace|palacio|cathedral|church|basilica|castle|castillo|tower|torre|bridge|plaza|square|old town|monastery|temple|mosque|alhambra|viewpoint|mirador)\b/i, 'sight'],
];

export function categoryOf(kind?: string, name = ''): Category {
  const k = (kind || '').toLowerCase();
  if (BY_KIND[k]) return BY_KIND[k];
  return BY_NAME.find(([re]) => re.test(name))?.[1] || (k && k !== 'other' ? 'sight' : 'other');
}

/** The kind a day of the schedule gives it (its colour and where meals go) */
export const itemKindOf = (c: Category) => (c === 'restaurant' || c === 'cafe' ? 'food' : c === 'bar' ? 'night' : c === 'other' ? 'sight' : c);
