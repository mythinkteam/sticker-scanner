// Offline cache for the app shell. Bump VERSION after changing any file.
// Network first: a normal refresh always gets the newest version; the saved copy is only used offline.
const VERSION = 'sticker-scanner-v8';
const FILES = ['./', 'index.html', 'classifier.js', 'data.js', 'worker.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable.png', 'apple-touch-icon.png'];
// cache: 'reload' skips the browser's HTTP cache (GitHub Pages keeps files 10 min), so the saved copy is really new
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION)
  .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const nav = e.request.mode === 'navigate';
  // a page-load request cannot be copied with new options, so rebuild it from its URL
  const req = nav ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }) : new Request(e.request, { cache: 'no-cache' });
  e.respondWith(fetch(req)
    .then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
      return res;
    })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(hit => hit || (nav ? caches.match('index.html') : undefined))));
});
