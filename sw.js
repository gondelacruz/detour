/* Detour's service worker: makes the installed app open fast and still show the last screens without a connection.
   - Pages: from the network first, the saved copy when offline.
   - The site's own files (js, css, data, icons): the saved copy at once, refreshed in the background. Files carry ?v= so a new
     version is a new address; the older copy of the same file is dropped when the new one is saved.
   - Fonts and the map library: saved once, kept.
   - The API, map tiles and everything else: straight to the network, never saved (prices and trips must be live). */

const CACHE = 'detour-v1';
const KEEP_FOREIGN = /^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com\/leaflet)/;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add('/')).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Save a copy, dropping the copies of the same file under an older ?v=
async function keep(cache, request, response) {
  const url = new URL(request.url);
  if (url.origin === self.location.origin && url.searchParams.has('v')) {
    const old = await cache.keys();
    await Promise.all(old.filter((r) => { const u = new URL(r.url); return u.pathname === url.pathname && u.search !== url.search; }).map((r) => cache.delete(r)));
  }
  await cache.put(request, response);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const own = url.origin === self.location.origin;

  // The new app (/v2/) keeps its own pages: never saved as the current app's page, never answered with it
  if (own && url.pathname.startsWith('/v2')) {
    if (request.mode === 'navigate') return;
    if (!url.pathname.startsWith('/v2/assets/')) return;
  }

  if (request.mode === 'navigate' && own) {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok && url.pathname === '/') { const copy = response.clone(); caches.open(CACHE).then((c) => c.put('/', copy)); }
      return response;
    }).catch(() => caches.match('/')));
    return;
  }

  if (own && !url.pathname.startsWith('/api/') && url.pathname !== '/sw.js') {
    event.respondWith(caches.open(CACHE).then(async (cache) => {
      const saved = await cache.match(request);
      const fresh = fetch(request).then((response) => {
        if (response.ok) event.waitUntil(keep(cache, request, response.clone()));
        return response;
      });
      if (saved) { event.waitUntil(fresh.catch(() => {})); return saved; }
      return fresh;
    }));
    return;
  }

  if (KEEP_FOREIGN.test(request.url)) {
    event.respondWith(caches.open(CACHE).then(async (cache) => {
      const saved = await cache.match(request);
      if (saved) return saved;
      const response = await fetch(request);
      if (response.ok || response.type === 'opaque') cache.put(request, response.clone());
      return response;
    }));
  }
});
