// The Vite build injects an exact list of public assets. Never cache API responses.
const scope = self.registration.scope;
const prefix = "MoneyStat-shell:" + scope + ":";
const version = prefix + "__BUILD_ID__";
const assets = __ASSETS__.map(path => new URL(path, scope).href);
const index = new URL("index.html", scope).href;
self.addEventListener("install", event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(assets)));
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== version) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const path = url.origin + url.pathname;
  const key = request.mode === "navigate" && (path === scope || path === index) ? index : request.url;
  if (!assets.includes(key)) return;
  event.respondWith(caches.open(version).then(async cache => (await cache.match(key)) || fetch(request)));
});
