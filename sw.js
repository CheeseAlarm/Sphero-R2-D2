// Lets the app open without a network. Always prefers the newest files when there is one.
const CACHE = 'astro-remote';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim().then(async () => {
  // The first visit loaded the files before this worker existed, so fetch them once more to keep a copy.
  const cache = await caches.open(CACHE);
  await Promise.allSettled((await self.clients.matchAll()).map((client) => cache.add(client.url.split('#')[0])));
})));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      // Check with the server every time, so that an update never mixes old and new files.
      const response = await fetch(request, { cache: 'no-cache' });
      if (response.ok) event.waitUntil(cache.put(request, response.clone()));
      return response;
    } catch (error) {
      const saved = await cache.match(request, { ignoreSearch: true });
      if (saved) return saved;
      throw error;
    }
  })());
});
