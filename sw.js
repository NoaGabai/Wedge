const CACHE = 'wedge-1f3a63b202fd', FILES = ["./","./assets/index-CGu-Lu07.js","./assets/index-D8bkKBnm.css","./assets/rubik-hebrew-400-normal-qZ2gwcVC.woff2","./assets/rubik-hebrew-500-normal-DLqaUaGL.woff2","./assets/rubik-hebrew-600-normal-ChiNOZ7x.woff2","./assets/rubik-latin-400-normal-BIoZfF3N.woff2","./assets/rubik-latin-500-normal-BsWOxDhp.woff2","./assets/rubik-latin-600-normal-Do5HyNCE.woff2","./icon-180.png","./icon-192.png","./icon-512.png","./icon.svg","./manifest.webmanifest"]
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('wedge-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())))
self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting() })
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  e.respondWith(caches.open(CACHE).then(async c => (await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true, ignoreVary: true })) ?? fetch(e.request)))
})
