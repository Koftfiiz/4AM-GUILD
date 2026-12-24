/* Minimal service worker for installability.
 * Deliberately does not cache requests: authenticated guild pages and API
 * responses must always be fetched live and must never be served from cache.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});
