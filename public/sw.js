/* Adams Bros app: lets phones install it, and shows a friendly page when there's no signal.
   Everything else goes straight to the network: the board and call-outs are always live, never from a cache. */
const OFFLINE = '/offline.html';
self.addEventListener('install', (e) => { e.waitUntil(caches.open('ab-v1').then((c) => c.addAll([OFFLINE, '/brand/app-192.png'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== 'ab-v1').map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
