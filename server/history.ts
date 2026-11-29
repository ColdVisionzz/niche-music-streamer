// The owner's full scrobble history from Last.fm user.getRecentTracks, stored as
// one JSON row per line in scrobbles.ndjson with a checkpoint in scrobbles-state.json. The
// sidecar only stores and serves rows; the browser aggregates and matches them.
// Rules from the LastFMVisualizer: limit=200, about 1 request per second, backoff with jitter,
// an 8 s timeout, and the JSON `error` field checked even on HTTP 200.
import { readFile, stat } from 'node:fs/promises'
import { writeAtomic } from './store.ts'

const API = 'https://ws.audioscrobbler.com/2.0/'

export interface Scrobble {
  uts: number
  artist: string
  album: string
  track: string
  mbid?: string
}

export interface HistoryState {
  /** Newest and oldest uts stored; 0 when empty. */
  newestUts: number
  oldestUts: number
  /** The backfill reached the start of the history. */
  complete: boolean
}

export const emptyState = (): HistoryState => ({ newestUts: 0, oldestUts: 0, complete: false })

type RawTrack = {
  name?: unknown
  mbid?: unknown
  artist?: { '#text'?: unknown; name?: unknown }
  album?: { '#text'?: unknown }
  date?: { uts?: unknown }
}
type RawPage = { error?: number; message?: string; recenttracks?: { '@attr'?: { totalPages?: string }; track?: RawTrack | RawTrack[] } }

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/**
 * Validates one page. Throws on an error body or a missing list. Drops the now-playing row (no
 * date.uts), rows without artist or title, and impossible times; dedupes within the page.
 * Last.fm returns a single object instead of an array when a page has one track.
 */
export function parsePage(json: unknown, now = Date.now()): { rows: Scrobble[]; totalPages: number } {
  const body = json as RawPage | null
  if (!body || typeof body !== 'object') throw new Error('Last.fm: unexpected response')
  if (body.error !== undefined || !body.recenttracks || typeof body.recenttracks !== 'object')
    throw new Error(`Last.fm error ${body.error ?? '?'}: ${body.message ?? 'unexpected response'}`)
  const seen = new Set<string>()
  const rows: Scrobble[] = []
  for (const t of [body.recenttracks.track ?? []].flat()) {
    const uts = Number(t?.date?.uts)
    if (!Number.isInteger(uts) || uts <= 0 || uts > now / 1000 + 86400) continue
    const artist = str(t.artist?.['#text']) || str(t.artist?.name)
    const track = str(t.name)
    if (!artist || !track) continue
    const key = rowKey({ uts, artist, track })
    if (seen.has(key)) continue
    seen.add(key)
    const mbid = str(t.mbid)
    rows.push({ uts, artist, album: str(t.album?.['#text']), track, ...(mbid && { mbid }) })
  }
  return { rows, totalPages: Number(body.recenttracks['@attr']?.totalPages) || 0 }
}

/** Identity of a scrobble. A JSON array, so a "|" in a name can't make two rows collide. */
export const rowKey = (s: Pick<Scrobble, 'uts' | 'artist' | 'track'>) => JSON.stringify([s.uts, s.artist, s.track])

/** Rows newer than `since`, dictionary-encoded: `rows` are [uts, artistIdx, albumIdx, trackIdx]. */
export function encodeSince(rows: Scrobble[], since: number) {
  const dicts = { artists: [] as string[], albums: [] as string[], tracks: [] as string[] }
  const idx = { artists: new Map<string, number>(), albums: new Map<string, number>(), tracks: new Map<string, number>() }
  const at = (kind: keyof typeof dicts, v: string) => {
    let i = idx[kind].get(v)
    if (i === undefined) idx[kind].set(v, (i = dicts[kind].push(v) - 1))
    return i
  }
  const out: Array<[number, number, number, number]> = []
  for (const r of rows) if (r.uts > since) out.push([r.uts, at('artists', r.artist), at('albums', r.album), at('tracks', r.track)])
  return { ...dicts, rows: out }
}

type Wait = (ms: number) => Promise<unknown>
const sleep: Wait = (ms) => new Promise((r) => setTimeout(r, ms))
const RETRY_CODES = new Set([8, 11, 16, 29])

/** One page of user.getRecentTracks. Retries temporary failures twice with jittered backoff. */
export async function fetchRecentPage(
  apiKey: string,
  user: string,
  range: { from?: number; to?: number; page?: number },
  fetchFn: typeof fetch = fetch,
  wait: Wait = sleep,
): Promise<{ rows: Scrobble[]; totalPages: number }> {
  const q = new URLSearchParams({ method: 'user.getrecenttracks', user, limit: '200', extended: '0', page: String(range.page ?? 1), api_key: apiKey, format: 'json' })
  if (range.from) q.set('from', String(range.from))
  if (range.to) q.set('to', String(range.to))
  for (let attempt = 0; ; attempt++) {
    let status = 0
    let json: RawPage | null = null
    try {
      const res = await fetchFn(`${API}?${q}`, { signal: AbortSignal.timeout(8000) })
      status = res.status
      json = (await res.json().catch(() => null)) as RawPage | null
    } catch {
      // Network failure or timeout: temporary.
    }
    const code = json?.error
    const retryable = status === 0 || status === 429 || status >= 500 || (code !== undefined && RETRY_CODES.has(code)) || !json
    if (code === undefined && status >= 200 && status < 300 && json) return parsePage(json)
    if (!retryable || attempt >= 2) {
      if (json) return parsePage(json) // throws with Last.fm's own message
      throw new Error(status ? `Last.fm: HTTP ${status}` : 'Last.fm: not reachable')
    }
    await wait(1000 * 2 ** attempt * (1 + Math.random() * 0.5))
  }
}

