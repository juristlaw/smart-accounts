// sw.js — عمل أوفلاين: التطبيق كله يُخزَّن على الجهاز
const CACHE = 'smart-accounts-v8'; // ارفع الرقم مع كل تحديث للملفات
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/db.js',
  './js/auth.js',
  './js/ui.js',
  './js/format.js',
  './js/nav.js',
  './js/audit-engine.js',
  './js/views/invoices.js',
  './js/views/payments.js',
  './js/views/reports.js',
  './js/xlsx.js',
  './js/gemini.js',
  './js/views/capture.js',
  './js/views/home.js',
  './js/views/suppliers.js',
  './js/views/customers.js',
  './js/views/audit.js',
  './js/views/settings.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './fonts/cairo-arabic.woff2',
  './fonts/cairo-latin.woff2',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(ASSETS.map((u) => cache.add(new Request(u, { cache: 'reload' }))));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(CACHE);
        cache.put('./index.html', fresh.clone());
        return fresh;
      } catch (_) {
        const cache = await caches.open(CACHE);
        return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
      }
    })());
    return;
  }

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok) cache.put(req, fresh.clone());
      return fresh;
    } catch (_) {
      return Response.error();
    }
  })());
});
