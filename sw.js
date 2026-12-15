const CACHE = 'compraaqui-v1';
const ASSETS = [
  './', './index.html', './manifest.webmanifest',
  './icon.svg', './icon-192.png', './icon-512.png', './apple-touch-icon.png',
  './sync.js'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return;
  /* A API é sempre rede: nada de menu/pedidos em cache. */
  if (u.pathname.startsWith('/api/')) return;
  /* A interface vem sempre da rede (com fallback offline), para as
     atualizações aparecerem logo depois de um deploy. */
  const fresco = e.request.mode === 'navigate' || /\/(index\.html|sync\.js)$/.test(u.pathname) || u.pathname === '/manifest.webmanifest';
  if (fresco) {
    e.respondWith(
      fetch(e.request).then(resp => {
        const copia = resp.clone();
        caches.open(CACHE).then(c => c.put(e.request, copia));
        return resp;
      }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(r =>
      r || fetch(e.request).then(resp => {
        const copia = resp.clone();
        caches.open(CACHE).then(c => c.put(e.request, copia));
        return resp;
      }).catch(() => Promise.reject())
    )
  );
});

/* Notificações push (novos pedidos), mesmo com a app fechada. */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) {}
  const titulo = d.titulo || 'COMPRA AQUI';
  e.waitUntil(self.registration.showNotification(titulo, {
    body: d.corpo || '',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: 'compraaqui-pedido',
    data: { url: d.url || './' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    for (const c of cs) if ('focus' in c) return c.focus();
    return clients.openWindow(url);
  }));
});
