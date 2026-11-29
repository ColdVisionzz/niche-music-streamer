// Serves cover art from the Cache API so it survives a new sign-in. Cover URLs carry the
// session's token and salt, which change on every sign-in, so the cache key is id + size only.
// Only versioned IDs are cached: they end in a hash of the image (al-<id>_<16 hex>).
// no eviction; the whole library at a few sizes is tens of MB.
const CACHE = 'covers-v3' // must match COVER_CACHE in src/session.ts; bumped with COVER_REV

self.addEventListener('install', () => self.skipWaiting())
// Older cover caches (another COVER_REV) are deleted.
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('covers-') && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  ),
)

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (url.origin !== location.origin || !/^\/rest\/getCoverArt(\.view)?$/.test(url.pathname)) return
  const id = url.searchParams.get('id') ?? ''
  if (!/_[0-9a-f]{16}$/.test(id)) return
  // Originals (size 0 or none, Now Playing) can be megabytes each; this cache never evicts, so
  // leave them to the browser's HTTP cache, which does.
  if (!Number(url.searchParams.get('size'))) return
  const key = `/covers/${encodeURIComponent(id)}?size=${url.searchParams.get('size') ?? ''}`
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE)
      const hit = await cache.match(key)
      if (hit) return hit
      const res = await fetch(e.request)
      // Never cache 401s, 429s or error bodies.
      if (res.status === 200 && res.headers.get('content-type')?.startsWith('image/')) e.waitUntil(cache.put(key, res.clone()))
      return res
    })(),
  )
})
