/* Snow Call app: lets phones install it, and shows a friendly page when there's no signal.
   Everything else goes straight to the network: call-outs are always live, never from a cache. */
const OFFLINE = '/snow-offline.html';
self.addEventListener('install', (e) => { e.waitUntil(caches.open('snow-v1').then((c) => c.addAll([OFFLINE, '/brand/snow-192.png'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
