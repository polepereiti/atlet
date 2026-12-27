const CACHE_NAME = "atlet-v10";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./assets/app.css",
  "./assets/app.js",
  "./assets/journal-old.json",
  "./assets/fonts.css",
  "./assets/fonts/golos-text-400-1fe88e.woff2",
  "./assets/fonts/golos-text-400-4d6616.woff2",
  "./assets/fonts/golos-text-500-1fe88e.woff2",
  "./assets/fonts/golos-text-500-4d6616.woff2",
  "./assets/fonts/golos-text-600-1fe88e.woff2",
  "./assets/fonts/golos-text-600-4d6616.woff2",
  "./assets/fonts/ibm-plex-mono-400-70a3d1.woff2",
  "./assets/fonts/ibm-plex-mono-400-ecf192.woff2",
  "./assets/fonts/ibm-plex-mono-500-bee221.woff2",
  "./assets/fonts/ibm-plex-mono-500-d344d6.woff2",
  "./assets/icons/apple-touch-icon.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(ASSETS.map((url) => cache.add(url).catch(() => null)))
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function fetchAndStore(request) {
  return fetch(request).then((response) => {
    if (response && response.ok) {
      const copy = response.clone();
      const clean = new URL(request.url);
      clean.searchParams.delete("update");
      caches.open(CACHE_NAME).then((cache) => cache.put(clean.toString(), copy));
    }
    return response;
  }).catch(() => {
    if (request.mode === "navigate") return caches.match("./index.html");
    return caches.match(request);
  });
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/sw.js")) return;
  const bypass = url.searchParams.has("update")
    || event.request.cache === "reload"
    || event.request.cache === "no-store";
  if (bypass) {
    event.respondWith(fetchAndStore(event.request));
    return;
  }
  const appShell = url.pathname.endsWith("/")
    || /\.(html|js|css|json|webmanifest)$/.test(url.pathname);
  if (appShell) {
    event.respondWith(fetchAndStore(event.request));
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetchAndStore(event.request))
  );
});
