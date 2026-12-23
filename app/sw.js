const SHELL_CACHE = 'traveler-shell-v1';
const AUDIO_CACHE = 'traveler-audio-v1';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/config.js',
  './js/store.js',
  './js/supabase-service.js',
  './js/player.js',
  './js/app.js',
  './data/songs.json',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/apple-touch-icon.png',
  './assets/favicon.png',
  './assets/hero-harbor.webp',
  './assets/hero-harbor.jpg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== AUDIO_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 1. Audio files: check user-saved offline audio cache first to save cloud bandwidth!
  if (
    req.destination === 'audio' ||
    /\.(mp3|m4a|aac|ogg)(\?|$)/i.test(url.pathname)
  ) {
    event.respondWith(
      caches.open(AUDIO_CACHE).then(async (cache) => {
        const cached = await cache.match(req.url);
        if (cached) return cached;
        return fetch(req);
      })
    );
    return;
  }

  // 2. Skip Supabase API calls so cloud songs & auth are always live
  if (url.hostname.endsWith('.supabase.co')) {
    return;
  }

  // 3. Same-origin app shell: network-first for HTML/JSON/JS, cache fallback offline
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.status === 200) {
            const copy = resp.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
          }
          return resp;
        })
        .catch(() => caches.match(req))
    );
  }
});
