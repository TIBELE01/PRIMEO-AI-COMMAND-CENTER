/* Service worker Primeo AI Command Center — installation PWA et coque statique uniquement.
 * Aucune page privée, aucune réponse d'API et aucune donnée de session ne sont mises en cache :
 * seuls les actifs statiques publics (polices, scripts Next, icônes, logo) le sont. */
const CACHE = "primeo-shell-v1";
const STATIC_DESTINATIONS = new Set(["font", "image", "style", "script"]);
const PRECACHE = [
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/brand/logo-primeo.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Jamais de cache pour l'API, l'authentification, le callback ni les navigations privées.
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/auth/") ||
    request.mode === "navigate" ||
    !STATIC_DESTINATIONS.has(request.destination)
  ) {
    return;
  }
  // Les scripts Next ont des URL hachées et immuables ; les images/icônes profitent du cache.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          void caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    }),
  );
});
