// The Last.fm scrobble history in the browser: cached in IndexedDB in the
// sidecar's dictionary-encoded form, topped up with only the rows newer than the cache, and
// decoded once for lib/stats.ts. Data and checkpoint are one IndexedDB value, so one put
// writes both and the checkpoint can't get ahead of the data.
import { useEffect, useSyncExternalStore } from 'react'
import type { HistoryStatus, NicheClient, ScrobblePage } from '../api/niche'
import { useApp } from '../AppContext'
import { idbGet, idbSet } from './idb'
import type { Scrobble } from './stats'

export interface HistoryCache {
  user: string
  artists: string[]
  albums: string[]
  tracks: string[]
  rows: Array<[number, number, number, number]>
  state: HistoryStatus
}

/**
 * Adds `page` to `cache` (or starts a new cache), re-indexing the page's dictionaries into the
 * cache's and dropping rows already there ([uts, artist, track]). A cache for another user is
 * replaced. Rows stay newest first.
 */
export function mergeHistory(cache: HistoryCache | undefined, page: ScrobblePage, user: string): HistoryCache {
  const base: HistoryCache = cache && cache.user === user ? cache : { user, artists: [], albums: [], tracks: [], rows: [], state: page.state }
  const dicts = { artists: [...base.artists], albums: [...base.albums], tracks: [...base.tracks] }
  const index = Object.fromEntries((['artists', 'albums', 'tracks'] as const).map((k) => [k, new Map(dicts[k].map((v, i) => [v, i]))])) as Record<keyof typeof dicts, Map<string, number>>
  const at = (k: keyof typeof dicts, v: string) => {
    let i = index[k].get(v)
    if (i === undefined) index[k].set(v, (i = dicts[k].push(v) - 1))
    return i
  }
  const key = (uts: number, a: number, t: number) => `${uts}\0${a}\0${t}`
  const seen = new Set(base.rows.map(([uts, a, , t]) => key(uts, a, t)))
  const added: HistoryCache['rows'] = []
  for (const [uts, a, al, t] of page.rows) {
    const row: [number, number, number, number] = [uts, at('artists', page.artists[a] ?? ''), at('albums', page.albums[al] ?? ''), at('tracks', page.tracks[t] ?? '')]
    const k = key(row[0], row[1], row[3])
    if (seen.has(k)) continue
    seen.add(k)
    added.push(row)
  }
  const rows = added.length ? [...base.rows, ...added].sort((x, y) => y[0] - x[0]) : base.rows
  return { user, ...dicts, rows, state: page.state }
}

/** The rows as objects for lib/stats.ts. */
export const decodeHistory = (c: HistoryCache): Scrobble[] =>
  c.rows.map(([uts, a, al, t]) => ({ uts, artist: c.artists[a] ?? '', album: c.albums[al] ?? '', track: c.tracks[t] ?? '' }))

/**
 * Where to fetch from. While the backfill is still running, older rows keep arriving below the
 * cached ones, so a cache that isn't complete is fetched again in full. Otherwise only the rows
 * newer than the newest cached one.
 */
export const sinceFor = (c: HistoryCache | undefined) => (c?.state.complete && c.rows.length ? c.rows[0]![0] : 0)

// --- the shared store ---

interface State {
  cache?: HistoryCache
  /** Decoded rows, newest first. */
  rows?: Scrobble[]
  configured?: boolean
  error?: Error
  loading: boolean
}

let state: State = { loading: false }
let loadedFor: NicheClient | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const subscribers = new Set<() => void>()
const set = (next: Partial<State>) => {
  state = { ...state, ...next }
  subscribers.forEach((cb) => cb())
}
const KEY = 'lastfm.history'

async function fetchNew(niche: NicheClient, user: string) {
  const page = await niche.lastfmScrobbles(sinceFor(state.cache))
  if (loadedFor !== niche) return
  if (!page.configured) return set({ configured: false, loading: false })
  const cache = mergeHistory(state.cache, page, page.user ?? user)
  const grew = cache.rows !== state.cache?.rows || cache.user !== state.cache?.user
  set({ cache, configured: true, error: undefined, loading: false, ...(grew && { rows: decodeHistory(cache) }) })
  if (grew || cache.state !== state.cache?.state) void idbSet(KEY, cache)
  // Poll while the backfill runs, so the progress line moves and the numbers fill in.
  clearTimeout(timer)
  if (!cache.state.complete) timer = setTimeout(() => void fetchNew(niche, user).catch(() => {}), 10_000)
}

/** Cache first, then a sync on the sidecar, then the new rows. */
async function load(niche: NicheClient, user: string) {
  loadedFor = niche
  set({ loading: true, error: undefined })
  if (!state.cache) {
    const cached = await idbGet<HistoryCache>(KEY)
    if (cached && loadedFor === niche && !state.cache) set({ cache: cached, rows: decodeHistory(cached), configured: true })
  }
  try {
    await fetchNew(niche, user) // the cache's state, at once
    const synced = await niche.lastfmSync()
    if (loadedFor === niche && synced.configured) await fetchNew(niche, user)
  } catch (error) {
    if (loadedFor === niche) set({ error: error as Error, loading: false })
  }
}

/** The scrobble history. Loads once per sign-in; `sync()` asks Last.fm for new scrobbles. */
export function useScrobbleHistory() {
  const { niche, client } = useApp()
  const user = client.credentials.username
  useEffect(() => {
    if (loadedFor !== niche) void load(niche, user)
  }, [niche, user])
  const snapshot = useSyncExternalStore(
    (cb) => {
      subscribers.add(cb)
      return () => subscribers.delete(cb)
    },
    () => state,
  )
  return { ...snapshot, sync: () => void load(niche, user) }
}

/** Forget the in-memory copy, for sign-out. */
export function resetScrobbleHistory() {
  loadedFor = null
  clearTimeout(timer)
  state = { loading: false }
}
