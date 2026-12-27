// Service Worker for Progressive Web App (PWA) installability + basic offline support
// v2: stop precaching the unused 1.4 MB /favicon.png; actually fill the runtime cache.
const CACHE_NAME = 'gym-app-v4'; // v4: never cache /api (purges older caches that may hold API data)

// Small shell assets only (index.html references /icons/favicon-32.png, not /favicon.png)
const PRECACHE = ['/', '/manifest.json', '/icons/favicon-32.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

// Hashed build output and icons never change under the same URL → safe to serve from cache
const isImmutableAsset = (url) =>
  url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/');

// Never cache big media (video/audio use range requests), anything cross-origin, or the API:
// with the same-site /api forward, API answers (member data, sessions, receipts) are
// same-origin and must never be written to disk or served to the next person offline.
const isCacheable = (request, url) =>
  url.origin === self.location.origin &&
  !url.pathname.startsWith('/api/') &&
  !url.pathname.startsWith('/verify/') &&
  !request.headers.has('range') &&
  !/\.(mp4|webm|mov|wav|mp3)$/i.test(url.pathname);

const putInCache = (request, response) => {
  if (response && response.ok && response.type === 'basic') {
    const copy = response.clone();
    caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
  }
  return response;
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!isCacheable(request, url)) return; // let the browser handle it normally

  // Page navigations: network first (always fresh). Each route has its own prerendered HTML
  // (member.html, store.html…), so cache each under its own path — storing every page as '/'
  // made the offline home page show whichever route was visited last.
  if (request.mode === 'navigate') {
    const pageKey = url.pathname.replace(/\/+$/, '') || '/';
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok && res.type === 'basic' && !res.redirected) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(pageKey, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () =>
          (await caches.match(pageKey)) ||
          (await caches.match('/')) ||
          // Nothing cached yet: respondWith(undefined) would throw a TypeError
          new Response(
            '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
            '<title>Offline</title><body style="font-family:sans-serif;text-align:center;padding:3rem">' +
            '<h1>You are offline</h1><p>Check your internet connection and try again.</p>' +
            '<button onclick="location.reload()">Retry</button></body>',
            { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
          ))
    );
    return;
  }

  // Hashed JS/CSS chunks and icons: cache first, then network (and store it)
  if (isImmutableAsset(url)) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((res) => putInCache(request, res)))
    );
    return;
  }

  // Other same-origin GETs (images, manifest): network first, cache as offline fallback
  event.respondWith(
    fetch(request)
      .then((res) => putInCache(request, res))
      .catch(() => caches.match(request))
  );
});

// Open/focus the app when the "installed" notification is tapped
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (new URL(c.url).pathname.startsWith(url) && 'focus' in c) return c.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
