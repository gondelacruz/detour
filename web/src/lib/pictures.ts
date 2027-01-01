import { placePhoto } from './api';
import { categoryOf } from './placeKinds';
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

// Wikipedia turns a burst of requests away (429): a screen of pictures asks a few at a time, and a refusal is retried rather
// than taken as "no picture" (that fell through to a search, which found MasterChef for Sydney).
let running = 0;
const waiting: (() => void)[] = [];
async function wiki(url: string): Promise<Response | null> {
  if (running >= 4) await new Promise<void>((ok) => waiting.push(ok));
  running += 1;
  try {
    for (let k = 0; k < 4; k += 1) {
      try {
        const res = await fetch(url);
        if (res.status !== 429 && res.status < 500) return res;
      } catch { /* the network: try again */ }
      await new Promise((ok) => setTimeout(ok, 600 * 2 ** k));
    }
    return null;
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}
class Unreachable extends Error {}

const NOT_A_PHOTO = /flag|coat_of_arms|locator|_map|map_of|orthographic|emblem|seal_of|logo|icon|\.svg|portrait|headshot|pyramid|population|diagram|census|statistic|_plot|evolution_of|climate_?data|\.png|\.gif/i;

// Pages that are about people or things named after a place (a footballer, a club, a film, a band), never a picture of it
const NOT_A_PLACE = /\b(born|footballer|football|soccer|cricketer|basketball|player|athlete|singer|rapper|musician|band|album|song|actor|actress|film|movie|television|tv series|sitcom|novel|writer|poet|painter|politician|president|prime minister|minister|monarch|king of|queen of|prince|princess|sheikh|emir|businessman|businesswoman|entrepreneur|journalist|presenter|model|team|club|league|season|championship|tournament|election|company|brand|video game|\(\d{4}[–-]\d{4}\)|\d{4}[–-]\d{4}|born \d{4})\b/i;
// Words that say a page is about something to eat or drink: those are welcome though they are not in any one city
const FOOD = /\b(dish|food|cuisine|pastry|dessert|cake|bread|sandwich|soup|stew|sausage|cheese|wine|beer|drink|cocktail|coffee|tea|sweet|snack|tart|noodle|rice|seafood|meat|fish|spice|sauce|street food)\b/i;
// Pictures of people in a country's tourism gallery (ministers opening things, officials meeting)
const PEOPLE_CAPTION = /\b(president|minister|prime|king|queen|prince|princess|sheikh|emir|ambassador|delegation|meeting|official|signing|ceremony|portrait|footballer|player|team|with his|with her)\b/i;

// Pictures found are kept on the device for a month: the same places come back on every screen
// (v3: the ones kept before pages about people and other cities were turned away are dropped once)
const STORE = 'detour.v2.pics3';
try { localStorage.removeItem('detour.v2.pics'); } catch { /* nothing kept */ }
// (a kept answer that is no longer a photo by today's rules, such as a chart kept before they knew charts, is dropped)
const stored: Record<string, { u: string | null; t: number }> = (() => {
  try {
    const all = JSON.parse(localStorage.getItem(STORE) || '{}') as Record<string, { u: string | null; t: number }>;
    return Object.fromEntries(Object.entries(all).filter(([, v]) => !v.u || !NOT_A_PHOTO.test(v.u)));
  } catch { return {}; }
})();
const MONTH = 30 * 864e5;
function remember(key: string, u: string | null) {
  stored[key] = { u, t: Date.now() };
  try {
    const keys = Object.keys(stored);
    if (keys.length > 600) keys.sort((a, b) => stored[a].t - stored[b].t).slice(0, 100).forEach((k) => delete stored[k]);
    localStorage.setItem(STORE, JSON.stringify(stored));
  } catch { /* full */ }
}

/** The main picture of the page with this title; null when it has none; throws when Wikipedia could not be reached.
    `near` is where it should be (a city or a country): the page then has to be a place (it has a location), mention that place, or
    be something to eat, so "Nightlife" or "Old Town" do not bring a crowd or another city. */
async function lookup(title: string, near?: string): Promise<string | null> {
  const res = await wiki(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
  if (!res) throw new Unreachable();
  if (!res.ok) return null;
  try {
    const page = await res.json();
    if (page.type === 'disambiguation') return null;
    const about = `${page.description || ''}`;
    if (NOT_A_PLACE.test(about)) return null;
    if (near && !page.coordinates && !FOOD.test(about) && !mentions(`${about} ${page.extract || ''}`, near)) return null;
    const src: string | undefined = page.originalimage?.source || page.thumbnail?.source;
    // A country's or region's page often leads with its flag, coat of arms or a locator map: not a picture of the place
    if (!src || NOT_A_PHOTO.test(src)) return null;
    return tidy(src);
  } catch {
    return null;
  }
}

const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((w) => w.length > 2);
/** Whether a text names a place (any of its own words: "Abu Dhabi" by "dhabi") */
const mentions = (text: string, place: string) => { const t = new Set(words(text)); return words(place).some((w) => t.has(w)); };

// Country names, for knowing that "Portugal" is a country (its page leads with a flag, and a search finds its football team)
let countryNames: Set<string> | null = null;
function isCountry(name: string): boolean {
  if (!countryNames) {
    countryNames = new Set<string>();
    try {
      const names = new Intl.DisplayNames(['en'], { type: 'region' });
      for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        try { const n = names.of(code); if (n && n !== code) countryNames.add(n.toLowerCase()); } catch { /* not a region */ }
      }
    } catch { /* no region names in this browser */ }
  }
  return countryNames.has(name.trim().toLowerCase());
}

/** The picture of the best Wikipedia match for words that are not a page's title ("Sunset at the Miradouro, Lisbon"): only a page
    whose title has the place's own name in it, so a search for "Sydney Australia" cannot land on a TV show. */
async function search(name: string, extra = ''): Promise<string | null> {
  const q = new URLSearchParams({ action: 'query', generator: 'search', gsrsearch: `${name} ${extra}`.trim(), gsrlimit: '8', prop: 'pageimages|description|coordinates', piprop: 'thumbnail', pithumbsize: '960', format: 'json', origin: '*' });
  const res = await wiki(`https://en.wikipedia.org/w/api.php?${q}`);
  if (!res) throw new Unreachable();
  try {
    const data = await res.json();
    const need = words(name);
    const pages = Object.values(data.query?.pages || {}) as { index: number; title: string; description?: string; coordinates?: unknown[]; thumbnail?: { source: string } }[];
    // The page is named after it, is not about a person or a team, and, when it should be somewhere, is there (or is food)
    const hit = pages.sort((a, b) => a.index - b.index).find((p) => p.thumbnail?.source && !NOT_A_PHOTO.test(p.thumbnail.source)
      && need.every((w) => words(p.title).includes(w)) && !NOT_A_PLACE.test(`${p.title} ${p.description || ''}`)
      && (!extra || mentions(`${p.title} ${p.description || ''}`, extra) || (!!p.coordinates && !words(extra).length) || FOOD.test(p.description || '')));
    return hit?.thumbnail?.source ? tidy(hit.thumbnail.source) : null;
  } catch {
    return null;
  }
}

/** The main picture of a place: tries "Kyoto", then "Kyoto, Japan", then a search for pages named after it. */
export function pictureOf(name: string, country?: string): Promise<string | null> {
  const key = `${name}|${country || ''}`;
  const kept = stored[key];
  if (kept && Date.now() - kept.t < MONTH) return Promise.resolve(kept.u);
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      try {
        // A country: its tourism pictures, as its own page leads with a flag and a search on its name finds its football team
        if ((!country || country.toLowerCase() === name.toLowerCase()) && isCountry(name)) {
          const [u] = await countryPictures(name, 1);
          if (u) { remember(key, u); return u; }
        }
        const near = country && country.toLowerCase() !== name.toLowerCase() ? country : undefined;
        const u = (await lookup(name, near)) || (near ? await lookup(`${name}, ${near}`) : null) || (await search(name, near));
        remember(key, u);
        return u;
      } catch {
        cache.delete(key);   // Wikipedia was busy: asked again next time
        return null;
      }
    })());
  }
  return cache.get(key)!;
}

