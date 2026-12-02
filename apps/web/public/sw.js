/* Offline shell and immutable resources for this device's kiosk. */
const cacheName = "rpiboard-display-v1";
const shell = "/view";
function asset(url) {
  return (
    url.origin === self.location.origin &&
    (/^\/assets\//.test(url.pathname) ||
      /^\/fonts\//.test(url.pathname) ||
      url.pathname === "/api/qr.svg" ||
      url.pathname === "/demo.webp" ||
      /^\/api\/assets\/[a-z0-9]+$/.test(url.pathname))
  );
}
async function cacheAsset(cache, request) {
  const response = await fetch(request);
  if (response.ok && !response.redirected)
    await cache.put(request, response.clone());
  return response;
}
self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      const response = await fetch(shell, { cache: "reload" });
      if (!response.ok || response.redirected)
        throw new Error("Display shell unavailable");
      const html = await response.clone().text();
      await cache.put(shell, response);
      const resources = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
        .map((m) => new URL(m[1], self.location.origin))
        .filter(asset);
      await Promise.all(resources.map((url) => cacheAsset(cache, url.href)));
      await self.skipWaiting();
    })(),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(
            (name) =>
              name.startsWith("rpiboard-display-") && name !== cacheName,
          )
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("message", (event) => {
  if (event.data?.type !== "cache-display" || !Array.isArray(event.data.urls))
    return;
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      const urls = event.data.urls.slice(0, 512).flatMap((path) => {
        try {
          const url = new URL(path, self.location.origin);
          return asset(url) ? [url.href] : [];
        } catch {
          return [];
        }
      });
      await Promise.allSettled(
        urls.map(async (url) => {
          if (!(await cache.match(url))) await cacheAsset(cache, url);
        }),
      );
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin)
    return;
  if (
    event.request.mode === "navigate" &&
    /^\/view(?:\.html|\/)?$/.test(url.pathname)
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(cacheName);
        try {
          const response = await fetch(event.request);
          if (response.ok && !response.redirected)
            await cache.put(shell, response.clone());
          return response;
        } catch {
          return (await cache.match(shell)) || Response.error();
        }
      })(),
    );
  } else if (/^\/api\/series\/[a-zA-Z0-9_.-]+$/.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(cacheName);
        const saved = new URL(
          url.pathname + "?last-display-values",
          self.location.origin,
        ).href;
        try {
          const response = await fetch(event.request);
          if (response.ok && !response.redirected)
            await cache.put(saved, response.clone());
          return response;
        } catch {
          return (await cache.match(saved)) || Response.error();
        }
      })(),
    );
  } else if (asset(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(cacheName);
        return (
          (await cache.match(event.request)) || cacheAsset(cache, event.request)
        );
      })(),
    );
  }
});
