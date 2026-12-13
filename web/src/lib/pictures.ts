// Pictures of a place from its Wikipedia page, looked up in the browser (as the current app does). Cached for the session.

const cache = new Map<string, Promise<string | null>>();

async function lookup(title: string): Promise<string | null> {
  try {
    const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
    if (!res.ok) return null;
    const page = await res.json();
    if (page.type === 'disambiguation') return null;
    const src: string | undefined = page.originalimage?.source || page.thumbnail?.source;
    // A country's or region's page often leads with its flag, coat of arms or a locator map: not a picture of the place
    if (!src || /flag|coat_of_arms|locator|_map|map_of|orthographic|emblem|seal_of|\.svg/i.test(src)) return null;
    // Ask for a width that suits a phone card
    return src.replace(/\/(\d+)px-/, '/960px-');
  } catch {
    return null;
  }
}

/** The main picture of a place: tries "Kyoto", then "Kyoto, Japan". */
export function pictureOf(name: string, country?: string): Promise<string | null> {
  const key = `${name}|${country || ''}`;
  if (!cache.has(key)) {
    cache.set(key, (async () => (await lookup(name)) || (country ? lookup(`${name}, ${country}`) : null))());
  }
  return cache.get(key)!;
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
          urls.push(src.startsWith('//') ? `https:${src}` : src);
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
