// niche sidecar: storage and Last.fm reads for the app. Caddy proxies /niche/*
// here. Nothing here reads the library: matching happens in the browser. It also relays audio
// through Navidrome's own stream endpoint, without the ID3 tag (stream.ts).
import { copyFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { albumId, applyRating, emptyAlbumFile, HttpError, rating, ratingBatch, rekey, snapshot, type AlbumFile, type Snapshot } from './albums.ts'
import { createAdmin, redact } from './admin.ts'
import { makeAuth, needsAdmin } from './auth.ts'
import { encodeSince, fetchRecentPage, History } from './history.ts'
import { fetchRecentTracks, fetchTopAlbums, fetchTopTracks, type LastfmAlbum, type LastfmRecent, type LastfmTrack } from './lastfm.ts'
import { parseSize } from './perf.ts'
import { BATCH, coverIds, emptyPlaceholders, fetchPlaceholder, merge, PX, type PlaceholderFile } from './placeholders.ts'
import { JsonFile } from './store.ts'
import { createStreamRelay } from './stream.ts'

const NAVIDROME = process.env.NAVIDROME_URL ?? 'http://navidrome:4533'
const PORT = Number(process.env.PORT ?? 3000)
const DATA = process.env.DATA_DIR ?? '/data'

const auth = makeAuth(NAVIDROME)
const streams = createStreamRelay(NAVIDROME)

type Listened = Snapshot & { at: string }
const listened = new JsonFile<AlbumFile<Listened>>(join(DATA, 'listened.json'), emptyAlbumFile)
type Rating = Snapshot & { rating: number; at: string }
const ratings = new JsonFile<AlbumFile<Rating>>(join(DATA, 'ratings.json'), emptyAlbumFile)
const placeholders = new JsonFile<PlaceholderFile>(join(DATA, 'placeholders.json'), emptyPlaceholders)

// Last.fm album and track play counts: refreshed at start, every 6 hours and on request; one
// refresh at a time, and within it one request at a time.
const LASTFM_KEY = process.env.LASTFM_APIKEY ?? ''
const LASTFM_USER = process.env.LASTFM_USER ?? ''
interface LastfmFile {
  user: string
  fetchedAt: string | null
  albums: LastfmAlbum[]
}
interface LastfmTracksFile {
  user: string
  fetchedAt: string | null
  tracks: LastfmTrack[]
}
const lastfm = new JsonFile<LastfmFile>(join(DATA, 'lastfm-albums.json'), () => ({ user: LASTFM_USER, fetchedAt: null, albums: [] }))
const lastfmTracks = new JsonFile<LastfmTracksFile>(join(DATA, 'lastfm-tracks.json'), () => ({ user: LASTFM_USER, fetchedAt: null, tracks: [] }))
let lastfmError: string | null = null
let refreshing: Promise<void> | null = null
const REFRESH_EVERY = 6 * 60 * 60_000
const jobs = { refreshStartedAt: 0, nextRefreshAt: 0, nextHistoryAt: 0, recentAt: 0 }

function refreshLastfm(): Promise<void> {
  if (!LASTFM_KEY || !LASTFM_USER) return Promise.resolve()
  refreshing ??= (async () => {
    jobs.refreshStartedAt = Date.now()
    const albums = await fetchTopAlbums(LASTFM_KEY, LASTFM_USER)
    await lastfm.update(() => ({ user: LASTFM_USER, fetchedAt: new Date().toISOString(), albums }))
    const tracks = await fetchTopTracks(LASTFM_KEY, LASTFM_USER)
    await lastfmTracks.update(() => ({ user: LASTFM_USER, fetchedAt: new Date().toISOString(), tracks }))
    lastfmError = null
    console.log(`last.fm: ${albums.length} albums, ${tracks.length} tracks for ${LASTFM_USER}`)
  })()
    .catch((err: Error) => {
      lastfmError = err.message
      console.error('last.fm refresh failed:', err.message)
    })
    .finally(() => (refreshing = null))
  return refreshing
}
void refreshLastfm()
jobs.nextRefreshAt = Date.now() + REFRESH_EVERY
setInterval(() => {
  jobs.nextRefreshAt = Date.now() + REFRESH_EVERY
  void refreshLastfm()
}, REFRESH_EVERY).unref()

// Recent scrobbles change all the time: kept in memory for a minute per limit, never on disk.
const recentCache = new Map<number, { at: number; tracks: Promise<LastfmRecent[]> }>()
async function recentTracks(limit: number): Promise<{ fetchedAt: string; tracks: LastfmRecent[] }> {
  const hit = recentCache.get(limit)
  if (hit && Date.now() - hit.at < 60_000) return { fetchedAt: new Date(hit.at).toISOString(), tracks: await hit.tracks }
  const entry = { at: Date.now(), tracks: fetchRecentTracks(LASTFM_KEY, LASTFM_USER, limit) }
  jobs.recentAt = entry.at
  recentCache.set(limit, entry)
  entry.tracks.catch(() => recentCache.get(limit) === entry && recentCache.delete(limit)) // never cache a failure
  return { fetchedAt: new Date(entry.at).toISOString(), tracks: await entry.tracks }
}

// The full scrobble history: backfilled newest first at start until complete,
// then updated every 5 minutes and when the Last.fm tab opens.
const history = new History({
  dataPath: join(DATA, 'scrobbles.ndjson'),
  statePath: join(DATA, 'scrobbles-state.json'),
  fetchPage: (range) => fetchRecentPage(LASTFM_KEY, LASTFM_USER, range),
})
if (LASTFM_KEY && LASTFM_USER)
  void history.load().then(
    () => {
      void history.backfill().then(() => console.log(`last.fm history: ${history.rows.length} scrobbles${history.error ? `, ${history.error}` : ''}`))
      jobs.nextHistoryAt = Date.now() + 5 * 60_000
      setInterval(() => {
        jobs.nextHistoryAt = Date.now() + 5 * 60_000
        void history.update()
      }, 5 * 60_000).unref()
    },
    (err: Error) => console.error('last.fm history: cannot read the stored files:', err.message),
  )

const iso = (ms: number) => (ms ? new Date(ms).toISOString() : null)
const admin = createAdmin({
  navidrome: NAVIDROME,
  dataDir: DATA,
  imageCacheDir: process.env.IMAGE_CACHE_DIR ?? '/navcache/images',
  imageCacheLimit: parseSize(process.env.IMAGE_CACHE_SIZE ?? ''),
  // Whether the key is set, never its value.
  lastfm: () => ({
    configured: { apiKey: !!LASTFM_KEY, user: !!LASTFM_USER },
    counts: { startedAt: iso(jobs.refreshStartedAt), running: !!refreshing, nextAt: iso(jobs.nextRefreshAt), error: lastfmError && redact(lastfmError) },
    recent: { fetchedAt: iso(jobs.recentAt) },
    history: { ...history.status(), error: history.error && redact(history.error), nextAt: iso(jobs.nextHistoryAt) },
  }),
})

const MAX_BODY = 1 << 20

async function readJson(req: IncomingMessage): Promise<unknown> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY) throw new HttpError(413, 'request body too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid JSON')
  }
}

