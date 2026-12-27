/* Detour's offline worker: keeps the app itself on the phone so a trip opens with no signal (the trips are already kept in the
   phone's own storage). The page is asked for fresh each time and the kept copy is used only when there is no answer, so a new
   version shows as soon as there is signal. Built files are asked for afresh too and kept for when there is none. Nothing from /api/ is kept: prices, flights and the AI are always asked for afresh. */
const KEEP = 'detour-app-2';
const MAX_FILES = 80;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(KEEP).then((c) => c.addAll(['/', '/manifest.webmanifest'])).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  // Anything an older worker kept (the first Detour app's included) goes
  event.waitUntil((async () => {
    await Promise.all((await caches.keys()).filter((k) => k !== KEEP).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function trim(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_FILES))) await cache.delete(k);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        if (fresh.ok && (fresh.headers.get('content-type') || '').includes('text/html')) { const c = await caches.open(KEEP); await c.put('/', fresh.clone()); }
        return fresh;
      } catch {
        return (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }

  // The app's code: from the network whenever there is one (the browser's own cache makes that quick), the kept copy only
  // offline, so the worker never stands between the page and a file it needs
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        if (fresh.ok) { const c = await caches.open(KEEP); await c.put(req, fresh.clone()); trim(c); }
        return fresh;
      } catch (e) {
        const kept = await caches.match(req);
        if (kept) return kept;
        throw e;
      }
    })());
    return;
  }

  // Icons, the manifest, map data: fresh when there is signal, the kept copy when not
  if (/^\/(icons|geo|manifest\.webmanifest)/.test(url.pathname)) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        if (fresh.ok) { const c = await caches.open(KEEP); await c.put(req, fresh.clone()); }
        return fresh;
      } catch {
        return (await caches.match(req)) || Response.error();
      }
    })());
  }
});