/** A picture for something with none of its own: one of the pictures of where it is, a different one for each name. */
export async function standIn(name: string, where: string): Promise<string | null> {
  // The tourism page's pictures: a country's own page is full of its politicians
  const list = await countryPictures(where, 12);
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
        const res = await wiki(`https://en.wikipedia.org/api/rest_v1/page/media-list/${encodeURIComponent(title)}`);
        if (!res || !res.ok) { if (!res) listCache.delete(title); return []; }
        const data = await res.json();
        const urls: string[] = [];
        for (const item of data.items || []) {
          if (item.type !== 'image') continue;
          const src: string | undefined = item.srcset?.[item.srcset.length - 1]?.src || item.original?.source;
          if (!src || NOT_A_PHOTO.test(src) || /map/i.test(src) || item.showInGallery === false) continue;
          if (PEOPLE_CAPTION.test(`${item.caption?.text || ''} ${item.title || ''}`)) continue;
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
          const res = await wiki(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`);
          if (!res || !res.ok) return null;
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
        const res = await wiki(`https://en.wikipedia.org/w/api.php?${q}`);
        if (!res) return direct;
        const title = (await res.json()).query?.search?.[0]?.title;
        return title ? await summary(title) : direct;
      } catch { return direct; }
    })());
  }
  return aboutCache.get(key)!;
}

