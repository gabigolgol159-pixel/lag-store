'use strict';
/* Guarda so a "casca" da loja para abrir rapido como aplicativo.
   Anuncios, contas e pedidos NUNCA sao guardados aqui: vem sempre do servidor. */
const CACHE = 'lag-store-shell-v3';
const SHELL = ['/', '/index.html', '/style.css?v=3', '/app.js?v=3', '/manifest.webmanifest',
  '/icons/icon.svg', '/icons/icon.svg'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/')) return; // dados sempre da rede/servidor
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        const copy = r.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
        return r;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html')))
  );
});
