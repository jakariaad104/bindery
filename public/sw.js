// Lets Bindery open without a connection. Only the app's own files are stored, never
// anything a person opens in it.
const CACHE = 'bindery-1'
// Some servers mark files as varying by origin, which would stop the stored copy from being found.
const ANY = { ignoreVary: true }

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['./', './icon.svg', './manifest.webmanifest'])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()))
})

self.addEventListener('message', (event) => {
  // The page sends the list of its own code files, so every tool works offline and not just those already used.
  if (Array.isArray(event.data?.files)) {
    event.waitUntil(caches.open(CACHE).then(async (cache) => {
      const wanted = new Set(event.data.files.map((file) => new URL(file, self.registration.scope).href))
      for (const request of await cache.keys()) {
        if (new URL(request.url).pathname.includes('/assets/') && !wanted.has(request.url)) await cache.delete(request)
      }
      for (const url of wanted) if (!(await cache.match(url, ANY))) await cache.add(url).catch(() => {})
    }))
  }
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return
  const store = async (response) => {
    if (response.ok) await (await caches.open(CACHE)).put(request, response.clone())
    return response
  }
  if (url.pathname.endsWith('/offline.json')) return
  if (request.mode === 'navigate') {
    // The page itself comes from the network when there is one, so updates arrive straight away.
    event.respondWith(fetch(request).then(store).catch(async () => (await caches.match(request, ANY)) ?? caches.match('./', ANY)))
  } else {
    event.respondWith(caches.match(request, ANY).then((hit) => hit ?? fetch(request).then(store)))
  }
})
