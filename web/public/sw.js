const CACHE_VERSION = 'corefit-ams-shell-v2'
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/corefit-192.png',
  '/corefit-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION)
    await cache.addAll(APP_SHELL_URLS).catch(() => undefined)
    try {
      const res = await fetch('/precache-manifest.json')
      if (res.ok) {
        const data = await res.json()
        if (data && Array.isArray(data.urls) && data.urls.length > 0) {
          await cache.addAll(data.urls).catch(() => undefined)
        }
      }
    } catch {
      // Ignore manifest fetch failure during offline install
    }
  })())
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    )
  )
  self.clients.claim()
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)

  // Never cache authenticated API, Auth, or private Storage requests
  if (
    url.pathname.startsWith('/rest/v1/') ||
    url.pathname.startsWith('/auth/v1/') ||
    url.pathname.startsWith('/storage/v1/')
  ) {
    return
  }

  // App-shell & static asset stale-while-revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(async (cache) => {
        const cached = await cache.match(req)
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.status === 200 && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => undefined)
            }
            return res
          })
          .catch(() => cached)
        return cached || networkPromise
      })
    )
  }
})
