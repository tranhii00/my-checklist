const CACHE_NAME = 'my-checklist-v2.8.0';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './vault-crypto.js',
  './gym-data.js',
  './gym-images.js',
  './task-tools.js',
  './app.js',
  './ios-widget/ChecklistWidget.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.map((key) => (key !== CACHE_NAME ? caches.delete(key) : null))))
      .then(() => self.clients.claim())
  );
});

function fetchWithTimeout(request, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Network timeout')), timeoutMs);
    fetch(request)
      .then((response) => {
        clearTimeout(timer);
        resolve(response);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // NEVER cache Vault API, Cloudflare Workers, or remote tunnel API responses!
  if (
    url.hostname.endsWith('.workers.dev') ||
    url.hostname.endsWith('.trycloudflare.com') ||
    url.hostname.includes('api.github.com') ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }

  const isNavigation = request.mode === 'navigate';
  const pathname = url.pathname;
  const isCodeAsset =
    pathname.endsWith('.html') ||
    pathname.endsWith('.js') ||
    pathname.endsWith('.css') ||
    pathname === '/' ||
    pathname.endsWith('/');

  if (isNavigation || isCodeAsset) {
    event.respondWith(
      fetchWithTimeout(request, 2500)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedResponse = await caches.match(request);
          if (cachedResponse) return cachedResponse;
          if (isNavigation) {
            return (await caches.match('./index.html')) || (await caches.match('./'));
          }
          return new Response('Ngoại tuyến: Không thể nạp trang này.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
        })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);
      return cachedResponse || fetchPromise;
    })
  );
});
