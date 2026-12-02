const CACHE = "groomnize-v3";
const CORE_ASSETS = ["/", "/static/styles.css", "/static/app.js", "/manifest.webmanifest"];
const PAGES = new Set(["/", "/customer", "/staff", "/admin", "/shop", "/terms", "/presentation", "/visiting-card", "/demo"]);
const SHARED_ASSETS = new Set(["/static/styles.css", "/static/landing.css", "/manifest.webmanifest"]);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE_ASSETS)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.delete("groomnize-v2").then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  const isPage = request.mode === "navigate" && PAGES.has(url.pathname);
  const isBundle = url.pathname.startsWith("/frontend-assets/") && /\.(js|css)$/.test(url.pathname);
  if (!isPage && !isBundle && !SHARED_ASSETS.has(url.pathname)) return;

  const key = isPage ? new URL(url.pathname, url.origin).href : request;
  event.respondWith(getPageAsset(request, key));
});

async function getPageAsset(request, key) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      await caches.open(CACHE).then((cache) => cache.put(key, response.clone())).catch(() => {});
    }
    return response;
  } catch {
    return await caches.match(key) || Response.error();
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(clients.openWindow("/"));
});

self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : { title: "GroomNize", body: "Your queue has changed.", url: "/" };
  event.waitUntil(self.registration.showNotification(data.title, { body: data.body, data: { url: data.url } }));
});

