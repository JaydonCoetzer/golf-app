// Offline cache for the app shell. Bump CACHE when files change so phones pick up the update.
const CACHE = 'golf-stats-v54';
const FILES = ['./', 'index.html', 'styles.css', 'app.js', 'tees.js', 'map.js', 'features.js', 'courses.js', 'preview.js', 'profile.js', 'replay.js', 'stats.js', 'players.js', 'sg.js', 'clubs.js', 'aim.js', 'setup.js', 'rotate.js', 'practice.js', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Network first (so updates arrive when you have signal), cache fallback (so it works on the course).
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-store' }).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
