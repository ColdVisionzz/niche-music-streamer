// The signed-in user's play history in the browser (before that, the Last.fm
// history): cached in IndexedDB per user in the sidecar's dictionary-encoded
// form, topped up with only the newer rows, and decoded once for lib/stats.ts. Data and
// checkpoint are one IndexedDB value, so one put writes both.
import { useEffect, useSyncExternalStore } from 'react'
import type { NicheClient, Play, PlayPage } from '../api/niche'
import { useApp } from '../AppContext'
import { idbDelete, idbGet, idbSet } from './idb'
import type { Scrobble } from './stats'

export interface HistoryCache {
  user: string
  artists: string[]
  albums: string[]
  tracks: string[]
  rows: Array<[number, number, number, number]>
}

/**
 * Adds `page` to `cache` (or starts a new cache), re-indexing the page's dictionaries into the
 * cache's and dropping rows already there ([uts, artist, track]). A cache for another user is
 * replaced. Rows stay newest first.
 */
export function mergeHistory(cache: HistoryCache | undefined, page: Omit<PlayPage, 'user'>, user: string): HistoryCache {
  const base: HistoryCache = cache && cache.user === user ? cache : { user, artists: [], albums: [], tracks: [], rows: [] }
  const dicts = { artists: [...base.artists], albums: [...base.albums], tracks: [...base.tracks] }
  const index = Object.fromEntries((['artists', 'albums', 'tracks'] as const).map((k) => [k, new Map(dicts[k].map((v, i) => [v, i]))])) as Record<keyof typeof dicts, Map<string, number>>
  const at = (k: keyof typeof dicts, v: string) => {
    let i = index[k].get(v)
    if (i === undefined) index[k].set(v, (i = dicts[k].push(v) - 1))
    return i
  }
  // Each of the page's dictionary entries looked up once, on its first row (so the dictionaries
  // come out in the same order), not three strings per row: a first sign-in brings tens of thousands of rows.
  const seenAt = { artists: [] as number[], albums: [] as number[], tracks: [] as number[] }
  const from = (k: keyof typeof dicts, i: number) => (seenAt[k][i] ??= at(k, page[k][i] ?? ''))
  const key = (uts: number, a: number, t: number) => `${uts}\0${a}\0${t}`
  // Only cached rows as new as the page's oldest can be in it (rows are newest first): a top-up
  // or a new play no longer keys the whole history.
  const oldest = page.rows.reduce((m, r) => Math.min(m, r[0]), Infinity)
  const seen = new Set<string>()
  for (const [uts, a, , t] of base.rows) {
    if (uts < oldest) break
    seen.add(key(uts, a, t))
  }
  const added: HistoryCache['rows'] = []
  for (const [uts, a, al, t] of page.rows) {
    const row: [number, number, number, number] = [uts, from('artists', a), from('albums', al), from('tracks', t)]
    const k = key(row[0], row[1], row[3])
    if (seen.has(k)) continue
    seen.add(k)
    added.push(row)
  }
  if (!added.length && base.user === user && cache) return cache
  const rows = added.length ? [...base.rows, ...added].sort((x, y) => y[0] - x[0]) : base.rows
  return { user, ...dicts, rows }
}

/** The rows as objects for lib/stats.ts. */
export const decodeHistory = (c: HistoryCache): Scrobble[] =>
  c.rows.map(([uts, a, al, t]) => ({ uts, artist: c.artists[a] ?? '', album: c.albums[al] ?? '', track: c.tracks[t] ?? '' }))

/** One play as a page of one row, for mergeHistory. */
export const pageOf = (p: Play): Omit<PlayPage, 'user'> => ({ artists: [p.artist], albums: [p.album], tracks: [p.track], rows: [[p.uts, 0, 0, 0]] })

/**
 * Where to fetch from: the newest cached play, less two weeks. A play is stored with its start
 * time, so one another device could only report later (player/outbox.ts) can sit well below the
 * newest cached row; the overlap picks it up, and mergeHistory drops the rows already cached.
 */
export const OVERLAP = 14 * 86400
export const sinceFor = (c: HistoryCache | undefined) => (c?.rows.length ? Math.max(0, c.rows[0]![0] - OVERLAP) : 0)

