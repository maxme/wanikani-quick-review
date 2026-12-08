// Service worker: lets the app open without a network (it is installable as a PWA).
// - The app files are cached at install and served network-first: online you always get the latest version,
//   offline the cached one. Your WaniKani data is already kept in IndexedDB by the app.
// - The Google Fonts files are cached once fetched (cache-first).
// - The WaniKani API and audio files are not handled here: they go straight to the network.
// Bump CACHE when APP_FILES changes. tests/sw.test.js checks that APP_FILES matches the files of the site.

const CACHE = 'wk-quick-review-v1';
const FONT_CACHE = 'wk-quick-review-fonts';

const APP_FILES = [
  './',
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'favicon.svg',
  'apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'data/japanese.json',
  'js/api.js',
  'js/cards.js',
  'js/config.js',
  'js/main.js',
  'js/model.js',
  'js/quiz.js',
  'js/storage.js',
  'js/study.js',
  'js/ui.js',
];

const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  // cache: 'reload' bypasses the HTTP cache, so a new version caches new files.
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(APP_FILES.map((url) => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE && key !== FONT_CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

// Network first; the cached copy when offline. Successful responses refresh the cache.
async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    // Opening the app offline at any URL of its scope: the cached page.
    if (request.mode === 'navigate') return cache.match('./');
    throw err;
  }
}

// Fonts never change at a given URL: the cached copy first.
async function cacheFirst(request) {
  const cache = await caches.open(FONT_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin) event.respondWith(networkFirst(request));
  else if (FONT_HOSTS.includes(url.hostname)) event.respondWith(cacheFirst(request));
  // Anything else (WaniKani API, audio, images) is left to the browser.
});
