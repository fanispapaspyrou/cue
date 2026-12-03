// Keeps cue's own files, so it opens without internet. It never touches /api: the app saves its own
// data (saved.ts) and knows when that is old. The build fills in the two constants (vite.config.ts).
const FILES = self.BUILD_FILES
const CACHE = 'cue-app-' + self.BUILD_VERSION

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('cue-app-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

/** The newest page if the network answers soon, or else the one kept here. */
async function page(request) {
  const kept = await caches.match('/', { cacheName: CACHE })
  try {
    const res = await fetch(request, kept && { signal: AbortSignal.timeout(4000) })
    return res.ok || !kept ? res : kept
  } catch (error) {
    if (kept) return kept
    throw error
  }
}

self.addEventListener('fetch', (e) => {
  const { request } = e
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return
  if (request.mode === 'navigate') e.respondWith(page(request))
  else if (FILES.includes(url.pathname)) e.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then((kept) => kept ?? fetch(request)))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const url = new URL(e.notification.data ?? '/', location.origin).href
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async ([open]) => {
      if (!open) return self.clients.openWindow(url)
      await open.focus()
      return open.navigate(url)
    }),
  )
})