/** Anyone's full history, for the admin tab. Not cached. */
export async function fetchPlays(niche: NicheClient, user: string): Promise<Scrobble[]> {
  return decodeHistory(mergeHistory(undefined, await niche.adminPlays(user), user))
}

// --- the shared store ---

interface State {
  cache?: HistoryCache
  /** Decoded rows, newest first. */
  rows?: Scrobble[]
  error?: Error
  loading: boolean
  /** How many came from another service (views/BringView.tsx). */
  imported?: number
}

let state: State = { loading: false }
let loadedFor: NicheClient | null = null
// Whether this sign-in has fetched from the sidecar. Until then a new play is not added to
// the cache: a stale cache's cursor would jump past the rows it lacks.
let synced = false
const subscribers = new Set<() => void>()
const set = (next: Partial<State>) => {
  state = { ...state, ...next }
  subscribers.forEach((cb) => cb())
}
const keyFor = (user: string) => `plays.${user}`

function store(cache: HistoryCache) {
  const grew = cache !== state.cache
  set({ cache, ...(grew && { rows: decodeHistory(cache) }) })
  // In a task of its own: copying tens of thousands of rows into IndexedDB isn't free either.
  if (grew) setTimeout(() => void idbSet(keyFor(cache.user), cache))
}

/** Cache first, then the rows newer than it. */
async function load(niche: NicheClient, user: string) {
  loadedFor = niche
  set({ loading: true, error: undefined })
  void idbDelete('lastfm.history') // the Last.fm-era cache, no longer used
  if (!state.cache) {
    const cached = await idbGet<HistoryCache>(keyFor(user))
    if (cached && loadedFor === niche && !state.cache) set({ cache: cached, rows: decodeHistory(cached) })
  }
  try {
    let page = await niche.plays(sinceFor(state.cache))
    if (loadedFor !== niche) return
    let merged = mergeHistory(state.cache, page, user)
    // Older plays came or went, by an import here or on another device: the whole history once more.
    if (page.total !== undefined && page.total !== merged.rows.length) {
      page = await niche.plays()
      if (loadedFor !== niche) return
      merged = mergeHistory(undefined, page, user)
    }
    // The merge and the render of what it brings in separate tasks.
    await new Promise((r) => setTimeout(r))
    if (loadedFor !== niche) return
    store(merged)
    synced = true
    set({ loading: false, imported: page.imported })
  } catch (error) {
    if (loadedFor === niche) set({ error: error as Error, loading: false })
  }
}

/** A play the sidecar just stored: shown at once, without a fetch. */
export function addPlayToHistory(play: Play, user: string) {
  if (synced && state.cache?.user === user) store(mergeHistory(state.cache, pageOf(play), user))
  // The history could not be loaded before, and the server is back: it took a play.
  else if (!synced && loadedFor && !state.loading) void load(loadedFor, user)
}

/** The signed-in user's play history. Loads once per sign-in. */
export function usePlayHistory() {
  const { niche, client } = useApp()
  const user = client.credentials.username
  useEffect(() => {
    if (loadedFor !== niche) void load(niche, user)
    // Not loaded because the server was away: again when there is reason to think it is back.
    const again = () => loadedFor === niche && !synced && !state.loading && document.visibilityState === 'visible' && void load(niche, user)
    addEventListener('online', again)
    document.addEventListener('visibilitychange', again)
    return () => (removeEventListener('online', again), document.removeEventListener('visibilitychange', again))
  }, [niche, user])
  const snapshot = useSyncExternalStore(
    (cb) => {
      subscribers.add(cb)
      return () => subscribers.delete(cb)
    },
    () => state,
  )
  return { ...snapshot, /** Not for a sign-in that is over: an import can outlast it. */
    reload: () => void (loadedFor === niche && load(niche, user)) }
}

/** The history loaded so far, outside React (a command). */
export const loadedHistory = () => state.rows

/** Forget the in-memory copy, for sign-out. */
export function resetPlayHistory() {
  loadedFor = null
  synced = false
  state = { loading: false }
}
