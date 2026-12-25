// What the app keeps on the device: cover art, and once someone keeps music offline (src/lib/offline.ts)
// the songs and the app itself. Only reads the songs and the app's files; the page puts them in.

// Covers survive a new sign-in. Their URLs carry the session's token and salt, which change on
// every sign-in, so the cache key is id + size only.
// Only versioned IDs are cached: they end in a hash of the image (al-<id>_<16 hex>).
// no eviction; the whole library at a few sizes is tens of MB.
const COVERS = 'covers-v3' // must match COVER_CACHE in src/session.ts; bumped with COVER_REV
const AUDIO = 'audio-v1' // must match AUDIO_CACHE in src/lib/offline.ts
const SHELL = 'shell-v1' // must match SHELL_CACHE in src/lib/offline.ts

self.addEventListener('install', () => self.skipWaiting())
// Older cover caches (another COVER_REV) are deleted.
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('covers-') && n !== COVERS).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  ),
)

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (url.origin !== location.origin || e.request.method !== 'GET') return
  if (/^\/rest\/getCoverArt(\.view)?$/.test(url.pathname)) return cover(e, url)
  // Only the songs the page knows are kept say so: every other stream goes past this worker.
  if (url.pathname === '/niche/stream' && url.searchParams.has('kept')) return e.respondWith(song(e.request, url))
  if (e.request.mode === 'navigate' && url.pathname === '/') return e.respondWith(fetch(e.request).catch(() => kept('/index.html')))
  if (/^\/(assets\/|icons\/|favicon\.svg|manifest\.webmanifest)/.test(url.pathname)) e.respondWith(caches.match(url.pathname, { cacheName: SHELL }).then((hit) => hit ?? fetch(e.request)))
})

const kept = async (path) => (await caches.match(path, { cacheName: SHELL })) ?? Response.error()

function cover(e, url) {
  const id = url.searchParams.get('id') ?? ''
  if (!/_[0-9a-f]{16}$/.test(id)) return
  const path = `/covers/${encodeURIComponent(id)}`
  const key = `${path}?size=${url.searchParams.get('size') ?? ''}`
  e.respondWith(
    (async () => {
      const cache = await caches.open(COVERS)
      const hit = await cache.match(key)
      if (hit) return hit
      try {
        const res = await fetch(e.request)
        // Never cache 401s, 429s or error bodies.
        if (res.status === 200 && res.headers.get('content-type')?.startsWith('image/')) e.waitUntil(cache.put(key, res.clone()))
        return res
      } catch (err) {
        // Offline: the same cover at another size beats none.
        const other = await cache.match(path, { ignoreSearch: true })
        if (other) return other
        throw err
      }
    })(),
  )
}

/** A kept song, whole or the range asked for: media elements and the gapless feed both ask for ranges. */
async function song(request, url) {
  const range = request.headers.get('range')
  const hit = await caches.match(`/audio/${encodeURIComponent(url.searchParams.get('id') ?? '')}`, { cacheName: AUDIO })
  if (!hit) {
    // The browser dropped it: the server has it still.
    url.searchParams.delete('kept')
    return fetch(url, { headers: range ? { range } : {}, signal: request.signal })
  }
  const blob = await hit.blob()
  const headers = { 'content-type': hit.headers.get('content-type') ?? 'audio/mpeg', 'accept-ranges': 'bytes' }
  const m = /^bytes=(\d+)-(\d*)$/.exec(range?.trim() ?? '')
  if (!m) return new Response(blob, { headers: { ...headers, 'content-length': String(blob.size) } })
  const start = Number(m[1])
  const end = Math.min(m[2] ? Number(m[2]) : blob.size - 1, blob.size - 1)
  if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${blob.size}` } })
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: { ...headers, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${blob.size}` },
  })
}