// ---- Things in a place (a market, a viewpoint, a tapas bar): a picture only of that thing, or of where it is ----
// The bare name finds pages about something else with the same name (a "Bodega Castañeda" elsewhere, a film), so a page only
// counts when Wikipedia puts it near the city, and its title shares a real word with the name ("tapas crawl" is no word of a
// place). With nothing that passes, the city's own pictures stand in, one per name, rather than a wrong one.

type Summary = { title: string; img: string | null; lat?: number; lon?: number; extract: string };
const sumCache = new Map<string, Promise<Summary | null>>();
function summaryOf(title: string): Promise<Summary | null> {
  if (!sumCache.has(title)) {
    sumCache.set(title, (async () => {
      const q = new URLSearchParams({ action: 'query', titles: title, redirects: '1', prop: 'pageimages|coordinates|pageprops|extracts', piprop: 'thumbnail',
        pithumbsize: '960', ppprop: 'disambiguation', exintro: '1', explaintext: '1', exchars: '400', format: 'json', origin: '*' });
      const res = await wiki(`https://en.wikipedia.org/w/api.php?${q}`);
      if (!res) { sumCache.delete(title); throw new Unreachable(); }
      if (!res.ok) return null;
      try {
        const data = await res.json();
        const p = Object.values(data.query?.pages || {})[0] as { title: string; thumbnail?: { source: string }; coordinates?: { lat: number; lon: number }[]; pageprops?: object; extract?: string } | undefined;
        if (!p || 'missing' in p || p.pageprops) return null;
        const src = p.thumbnail?.source;
        return { title: p.title, img: src && !NOT_A_PHOTO.test(src) ? tidy(src) : null, lat: p.coordinates?.[0]?.lat, lon: p.coordinates?.[0]?.lon, extract: String(p.extract || '') };
      } catch { return null; }
    })());
  }
  return sumCache.get(title)!;
}

const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const NEAR_KM = 45;

/** Where a city is, from its Wikipedia page */
async function pointOf(city: string): Promise<{ lat: number; lon: number } | null> {
  const s = await summaryOf(city);
  return s && s.lat != null && s.lon != null ? { lat: s.lat, lon: s.lon } : null;
}

// Words that say what is done rather than which place it is
const GENERIC = new Set(('the and with for from tour walk walking visit day trip crawl tapas food dinner lunch breakfast drinks drink sunset sunrise '
  + 'night evening morning afternoon early late opening market markets view views viewpoint mirador street streets old town city centre center '
  + 'local best free tickets ticket rowing boat ride cruise class cooking show flamenco bar bars restaurant cafe coffee museum park garden gardens '
  + 'beach square plaza church cathedral palace castle tower bridge river lake hill quarter district neighbourhood neighborhood area').split(' '));
const own = (s: string) => words(s).filter((w) => !GENERIC.has(w));

/** The picture of a thing in a city, or null when nothing near the city fits. `title` is the page the AI named, when it did. */
export function spotPictureOf(name: string, city: string, title?: string): Promise<string | null> {
  const key = `spot|${name}|${city}|${title || ''}`;
  const kept = stored[key];
  if (kept && Date.now() - kept.t < MONTH) return Promise.resolve(kept.u);
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      try {
        const at = await pointOf(city);
        // Near the city by where Wikipedia puts it; a page with no place on the map counts when it says it is in the city
        const said = (text?: string) => !!text && text.toLowerCase().includes(city.toLowerCase());
        const near = (c: { lat?: number; lon?: number } | undefined, text?: string) => (at && c?.lat != null && c.lon != null ? km(at, { lat: c.lat, lon: c.lon }) <= NEAR_KM : said(text));
        const close = (s: Summary | null) => !!s?.img && near(s, s.extract);
        // The page named, then the name as a title (only when it is about somewhere near)
        for (const t of [title, name].filter(Boolean) as string[]) {
          const s = await summaryOf(t);
          if (close(s)) { remember(key, s!.img); return s!.img; }
        }
        // A search for it in the city: only pages near the city that share a real word with the name
        const need = own(name);
        if (need.length) {
          const q = new URLSearchParams({ action: 'query', generator: 'search', gsrsearch: `${name} ${city}`, gsrlimit: '10', prop: 'pageimages|coordinates|extracts',
            piprop: 'thumbnail', pithumbsize: '960', colimit: 'max', exintro: '1', explaintext: '1', exchars: '300', exlimit: 'max', format: 'json', origin: '*' });
          const res = await wiki(`https://en.wikipedia.org/w/api.php?${q}`);
          if (!res) throw new Unreachable();
          const data = await res.json().catch(() => ({}));
          const pages = Object.values(data.query?.pages || {}) as { index: number; title: string; thumbnail?: { source: string }; coordinates?: { lat: number; lon: number }[]; extract?: string }[];
          const hit = pages.sort((a, b) => a.index - b.index).find((p) => {
            if (!p.thumbnail?.source || NOT_A_PHOTO.test(p.thumbnail.source)) return false;
            if (!near(p.coordinates?.[0], p.extract)) return false;
            const t = words(p.title);
            return need.some((w) => t.includes(w));
          });
          const u = hit?.thumbnail?.source ? tidy(hit.thumbnail.source) : null;
          remember(key, u);
          return u;
        }
        remember(key, null);
        return null;
      } catch {
        cache.delete(key);
        return null;
      }
    })());
  }
  return cache.get(key)!;
}

