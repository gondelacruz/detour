import { beforeEach, describe, expect, it, vi } from 'vitest';

// Wikipedia, as canned answers: a page's summary by title, and searches by their words
type Page = { description?: string; coordinates?: object; image?: string; extract?: string; type?: string };
const PAGES: Record<string, Page> = {
  Dubai: { description: 'City in the United Arab Emirates', coordinates: {}, image: 'Dubai_Skyline.jpg' },
  Nightlife: { description: 'Social activities at night', image: 'Crowd_dancing.jpg' },
  'Pastel de nata': { description: 'Portuguese egg tart pastry', image: 'Pasteis.jpg' },
  'Antoni Gaudí': { description: 'Catalan architect (1852–1926)', image: 'Gaudi_portrait_photo.jpg' },
  Portugal: { description: 'Country in Southwestern Europe', coordinates: {}, image: 'Flag_of_Portugal.svg' },
  'Old Town': { type: 'disambiguation' },
};
const SEARCHES: Record<string, { title: string; description: string; coordinates?: object; image: string }[]> = {
  'Old Town Lisbon': [{ title: 'Old Town, Edinburgh', description: 'Historic district of Edinburgh, Scotland', coordinates: {}, image: 'Edinburgh.jpg' }],
  Portugal: [{ title: 'Portugal national football team', description: "Men's national association football team", image: 'Players.jpg' }],
};
const MEDIA: Record<string, { title: string; caption?: string }[]> = {
  'Tourism in Portugal': [{ title: 'File:President_opening_fair.jpg', caption: 'The President at the fair' }, { title: 'File:Benagil_cave.jpg' }],
  'Tourism in Lisbon': [{ title: 'File:Lisbon_tram.jpg' }],
};
const json = (body: unknown, status = 200) => Promise.resolve({ ok: status === 200, status, json: () => Promise.resolve(body) } as Response);
function fakeFetch(input: string) {
  const u = new URL(input);
  if (u.pathname.includes('/page/summary/')) {
    const title = decodeURIComponent(u.pathname.split('/page/summary/')[1]);
    const p = PAGES[title];
    if (!p) return json({}, 404);
    return json({ type: p.type || 'standard', description: p.description, coordinates: p.coordinates, extract: p.extract || '', originalimage: p.image ? { source: `https://upload.wikimedia.org/x/${p.image}` } : undefined });
  }
  if (u.pathname.includes('/page/media-list/')) {
    const title = decodeURIComponent(u.pathname.split('/page/media-list/')[1]);
    return json({ items: (MEDIA[title] || []).map((m) => ({ type: 'image', title: m.title, caption: m.caption ? { text: m.caption } : undefined, original: { source: `https://upload.wikimedia.org/x/${m.title.slice(5)}` } })) });
  }
  const q = (u.searchParams.get('gsrsearch') || '').trim();
  const hits = SEARCHES[q] || [];
  return json({ query: { pages: Object.fromEntries(hits.map((h, i) => [i, { index: i, title: h.title, description: h.description, coordinates: h.coordinates, thumbnail: { source: `https://upload.wikimedia.org/x/${h.image}` } }])) } });
}

describe('pictures of places', () => {
  let pictureOf: (n: string, c?: string) => Promise<string | null>;
  beforeEach(async () => {
    vi.resetModules();
    const store: Record<string, string> = {};
    vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } });
    vi.stubGlobal('fetch', vi.fn((u: string) => fakeFetch(u)));
    ({ pictureOf } = await import('./pictures'));
  });
  const file = (u: string | null) => u?.split('/').pop() || null;

  it('shows a city', async () => { expect(file(await pictureOf('Dubai', 'United Arab Emirates'))).toBe('Dubai_Skyline.jpg'); });
  it('shows a country from its tourism pictures, never its football team or its officials', async () => {
    expect(file(await pictureOf('Portugal'))).toBe('Benagil_cave.jpg');
  });
  it('keeps food', async () => { expect(file(await pictureOf('Pastel de nata', 'Lisbon'))).toBe('Pasteis.jpg'); });
  it('turns away a crowd, a person and another city', async () => {
    expect(await pictureOf('Nightlife', 'Lisbon')).toBeNull();
    expect(await pictureOf('Antoni Gaudí', 'Barcelona')).toBeNull();
    expect(await pictureOf('Old Town', 'Lisbon')).toBeNull();
  });
});
