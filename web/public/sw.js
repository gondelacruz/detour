/* The first Detour app installed a service worker that kept its pages for offline use. That app is gone: this worker replaces it
   once, empties what it kept, takes itself off and reloads the open pages, so they show the app as it is now. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
    await self.registration.unregister();
    const pages = await self.clients.matchAll({ type: 'window' });
    pages.forEach((page) => page.navigate(page.url));
  })());
});
