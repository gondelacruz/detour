/* Detour: pictures of a named place (a sight, a bridge, a square), from its Wikipedia page.
   loadPlacePictures(name, town) looks the place up by name (with the town for company), checks that the page found is really about it
   (its title shares the words of the name), and gives its pictures. When no page fits, it gives the town's pictures instead and says so
   (exact: false). Used by the AI planner (pictures in the chat) and by the itinerary page (pointing at a place on a day). */

const PIC_SKIP = new Set(['the', 'and', 'of', 'de', 'del', 'la', 'le', 'el', 'der', 'die', 'das', 'visit', 'walk', 'around', 'through', 'tour', 'old']);

const picNorm = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// The words of a name that say what it is: no filler, nothing shorter than three letters
function picTokens(text) {
  return picNorm(text).split(' ').filter((w) => w.length > 2 && !PIC_SKIP.has(w));
}

// True when a page title is about the place named: most of the name's words are in it
function picMatches(name, title) {
  const wanted = picTokens(name);
  if (!wanted.length) return false;
  const found = new Set(picTokens(title));
  return wanted.filter((w) => found.has(w)).length / wanted.length >= 0.6;
}

const placePictureCache = new Map();

// A day's item is often two places ("Brandenburg Gate and the Reichstag dome"): the first one that has a page of its own is the one shown
const picParts = (name) => name.split(/\s+(?:and|&)\s+|\s*[,;/–—]\s*/i).map((p) => p.trim()).filter(Boolean).slice(0, 2);

// The title of the Wikipedia page about the place, or '' when none fits
async function picSearch(name, town) {
  for (const part of picParts(name)) {
    for (const q of [...new Set([`${part} ${town || ''}`.trim(), part])]) {
      const response = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=5&srnamespace=0&format=json&origin=*`);
      if (!response.ok) continue;
      const data = await response.json();
      const titles = ((data && data.query && data.query.search) || []).map((r) => String(r.title || ''));
      const hit = titles.find((t) => picMatches(part, t));
      if (hit) return hit;
    }
  }
  return '';
}

// { title, images: [address], exact } : exact is false when the pictures are the town's, because no page about the place itself was found
function loadPlacePictures(name, town) {
  const label = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const where = String(town || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!label) return Promise.resolve({ title: '', images: [], exact: false });
  const key = `${label}|${where}`.toLowerCase();
  if (!placePictureCache.has(key)) {
    const asked = (async () => {
      const title = await picSearch(label, where);
      if (title) {
        const images = (await loadCityImages(title.replace(/ /g, '_'))).slice(0, 6);
        if (images.length) return { title, images, exact: true };
      }
      const images = where ? (await loadCityImages(where.replace(/ /g, '_'))).slice(0, 6) : [];
      return { title: where, images, exact: false };
    })().catch(() => ({ title: '', images: [], exact: false }));
    placePictureCache.set(key, asked);
    asked.then((found) => { if (!found.images.length) placePictureCache.delete(key); });      // not found (or no network): ask again next time
  }
  return placePictureCache.get(key);
}