export interface HistoryStatus extends HistoryState {
  total: number
  syncedAt: string | null
  error: string | null
  running: 'backfill' | 'update' | null
}

/**
 * The stored history. Every job (backfill and updates) runs through one queue, so the newest
 * and oldest edges never race. Rows stay in memory, sorted newest first. The data file is
 * rewritten atomically, then the checkpoint, so the checkpoint is never ahead of the data.
 * During the backfill the file is rewritten at most every `flushEvery` pages.
 */
export class History {
  rows: Scrobble[] = []
  state: HistoryState = emptyState()
  syncedAt: string | null = null
  error: string | null = null
  running: HistoryStatus['running'] = null
  #keys = new Set<string>()
  #queue: Promise<unknown> = Promise.resolve()
  #pending: Promise<void> | null = null
  dataPath: string
  statePath: string
  fetchPage: (range: { from?: number; to?: number; page?: number }) => Promise<{ rows: Scrobble[]; totalPages: number }>
  gapMs: number
  flushEvery: number

  constructor(opts: { dataPath: string; statePath: string; fetchPage: History['fetchPage']; gapMs?: number; flushEvery?: number }) {
    this.dataPath = opts.dataPath
    this.statePath = opts.statePath
    this.fetchPage = opts.fetchPage
    this.gapMs = opts.gapMs ?? 1000
    this.flushEvery = opts.flushEvery ?? 10
  }

  /** Reads the files. A torn last line (a crash during an older append) is skipped. */
  async load() {
    let text = ''
    try {
      text = await readFile(this.dataPath, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    const rows: Scrobble[] = []
    for (const line of text.split('\n')) {
      if (!line) continue
      try {
        const r = JSON.parse(line) as Scrobble
        if (Number.isInteger(r.uts) && typeof r.artist === 'string' && typeof r.track === 'string') rows.push({ ...r, album: str(r.album) })
      } catch {
        // skip
      }
    }
    this.#keys.clear()
    this.rows = []
    this.#add(rows)
    try {
      const st = JSON.parse(await readFile(this.statePath, 'utf8')) as HistoryState
      this.state = { ...emptyState(), ...st }
      this.syncedAt = (await stat(this.statePath)).mtime.toISOString()
    } catch {
      this.state = this.#edges(false)
    }
    // Never trust a checkpoint beyond the rows actually on disk.
    const edges = this.#edges(this.state.complete)
    if (edges.newestUts < this.state.newestUts || edges.oldestUts > this.state.oldestUts) this.state = edges
  }

  status(): HistoryStatus {
    return { ...this.state, total: this.rows.length, syncedAt: this.syncedAt, error: this.error, running: this.running }
  }

  /** Adds rows not seen before; returns how many were new. Keeps newest first. */
  #add(rows: Scrobble[]): number {
    const fresh = rows.filter((r) => {
      const k = rowKey(r)
      if (this.#keys.has(k)) return false
      this.#keys.add(k)
      return true
    })
    if (fresh.length) this.rows = [...this.rows, ...fresh].sort((a, b) => b.uts - a.uts)
    return fresh.length
  }

  #edges(complete: boolean): HistoryState {
    return { newestUts: this.rows[0]?.uts ?? 0, oldestUts: this.rows.at(-1)?.uts ?? 0, complete }
  }

  async #flush(complete: boolean) {
    await writeAtomic(this.dataPath, this.rows.map((r) => JSON.stringify(r)).join('\n') + (this.rows.length ? '\n' : ''))
    const st = this.#edges(complete)
    await writeAtomic(this.statePath, JSON.stringify(st, null, 2) + '\n')
    this.state = st
    this.syncedAt = new Date().toISOString()
  }

  #run(kind: 'backfill' | 'update', job: () => Promise<void>): Promise<void> {
    const run = this.#queue.then(async () => {
      this.running = kind
      try {
        await job()
        this.error = null
      } catch (err) {
        this.error = (err as Error).message
      } finally {
        this.running = null
      }
    })
    this.#queue = run
    return run
  }

  /** Fetches scrobbles newer than the newest stored one. Concurrent calls share one run. */
  update(): Promise<void> {
    this.#pending ??= this.#run('update', async () => {
      this.#pending = null
      if (!this.rows.length) return this.#backfillOnce()
      const from = this.state.newestUts + 1
      const got: Scrobble[] = []
      for (let page = 1, pages = 1; page <= pages; page++) {
        if (page > 1) await sleep(this.gapMs)
        const res = await this.fetchPage({ from, page })
        got.push(...res.rows)
        pages = res.totalPages
      }
      // Stored only once every page is in, so a failure never leaves a gap below newestUts.
      if (this.#add(got)) await this.#flush(this.state.complete)
      else this.syncedAt = new Date().toISOString()
    })
    return this.#pending
  }

  /** Walks back from the oldest stored scrobble, newest first, until a page adds nothing new. */
  backfill(): Promise<void> {
    return this.#run('backfill', () => this.#backfillOnce())
  }

  async #backfillOnce() {
    if (this.state.complete) return
    let unflushed = 0
    try {
      for (;;) {
        // page=1 with to=<oldest>, not page numbers: new scrobbles during the run shift every page.
        // `to` may or may not be inclusive; the dedupe covers both.
        const res = await this.fetchPage(this.rows.length ? { to: this.state.oldestUts || this.rows.at(-1)!.uts } : {})
        const added = this.#add(res.rows)
        if (!added) {
          unflushed = 0
          await this.#flush(true)
          return
        }
        this.state = { ...this.#edges(false), complete: false }
        if (++unflushed >= this.flushEvery) {
          await this.#flush(false)
          unflushed = 0
        }
        await sleep(this.gapMs)
      }
    } finally {
      if (unflushed) await this.#flush(false)
    }
  }
}
