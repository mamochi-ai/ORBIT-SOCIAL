/* ORBIT SOCIAL service worker：静的シェルのみキャッシュ。API・データはキャッシュしない。 */
const CACHE = "orbit-shell-v1";
const SHELL = ["/", "/manifest.webmanifest", "/orbit/logo.webp", "/orbit/splash.webp", "/orbit/offline.webp", "/orbit/favicon.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return; // データは常にネットワーク
  const isStatic = url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/orbit/") || SHELL.includes(url.pathname);
  if (!isStatic && e.request.mode !== "navigate") return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && isStatic) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("/"))),
  );
});
