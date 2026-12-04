const CACHE_NAME = "groomnize-offline-v2";
const OFFLINE_URL = "/static/offline.html";
const APP_ROUTES = new Set([
  "/", "/customer", "/staff", "/admin", "/shop", "/terms",
  "/presentation", "/visiting-card", "/demo",
]);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.add(
    new Request(OFFLINE_URL, { cache: "reload" }),
  )).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames.filter((name) =>
      name !== CACHE_NAME && (
        name.startsWith("groomnize-offline-") || name === "groomnize-v2" || name === "groomnize-v3"
      ),
    ).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "") || "/";
  if (
    request.method !== "GET" || request.mode !== "navigate" ||
    url.origin !== self.location.origin || !APP_ROUTES.has(path)
  ) return;

  event.respondWith(fetch(request, { cache: "no-store" }).catch(async () => {
    const cache = await caches.open(CACHE_NAME);
    // Return a copy without the cached response URL so the requested shop link stays intact.
    const fallback = await cache.match(OFFLINE_URL);
    return fallback
      ? new Response(fallback.body, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } })
      : new Response("GroomNize is offline. Reconnect and reload.", { status: 503 });
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const destination = new URL(event.notification.data?.url || "/", self.location.origin);
  if (destination.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => client.url === destination.href);
    return existing ? existing.focus() : self.clients.openWindow(destination.href);
  })());
});

self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data?.json();
  } catch {
    data = null;
  }
  event.waitUntil(self.registration.showNotification(data?.title || "GroomNize", {
    body: data?.body || "Your queue has changed.",
    icon: "/static/icon-192.png",
    data: { url: data?.url || "/" },
  }));
});
