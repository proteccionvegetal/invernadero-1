'use strict';
const CACHE = 'control-ambiental-v3:' + self.registration.scope;
const ASSETS = ['./','./index.html','./style.css','./app.js','./engine.js','./config.js','./guide.js','./manifest.webmanifest','./documentacion.html','./assets/icon.svg','./assets/hud-telemetria.svg','./assets/icon-192.png','./assets/icon-512.png'];
const URLS = new Set(ASSETS.map(path => new URL(path, self.registration.scope).href));
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('control-ambiental-v') && key.endsWith(':' + self.registration.scope) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !URLS.has(e.request.url)) return;
  e.respondWith(fetch(e.request).then(response => {
    if (!response.ok) return caches.match(e.request, { cacheName: CACHE }).then(cached => cached || response);
    const result = response.clone();
    caches.open(CACHE).then(cache => cache.put(e.request, result)).catch(() => {});
    return response;
  }).catch(() => caches.match(e.request, { cacheName: CACHE })));
});