// A handler returns [status, body] to send as JSON, or a status when it has answered itself.
type Handler = (req: IncomingMessage, match: RegExpMatchArray, res: ServerResponse) => Promise<[number, unknown] | number>

const ID = '([^/]+)'
const routes: Array<[method: string, path: RegExp, handler: Handler]> = [
  ['GET', /^\/niche\/health$/, async () => [200, { status: 'ok' }]],

  // Audio without the leading ID3 tag (stream.ts). Resolves once the headers are sent, so the
  // request log shows the time to first byte, not how long the listener took to download.
  [
    'GET',
    /^\/niche\/stream$/,
    async (req, _match, res) => {
      try {
        return await streams.serve(new URL(req.url ?? '/', 'http://niche').searchParams, req.headers.range, res)
      } catch (err) {
        if (res.headersSent) throw err
        throw new HttpError(502, 'cannot stream from Navidrome')
      }
    },
  ],

  ['GET', /^\/niche\/listened$/, async () => [200, await listened.read()]],
  [
    'PUT',
    new RegExp(`^/niche/listened/${ID}$`),
    async (req, [, raw]) => {
      const id = albumId(raw!)
      const entry: Listened = { at: new Date().toISOString(), ...snapshot(await readJson(req)) }
      await listened.update((f) => void (f.albums[id] = entry))
      return [200, entry]
    },
  ],
  [
    'DELETE',
    new RegExp(`^/niche/listened/${ID}$`),
    async (_req, [, raw]) => {
      const id = albumId(raw!)
      await listened.update((f) => void delete f.albums[id])
      return [200, {}]
    },
  ],

  ['GET', /^\/niche\/ratings$/, async () => [200, await ratings.read()]],
  [
    'PUT',
    new RegExp(`^/niche/ratings/${ID}$`),
    async (req, [, raw]) => {
      const id = albumId(raw!)
      const body = (await readJson(req)) as { rating?: unknown }
      const change = { id, rating: rating(body?.rating), snap: snapshot(body) }
      const at = new Date().toISOString()
      const file = await ratings.update((f) => applyRating(f, change, at))
      return [200, file.albums[id] ?? {}]
    },
  ],
  // The RYM import: a timestamped backup of ratings.json first, so an import can be undone.
  [
    'PUT',
    /^\/niche\/ratings$/,
    async (req) => {
      const batch = ratingBatch(await readJson(req))
      const backup = join(DATA, `ratings.backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
      // backup is taken just before the queued write; fine for one user.
      await copyFile(ratings.path, backup).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err
      })
      const at = new Date().toISOString()
      await ratings.update((f) => batch.forEach((c) => applyRating(f, c, at)))
      return [200, { applied: batch.length, backup: backup.split('/').pop() }]
    },
  ],

  // Raw rows; the client matches them. `configured: false` or an `error` means: fall back to
  // Navidrome's own play counts. Stale rows are still returned with an error.
  [
    'GET',
    /^\/niche\/lastfm\/albums$/,
    async () => {
      if (!LASTFM_KEY || !LASTFM_USER) return [200, { configured: false, fetchedAt: null, albums: [] }]
      const file = await lastfm.read()
      return [200, { configured: true, ...file, ...(lastfmError && { error: lastfmError }) }]
    },
  ],
  [
    'GET',
    /^\/niche\/lastfm\/tracks$/,
    async () => {
      if (!LASTFM_KEY || !LASTFM_USER) return [200, { configured: false, fetchedAt: null, tracks: [] }]
      const file = await lastfmTracks.read()
      return [200, { configured: true, ...file, ...(lastfmError && { error: lastfmError }) }]
    },
  ],
  // The latest scrobbles, ?limit=1..200 (default 50). Errors come back as `error`, not a status,
  // so the app can say why the section is empty.
  [
    'GET',
    /^\/niche\/lastfm\/recent$/,
    async (req) => {
      if (!LASTFM_KEY || !LASTFM_USER) return [200, { configured: false, fetchedAt: null, tracks: [] }]
      const limit = Math.min(200, Math.max(1, Math.trunc(Number(new URL(req.url ?? '/', 'http://niche').searchParams.get('limit') ?? 50)) || 50))
      try {
        return [200, { configured: true, user: LASTFM_USER, ...(await recentTracks(limit)) }]
      } catch (err) {
        return [200, { configured: true, fetchedAt: null, tracks: [], error: (err as Error).message }]
      }
    },
  ],
  // Scrobbles newer than ?since=<uts>, dictionary-encoded (see history.ts). No aggregation here.
  [
    'GET',
    /^\/niche\/lastfm\/scrobbles$/,
    async (req) => {
      if (!LASTFM_KEY || !LASTFM_USER) return [200, { configured: false, artists: [], albums: [], tracks: [], rows: [], state: history.status() }]
      const since = Math.max(0, Math.trunc(Number(new URL(req.url ?? '/', 'http://niche').searchParams.get('since') ?? 0)) || 0)
      return [200, { configured: true, user: LASTFM_USER, ...encodeSince(history.rows, since), state: history.status() }]
    },
  ],
  // Fetch new scrobbles now. Waits up to 10 s; while the backfill runs it only queues the update.
  [
    'POST',
    /^\/niche\/lastfm\/sync$/,
    async () => {
      if (!LASTFM_KEY || !LASTFM_USER) return [200, { configured: false, state: history.status() }]
      await Promise.race([history.update(), new Promise((r) => setTimeout(r, 10_000))])
      return [200, { configured: true, state: history.status() }]
    },
  ],
  [
    'POST',
    /^\/niche\/lastfm\/refresh$/,
    async () => {
      await refreshLastfm()
      return [200, { fetchedAt: (await lastfm.read()).fetchedAt, error: lastfmError }]
    },
  ],

  // Admin only: `handle` checks adminRole before these run (see needsAdmin).
  ['GET', /^\/niche\/admin\/status$/, async (req) => [200, await admin.status(new URL(req.url ?? '/', 'http://niche').searchParams)]],
  ['GET', /^\/niche\/admin\/history$/, async () => [200, { samples: admin.history() }]],

  // Blurred stand-ins for covers (placeholders.ts). Anyone reads; a POST is admin-only (needsAdmin).
  ['GET', /^\/niche\/placeholders$/, async () => [200, await placeholders.read()]],
  // The body lists every cover id the library has. Entries for others are dropped, and up to
  // BATCH missing ones are fetched from Navidrome with the caller's own credentials.
  [
    'POST',
    /^\/niche\/placeholders$/,
    async (req) => {
      const ids = coverIds(await readJson(req))
      const have = (await placeholders.read()).covers
      const missing = ids.filter((id) => !Object.hasOwn(have, id))
      const creds = new URL(req.url ?? '/', 'http://niche').searchParams
      const added: Record<string, string> = {}
      for (const id of missing.slice(0, BATCH)) {
        const q = new URLSearchParams({ u: creds.get('u') ?? '', t: creds.get('t') ?? '', s: creds.get('s') ?? '', v: '1.16.1', c: 'niche', id, size: String(PX) })
        try {
          added[id] = await fetchPlaceholder(`${NAVIDROME}/rest/getCoverArt.view?${q}`)
        } catch {
          /* Navidrome unreachable: tried again on the next batch */
        }
      }
      await placeholders.update((f) => merge(f, ids, added))
      return [200, { covers: added, remaining: missing.length - Object.keys(added).length }]
    },
  ],

  // An album id changed after a retag; the client found the new one by snapshot.
  [
    'POST',
    /^\/niche\/rekey$/,
    async (req) => {
      const moves = await readJson(req)
      let moved = 0
      for (const file of [listened, ratings]) await file.update((f) => void (moved += rekey(f, moves)))
      return [200, { moved }]
    },
  ],
]

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** `who.user` is set once the credentials are accepted, for the perf tab's users. */
async function handle(req: IncomingMessage, res: ServerResponse, who: { user?: string }): Promise<number> {
  const url = new URL(req.url ?? '/', 'http://niche')
  const found = routes.map(([m, re, h]) => [m, url.pathname.match(re), h] as const).filter(([, match]) => match)
  if (!found.length) return send(res, 404, { error: 'not found' }), 404
  const route = found.find(([m]) => m === req.method)
  if (!route) return send(res, 405, { error: 'method not allowed' }), 405

  const checked = await auth(url.searchParams)
  if (checked === 'unavailable') return send(res, 503, { error: 'cannot reach Navidrome to check credentials' }), 503
  if (checked === 'denied') return send(res, 401, { error: 'unauthorised' }), 401
  who.user = url.searchParams.get('u') ?? undefined
  if (needsAdmin(req.method ?? '', url.pathname)) {
    const role = await auth.admin(url.searchParams)
    if (role === 'unavailable') return send(res, 503, { error: 'cannot reach Navidrome to check credentials' }), 503
    if (role === 'denied') return send(res, 401, { error: 'unauthorised' }), 401
    if (role === 'forbidden') return send(res, 403, { error: 'admins only' }), 403
  }

  try {
    const out = await route[2](req, route[1]!, res)
    if (typeof out === 'number') return out
    const [status, body] = out
    send(res, status, body)
    return status
  } catch (err) {
    if (!(err instanceof HttpError)) throw err
    send(res, err.status, { error: err.message })
    return err.status
  }
}

createServer(async (req, res) => {
  const start = performance.now()
  // Log method, path (never the query: it holds the credentials), status and duration.
  const path = (req.url ?? '').split('?')[0]
  let status = 500
  const who: { user?: string } = {}
  try {
    status = await handle(req, res, who)
  } catch (err) {
    console.error(`${req.method} ${path} failed:`, err instanceof Error ? err.message : err)
    if (!res.headersSent) send(res, 500, { error: 'internal error' })
  }
  const ms = Math.round(performance.now() - start)
  // Unknown paths share one row, so junk requests can't flood the perf tab's route table.
  admin.record(req.method ?? '', routes.some(([, re]) => re.test(path ?? '')) ? (path ?? '') : '(unknown path)', status, ms, who.user)
  console.log(`${req.method} ${path} ${status} ${ms}ms`) // never the user
}).listen(PORT, () => console.log(`niche listening on :${PORT}`))
