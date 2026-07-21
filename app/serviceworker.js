// Stub service worker — the original was not captured by the Offline Downloader.
// This prevents the 404 that causes the game's registration promise to reject and throw.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', () => self.clients.claim());
self.addEventListener('fetch', event => {
  // Pass all requests through to the network (no caching)
  event.respondWith(fetch(event.request));
});
