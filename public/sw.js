// Minimal service worker: makes the site installable and keeps the app shell available offline.
// Tournament data (the API) is never cached here; it always comes from the network.
const CACHE = 'chess-knight-shell-v2';
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // Network first, falling back to the last copy of the page or its assets when offline.
  // Pages are revalidated with the server every time, so a new release shows up on the next open.
  const net = request.mode === 'navigate' ? fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(request);
  e.respondWith(net.then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(request.mode === 'navigate' ? self.registration.scope : request, copy)); }
    return res;
  }).catch(async () => (await caches.match(request.mode === 'navigate' ? self.registration.scope : request)) || Response.error()));
});