/** One of a city's own pictures, a different one for each name */
export async function cityStandIn(name: string, city: string): Promise<string | null> {
  const list = await picturesOf(city, 10);
  if (!list.length) return pictureOf(city);
  const n = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return list[n % list.length];
}


// ---- A saved place's own photo: a restaurant looks like that restaurant ----
// Google Maps has a photo of nearly every restaurant, bar and shop (Wikipedia has almost none of them), and of most sights.
// It costs one of the server's monthly searches the first time, so a place is asked for once and the answer kept a month here
// (and 90 days on the server). When the server says no (not set up, or the month's photos are used), it is not asked again
// until the page is opened again.
let googleOff = false;
export function googlePhotoOf(name: string, city: string): Promise<string | null> {
  const key = `g|${name}|${city}`;
  const kept = stored[key];
  if (kept && Date.now() - kept.t < MONTH) return Promise.resolve(kept.u);
  if (googleOff) return Promise.resolve(null);
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      try {
        const at = await pointOf(city).catch(() => null);
        const res = await placePhoto(name, city, at);
        remember(key, res.photo || null);
        // Where the listing is, for the place's map
        remember(`gpt|${name}|${city}`, res.lat != null && res.lon != null ? `${res.lat},${res.lon}` : null);
        return res.photo || null;
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 503 || status === 429) googleOff = true;
        cache.delete(key);
        return null;
      }
    })());
  }
  return cache.get(key)!;
}

// Places whose photo is on Google Maps rather than Wikipedia
const BUSINESS = new Set(['restaurant', 'cafe', 'bar', 'shopping', 'activity']);

/** The picture of a saved place in a city: its Google Maps photo first for a restaurant, a bar or a shop, Wikipedia first for a
    sight; the city's own picture only when neither has it */
export async function placePictureOf(name: string, city: string, kind?: string): Promise<string | null> {
  const business = BUSINESS.has(categoryOf(kind, name));
  const tries = business ? [() => googlePhotoOf(name, city), () => spotPictureOf(name, city)] : [() => spotPictureOf(name, city), () => googlePhotoOf(name, city)];
  for (const t of tries) {
    const u = await t();
    if (u) return u;
  }
  return cityStandIn(name, city);
}

const kmBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6371;
};
/** Where a saved place really is, for its map: its Google Maps listing (asked once, with its photo), else its Wikipedia page's
    point. Only a point within 30 km of its city counts; null when there is none, so no map shows a wrong place. */
export async function placePointOf(name: string, city: string, kind?: string): Promise<{ lat: number; lon: number } | null> {
  const centre = await pointOf(city).catch(() => null);
  const ok = (p: { lat: number; lon: number } | null | undefined) => !!p && (!centre || kmBetween(centre, p) <= 30);
  const fromGoogle = () => {
    const kept = stored[`gpt|${name}|${city}`]?.u;
    if (!kept) return null;
    const [lat, lon] = kept.split(',').map(Number);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  };
  let p = fromGoogle();
  if (ok(p)) return p;
  if (!BUSINESS.has(categoryOf(kind, name))) {
    const w = await wikiAbout(name, city).catch(() => null);
    if (w?.lat != null && w.lon != null && ok({ lat: w.lat, lon: w.lon })) return { lat: w.lat, lon: w.lon };
  }
  await googlePhotoOf(name, city);
  p = fromGoogle();
  return ok(p) ? p : null;
}
