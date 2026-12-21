const cacheName = "rasterplay-offline-v1";
const offline = "/offline.html";

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.add(offline)));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys())
      if (key.startsWith("rasterplay-offline-") && key !== cacheName) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.mode !== "navigate" || url.origin !== self.location.origin ||
      !["/", "/settings", "/setup"].includes(url.pathname)) return;
  // Cache only the offline notice. Games, sessions and user data stay out of CacheStorage.
  event.respondWith(fetch(request).catch(async () =>
    (await caches.match(offline)) || Response.error()));
});
