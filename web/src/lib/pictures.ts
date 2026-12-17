// Pictures of a place from its Wikipedia page, looked up in the browser (as the current app does). Cached for the session.

const cache = new Map<string, Promise<string | null>>();

/** A Wikimedia picture's address at a width for a phone (960px, one of the widths Wikimedia keeps ready), on its long-standing
    host, without the tracking words Wikipedia's API adds. */
export function tidy(src: string, width = 960): string {
  let u = src.startsWith('//') ? `https:${src}` : src;
  u = u.replace('://thumb.wikimedia.org/', '://upload.wikimedia.org/').replace(/\?utm_[^#]*$/, '');
  return /\/thumb\//.test(u) ? u.replace(/\/(\d+)px-/, `/${width}px-`) : u;
}

// For a trip that is a feeling rather than a place ("Somewhere by the beach"): one picture that says it plainly, from a
// Wikipedia page whose main picture is just that.
const THEMES: [RegExp, string][] = [
  [/beach|playa|sea\b|seaside|coast|island|tropic|surf|sun\b|sunny|swim/i, 'Navagio'],
  [/ski|snow|winter|christmas market/i, 'Zermatt'],
  [/lake/i, 'Lake Bled'],
  [/mountain|alps|hik|trek|camp|outdoor|nature/i, 'Moraine Lake'],
  [/desert|dune|sahara/i, 'Erg Chebbi'],
  [/road ?trip|drive|van\b|campervan/i, 'Big Sur'],
  [/village|countryside|wine|vineyard|slow/i, 'Cinque Terre'],
];
export const themeOf = (text: string): string | null => THEMES.find(([re]) => re.test(text))?.[1] || null;

async function lookup(title: string): Promise<string | null> {
  try {
    const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
    if (!res.ok) return null;
    const page = await res.json();
    if (page.type === 'disambiguation') return null;
    const src: string | undefined = page.originalimage?.source || page.thumbnail?.source;
    // A country's or region's page often leads with its flag, coat of arms or a locator map: not a picture of the place
    if (!src || /flag|coat_of_arms|locator|_map|map_of|orthographic|emblem|seal_of|\.svg/i.test(src)) return null;
    return tidy(src);
  } catch {
    return null;
  }
}

const NOT_A_PHOTO = /flag|coat_of_arms|locator|_map|map_of|orthographic|emblem|seal_of|logo|icon|\.svg/i;

/** The picture of the best Wikipedia match for words that are not a page's title ("Sunset at the Miradouro, Lisbon"). */
async function search(words: string): Promise<string | null> {
  try {
    const q = new URLSearchParams({ action: 'query', generator: 'search', gsrsearch: words, gsrlimit: '6', prop: 'pageimages', piprop: 'thumbnail', pithumbsize: '960', format: 'json', origin: '*' });
    const res = await fetch(`https://en.wikipedia.org/w/api.php?${q}`);
    if (!res.ok) return null;
    const data = await res.json();
    const pages = Object.values(data.query?.pages || {}) as { index: number; thumbnail?: { source: string } }[];
    const hit = pages.sort((a, b) => a.index - b.index).find((p) => p.thumbnail?.source && !NOT_A_PHOTO.test(p.thumbnail.source));
    return hit?.thumbnail?.source ? tidy(hit.thumbnail.source) : null;
  } catch {
    return null;
  }
}

/** The main picture of a place: tries "Kyoto", then "Kyoto, Japan", then a search for the words. */
export function pictureOf(name: string, country?: string): Promise<string | null> {
  const key = `${name}|${country || ''}`;
  if (!cache.has(key)) {
    cache.set(key, (async () => (await lookup(name)) || (country ? await lookup(`${name}, ${country}`) : null) || search(country ? `${name} ${country}` : name))());
  }
  return cache.get(key)!;
}

/** A picture for something with none of its own: one of the pictures of where it is, a different one for each name. */
export async function standIn(name: string, where: string): Promise<string | null> {
  const list = await picturesOf(where, 12);
  if (!list.length) return pictureOf(where);
  const n = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return list[n % list.length];
}

const listCache = new Map<string, Promise<string[]>>();

/** A few pictures of a place, for a photos block. */
export function picturesOf(title: string, count = 6): Promise<string[]> {
  if (!listCache.has(title)) {
    listCache.set(title, (async () => {
      try {
        const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(title)}`);
        if (!res.ok) return [];
        const data = await res.json();
        const urls: string[] = [];
        for (const item of data.items || []) {
          if (item.type !== 'image') continue;
          const src: string | undefined = item.srcset?.[item.srcset.length - 1]?.src || item.original?.source;
          if (!src || /\.svg|flag|map|logo|icon|coat_of_arms|locator/i.test(src)) continue;
          urls.push(tidy(src));
          if (urls.length >= count) break;
        }
        return urls;
      } catch {
        return [];
      }
    })());
  }
  return listCache.get(title)!;
}

/** Pictures of a country: its tourism article holds its landscapes and sights, where the country's own page leads with flags,
 *  maps and politicians, and a search on the bare name finds bands and films called after it. */
export async function countryPictures(name: string, count = 6): Promise<string[]> {
  const seen = await picturesOf(`Tourism in ${name}`, count);
  return seen.length ? seen : picturesOf(name, count);
}

export interface WikiAbout { title: string; extract: string; url: string; image?: string; lat?: number; lon?: number }
const aboutCache = new Map<string, Promise<WikiAbout | null>>();

/** What Wikipedia says about a place: its page's summary (tries the name, then a search for the name and its city). */
export function wikiAbout(name: string, city?: string): Promise<WikiAbout | null> {
  const key = `${name}|${city || ''}`;
  if (!aboutCache.has(key)) {
    aboutCache.set(key, (async () => {
      const summary = async (title: string): Promise<WikiAbout | null> => {
        try {
          const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
          if (!res.ok) return null;
          const p = await res.json();
          if (p.type !== 'standard' || !p.extract) return null;
          const img: string | undefined = p.originalimage?.source || p.thumbnail?.source;
          return { title: p.title, extract: p.extract, url: p.content_urls?.mobile?.page || p.content_urls?.desktop?.page || '', image: img && !NOT_A_PHOTO.test(img) ? tidy(img) : undefined,
            lat: p.coordinates?.lat, lon: p.coordinates?.lon };
        } catch { return null; }
      };
      const direct = await summary(name);
      // The bare name is only trusted when the page is about somewhere near (or when there is no city to check against)
      if (direct && (!city || direct.extract.toLowerCase().includes(city.toLowerCase()))) return direct;
      try {
        const q = new URLSearchParams({ action: 'query', list: 'search', srsearch: `${name} ${city || ''}`.trim(), srlimit: '1', format: 'json', origin: '*' });
        const res = await fetch(`https://en.wikipedia.org/w/api.php?${q}`);
        const title = (await res.json()).query?.search?.[0]?.title;
        return title ? await summary(title) : direct;
      } catch { return direct; }
    })());
  }
  return aboutCache.get(key)!;
}
