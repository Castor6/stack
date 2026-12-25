// Only immutable UI assets belong here. Data and originals always bypass the service worker.
const sw = globalThis as unknown as ServiceWorkerGlobalScope
const cacheName = 'stack-shell-v1'
sw.addEventListener('install', (event) => event.waitUntil(sw.skipWaiting()))
sw.addEventListener('activate', (event) => event.waitUntil(sw.clients.claim()))
sw.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== sw.location.origin || url.pathname.startsWith('/api/'))
    return
  if (!/^\/assets\/[\w.-]+\.(js|css)$/.test(url.pathname) || url.search) return
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName).catch(() => null)
      const hit = await cache?.match(request)
      if (hit) return hit
      const response = await fetch(request)
      if (
        response.ok &&
        cache &&
        /javascript|text\/css/.test(response.headers.get('Content-Type') || '')
      ) {
        await cache.put(request, response.clone()).catch(() => {})
      }
      return response
    })(),
  )
})
