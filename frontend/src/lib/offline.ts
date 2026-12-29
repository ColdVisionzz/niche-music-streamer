// Music kept on this device: albums, and the liked songs, chosen with the ↓ on their pages. The
// songs go into the Cache API one at a time, `public/sw.js` plays them from there, and the app's own
// files go in beside them, so it opens without a connection. What is chosen and what has arrived is
// one IndexedDB value per user. Needs a service worker, so HTTPS (or localhost). Sign-out clears it all.
// In the Android app (lib/native.ts) the app fetches and holds the songs instead, so they come in with
// the app closed and over plain http too; what is chosen still lives here.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { NicheClient } from '../api/niche'
import { SubsonicError, type Album, type Client, type Song } from '../api/subsonic'
import { useApp, type AppContextValue } from '../AppContext'
import { coverPx, GRID_COVER, largePx } from '../components/Cover'
import { useHearts } from './hearts'
import { idbGet, idbSet } from './idb'
import { loadedAlbums, songQuiet } from './library'
import { native, NativeDownloadError, type NativeDownload } from './native'
import { loadSongs } from './songs'

/** Must match public/sw.js. */
export const AUDIO_CACHE = 'audio-v1'
export const SHELL_CACHE = 'shell-v1'
const audioKey = (id: string) => `/audio/${encodeURIComponent(id)}`

export interface Pins {
  albums: string[]
  liked: boolean
}
export interface KeptSong {
  song: Song
  bytes: number
}
export interface Kept {
  pins: Pins
  songs: Record<string, KeptSong>
}
export interface Progress {
  done: number
  total: number
  /** The one on its way, and how much of it is here, 0 to 1. */
  song: Song
  part: number
}
interface State extends Kept {
  busy?: Progress
  /** Why it stopped, when it isn't the connection. */
  problem?: string
}

const NONE: Kept = { pins: { albums: [], liked: false }, songs: {} }

/** Whether a song is still wanted. `liked` undefined: not known, so nothing kept for it goes. */
export const wanted = (song: Song, pins: Pins, liked?: Record<string, unknown>) => pins.albums.includes(song.albumId) || (pins.liked && (!liked || song.id in liked))

/** What to fetch, in album order then the likes, and what to drop. */
export function plan(kept: Kept, songs: Song[], liked?: Record<string, Song>) {
  const { pins } = kept
  const byAlbum = new Map<string, Song[]>(pins.albums.map((id) => [id, []]))
  for (const s of songs) byAlbum.get(s.albumId)?.push(s)
  const want = new Map<string, Song>()
  for (const list of byAlbum.values()) for (const s of inOrder(list)) want.set(s.id, s)
  if (pins.liked) for (const s of Object.values(liked ?? {})) want.set(s.id, s)
  return {
    get: [...want.values()].filter((s) => !kept.songs[s.id]),
    drop: Object.values(kept.songs).flatMap(({ song }) => (wanted(song, pins, liked) ? [] : [song.id])),
    total: want.size,
  }
}

const inOrder = (songs: Song[]) => [...songs].sort((a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.track ?? 0) - (b.track ?? 0))

/** "840 kB", "12 MB", "1.4 GB". */
export function formatBytes(n: number): string {
  if (n < 1e6) return `${Math.round(n / 1e3)} kB`
  if (n < 1e9) return `${Math.round(n / 1e6)} MB`
  return `${(n / 1e9).toFixed(1)} GB`
}

// --- the store ---

type App = Pick<AppContextValue, 'client' | 'niche' | 'notify'>
let state: State = NONE
let app: App | null = null
let loaded = false
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function set(next: Partial<State>) {
  state = { ...state, ...next }
  subscribers.forEach((cb) => cb())
}
const keyFor = (client: Client) => 'offline:' + client.credentials.username

/** Other tabs share the pins and the files: each hears of the other's changes. */
const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('niche.offline')
let writing = 0
/**
 * Makes a change, here at once and then to what is saved, which another tab may have changed too:
 * read, changed and written back under a lock, or the last tab to write would undo the others.
 */
async function change(edit: (kept: Kept) => Kept) {
  const run = app
  if (!run) return
  set(edit({ pins: state.pins, songs: state.songs }))
  writing++
  try {
    const write = async () => {
      const saved = await idbGet<Kept>(keyFor(run.client))
      if (app !== run) return
      const next = saved?.pins && saved.songs ? edit(saved) : { pins: state.pins, songs: state.songs }
      await idbSet(keyFor(run.client), next)
      if (app === run && writing === 1) set({ pins: next.pins, songs: { ...next.songs, ...fresh } })
      channel?.postMessage(run.client.credentials.username)
    }
    await (navigator.locks ? navigator.locks.request('niche.offline.saved', write) : write())
  } finally {
    writing--
  }
}

/** Songs that arrived since the last write: a write holds the whole list, so they go in together. */
let fresh: Record<string, KeptSong> = {}
let freshAt = 0
const WRITE_EVERY = 5000
async function saveFresh() {
  const songs = fresh
  freshAt = Date.now()
  if (!Object.keys(songs).length) return
  await change((k) => ({ ...k, songs: { ...k.songs, ...songs } }))
  fresh = Object.fromEntries(Object.entries(fresh).filter(([id]) => !(id in songs)))
}

export const canKeep = () => !!native || (typeof caches !== 'undefined' && typeof navigator !== 'undefined' && 'serviceWorker' in navigator)
export const useKept = () => useSyncExternalStore(subscribe, () => state)
/** Only the songs: this one doesn't change with every bit of a download. */
export const useKeptSongs = () => useSyncExternalStore(subscribe, () => state.songs)

let counted: { songs: Kept['songs']; here: Map<string, number> } | undefined
/** Songs here per album. Counted once per change of the songs. */
function hereByAlbum() {
  if (counted?.songs === state.songs) return counted.here
  const here = new Map<string, number>()
  for (const { song } of Object.values(state.songs)) here.set(song.albumId, (here.get(song.albumId) ?? 0) + 1)
  counted = { songs: state.songs, here }
  return here
}
/** Text, so that a list of many albums is drawn again only when an album in it changed, not with every song that comes in. */
const albumsNow = (sizes?: Map<string, number>) => {
  const here = hereByAlbum()
  const pinned = new Set(state.pins.albums)
  return [...new Set([...pinned, ...here.keys()])].map((id) => `${id} ${pinned.has(id) ? 1 : 0} ${here.has(id) ? 1 : 0} ${here.get(id)! >= (sizes?.get(id) ?? Infinity) ? 1 : 0}`).join('\n')
}
/** Each album chosen or with something on this device: whether it was chosen, has any song here, and (of `albums`, which say how many they have) all of them. */
export function useKeptAlbums(albums?: Album[]): Map<string, { chosen: boolean; some: boolean; all: boolean }> {
  const sizes = useMemo(() => albums && new Map(albums.map((a) => [a.id, a.songCount])), [albums])
  const text = useSyncExternalStore(subscribe, () => albumsNow(sizes))
  return useMemo(() => new Map(text ? text.split('\n').map((l) => l.split(' ')).map(([id, chosen, some, all]) => [id!, { chosen: chosen === '1', some: some === '1', all: all === '1' }]) : []), [text])
}
export const isKept = (id: string) => id in state.songs

/** Adds or removes an album or the liked songs; the keeper fetches or drops what that changes. */
export function pin(what: Pick<Album, 'id'> | 'liked', on: boolean) {
  void change((k) => ({
    ...k,
    pins: what === 'liked' ? { ...k.pins, liked: on } : { ...k.pins, albums: [...k.pins.albums.filter((id) => id !== what.id), ...(on ? [what.id] : [])] },
  }))
  set({ problem: undefined })
  // So the browser doesn't clear it when the disk runs low; it may ask, or refuse.
  if (on) void navigator.storage?.persist?.().catch(() => {})
  void sync()
}

export function unpinAll() {
  void change((k) => ({ ...k, pins: NONE.pins }))
  set({ problem: undefined })
  void sync()
}

/** How an album (or the likes) stands: how many of its `songs` songs are here. */
export function standing(s: Kept, what: { id: string; songCount: number } | 'liked', liked?: Record<string, unknown>) {
  const on = what === 'liked' ? s.pins.liked : s.pins.albums.includes(what.id)
  const total = what === 'liked' ? Object.keys(liked ?? {}).length : what.songCount
  const here = on ? Object.values(s.songs).filter(({ song }) => (what === 'liked' ? !liked || song.id in liked : song.albumId === what.id)).length : 0
  return { on, here, total, all: on && here >= total }
}

// --- fetching ---

let running: Promise<void> | null = null
let again = false
/** Songs the server refused this session, or that broke off three times while others came through. */
const refused = new Set<string>()
const broken = new Map<string, number>()
let stop = new AbortController()
/** Aborted when the pins change, to stop waiting for a song the app may no longer fetch. */
let turn = new AbortController()
/** A failed download is tried again after this long: the connection can be down with the browser none the wiser. */
const RETRY = 45_000
let retry: ReturnType<typeof setTimeout> | undefined

/** Brings the device in line with the pins. One at a time, here and across tabs. */
function sync(): Promise<void> {
  again = true
  turn.abort()
  clearTimeout(retry)
  return (running ??= (async () => {
    while (again && app && loaded) {
      again = false
      const run = app
      const whole = async () => {
        try {
          return await pass(run)
        } finally {
          if (app === run) await saveFresh()
        }
      }
      const done = await (navigator.locks ? navigator.locks.request('niche.offline', whole) : whole()).catch(() => false)
      if (done === false && app === run && !again) retry = setTimeout(() => void sync(), RETRY)
    }
  })().finally(() => {
    running = null
    set({ busy: undefined })
  }))
}

/** False: something is left to try again. */
async function pass(run: App): Promise<boolean | void> {
  turn = new AbortController()
  const live = () => app === run && !again
  const { client, niche } = run
  const store = native ?? (await browserStore())
  // Another tab may have held the lock until now, and its news not be in yet.
  const saved = await idbGet<Kept>(keyFor(client))
  if (!live()) return
  if (!writing && saved?.pins && saved.songs) set({ pins: saved.pins, songs: saved.songs })
  // Files no list knows: a tab closed between the two.
  if (!swept && !native) {
    swept = true
    const known = new Set([...Object.keys(state.songs), ...Object.keys(saved?.songs ?? {})])
    await store.drop(Object.keys(await store.downloads()).filter((id) => !known.has(id)))
  }
  let songs: Song[] = []
  /** Something couldn't be asked or fetched: try again later. */
  let left = false
  if (state.pins.albums.length) {
    songs = (await loadSongs(client).catch(() => undefined)) ?? []
    const known = new Set(songs.map((s) => s.albumId))
    // Newer than the cached list of songs.
    for (const id of state.pins.albums)
      if (!known.has(id))
        try {
          songs = [...songs, ...(await client.getAlbum(id)).song]
        } catch (err) {
          // Gone from the library, or no answer.
          if (!(err instanceof SubsonicError) || err.kind === 'network') left = true
        }
  }
  if (!live()) return
  if (native) {
    // What the app fetched while this page was closed.
    const here = await native.downloads()
    if (!live()) return
    const found = Object.fromEntries(plan(state, songs, likes).get.flatMap((song) => (song.id in here ? [[song.id, { song, bytes: here[song.id]! }]] : [])))
    if (Object.keys(found).length) await change((k) => ({ ...k, songs: { ...k.songs, ...found } }))
    if (!live()) return
  }
  const { get, drop, total } = plan(state, songs, likes)
  if (drop.length) {
    await store.drop(drop)
    if (app !== run) return
    const gone = new Set(drop)
    await change((k) => ({ ...k, songs: Object.fromEntries(Object.entries(k.songs).filter(([id]) => !gone.has(id))) }))
  }
  // One that broke off before goes last, so it doesn't hold up the rest.
  const todo = get.filter((s) => !refused.has(s.id)).sort((a, b) => (broken.get(a.id) ?? 0) - (broken.get(b.id) ?? 0))
  let failed: string[] = []
  if (native) {
    const albums = loadedAlbums() ?? (await idbGet<Album[]>('albums:' + client.credentials.username))
    if (!live()) return
    // The cover the app shows for a song is its album's.
    const covers = new Map(albums?.map((a) => [a.id, a.coverArt]))
    const coverOf = (s: Song) => covers.get(s.albumId) ?? s.coverArt
    // Only when every choice could be asked after: a list with holes would delete what is wanted.
    if (!left && albums && (!state.pins.liked || likes)) {
      const keep = [...Object.values(state.songs).map((x) => x.song), ...get]
      native.prune(keep.map((s) => s.id), [...new Set(keep.map(coverOf))].filter((id) => id !== undefined))
    }
    if (todo.length) await songQuiet()
    if (!live()) return
    native.fetch(todo.map((s) => forNative(run, s, coverOf(s))))
  } else if (todo.length) await keepShell()
  const covered = new Set<string>()
  for (const [i, song] of todo.entries()) {
    if (!live()) return
    if (!navigator.onLine) return false
    const busy = { done: total - get.length + i, total, song }
    set({ busy: { ...busy, part: 0 } })
    if (!native) await songQuiet()
    try {
      const onPart = (part: number) => app === run && set({ busy: { ...busy, part } })
      const bytes = native ? await native.arrived(song.id, onPart, turn.signal) : await download(niche, song, await caches.open(AUDIO_CACHE), onPart)
      if (app !== run) return
      fresh[song.id] = { song, bytes }
      set({ songs: { ...state.songs, [song.id]: { song, bytes } } })
      // The connection works, so it was the song.
      for (const id of failed) {
        broken.set(id, (broken.get(id) ?? 0) + 1)
        if (broken.get(id)! >= 3) refused.add(id)
      }
      failed = []
      if (Date.now() - freshAt > WRITE_EVERY) await saveFresh()
      if (!native && !covered.has(song.albumId)) {
        covered.add(song.albumId)
        // Through the service worker, which keeps them.
        for (const size of [coverPx(GRID_COVER), largePx()]) await fetch(client.coverArtUrl(song.coverArt, size) ?? '').then((r) => r.blob(), () => {})
      }
    } catch (err) {
      if (app !== run || (err as Error).name === 'AbortError') return
      if ((err as Error).name === 'QuotaExceededError' || (err instanceof NativeDownloadError && err.why === 'full')) {
        const problem = 'this device has no room left for more music'
        set({ problem })
        return run.notify(problem, 'error')
      }
      if (err instanceof SubsonicError || (err instanceof NativeDownloadError && err.why === 'refused')) refused.add(song.id)
      else {
        left = true
        failed.push(song.id)
        if (failed.length > 1) return false // the connection
      }
    }
  }
  return !left
}

let swept = false

/** The Cache API behind the calls `pass` shares with the app. */
async function browserStore() {
  const cache = await caches.open(AUDIO_CACHE)
  return {
    downloads: async (): Promise<Record<string, unknown>> => Object.fromEntries((await cache.keys()).map((r) => [decodeURIComponent(new URL(r.url).pathname.slice('/audio/'.length)), r])),
    drop: async (ids: string[]) => {
      for (const id of ids) await cache.delete(audioKey(id))
    },
  }
}

function forNative({ client, niche }: App, song: Song, cover?: string): NativeDownload {
  return {
    id: song.id,
    title: song.title,
    url: niche.streamUrl(song.id),
    covers: [coverPx(GRID_COVER), largePx()].flatMap((size) => client.coverArtUrl(cover, size) ?? []),
  }
}

async function download(niche: NicheClient, song: Song, cache: Cache, onPart: (part: number) => void): Promise<number> {
  const res = await fetch(niche.streamUrl(song.id), { signal: stop.signal, priority: 'low' } as RequestInit)
  const type = res.headers.get('content-type') ?? ''
  if (!res.ok || !res.body || /json|xml|html/.test(type)) throw res.status === 429 || res.status >= 500 ? new Error('later') : new SubsonicError('refused', 'server', res.status)
  const size = Number(res.headers.get('content-length')) || song.duration * 40_000
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let got = 0
  let told = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    got += value.length
    if (got - told > size / 20) onPart(Math.min(1, (told = got) / size))
  }
  await cache.put(audioKey(song.id), new Response(new Blob(chunks), { headers: { 'content-type': type || 'audio/mpeg' } }))
  return got
}

/** The app's own files, as of the build online now. index.html last: it never names a file that isn't there. */
async function keepShell() {
  if (native) return // the app has them
  try {
    const { files } = (await (await fetch('/shell.json', { cache: 'no-cache' })).json()) as { files: string[] }
    const cache = await caches.open(SHELL_CACHE)
    const have = new Set((await cache.keys()).map((r) => new URL(r.url).pathname))
    // A file in /assets/ has its hash in its name; the icons and the manifest change under the same one.
    await cache.addAll(files.filter((f) => !f.startsWith('/assets/') || !have.has(f)).map((f) => new Request(f, { cache: 'no-cache' })))
    const page = await fetch('/', { cache: 'no-cache' })
    if (page.ok) await cache.put('/index.html', page)
    for (const f of have) if (f !== '/index.html' && !files.includes(f)) await cache.delete(f)
  } catch {
    /* offline, or a dev server without the list */
  }
}

let likes: Record<string, Song> | undefined

/** Runs the store while someone is signed in. Renders nothing. */
export function OfflineKeeper() {
  const context = useApp()
  const { songs, error } = useHearts()
  const known = error ? undefined : songs
  useEffect(() => {
    if (!canKeep()) return
    app = context
    stop = new AbortController()
    void (async () => {
      const saved = await idbGet<Kept>(keyFor(context.client))
      if (app !== context) return
      if (saved?.pins && saved.songs) {
        // The browser may have cleared the songs and left this.
        const here = await (native ?? (await browserStore())).downloads()
        if (app !== context) return
        const still = (songs: Kept['songs']) => Object.fromEntries(Object.entries(songs).filter(([id]) => id in here))
        set({ pins: saved.pins, songs: still(saved.songs) })
        if (Object.keys(saved.songs).length !== Object.keys(state.songs).length) await change((k) => ({ ...k, songs: still(k.songs) }))
        if (app !== context) return
      }
      loaded = true
      if (state.pins.liked || state.pins.albums.length) void keepShell().then(sync)
    })()
    const back = () => void sync()
    const seen = () => void (document.visibilityState === 'visible' && retry !== undefined && sync())
    addEventListener('online', back)
    document.addEventListener('visibilitychange', seen)
    // Another tab chose something, or fetched it.
    const heard = async (e: MessageEvent) => {
      if (e.data !== context.client.credentials.username || !loaded) return
      const saved = await idbGet<Kept>(keyFor(context.client))
      if (app !== context || writing || !saved?.pins || !saved.songs) return
      const pinned = JSON.stringify(saved.pins) !== JSON.stringify(state.pins)
      set({ pins: saved.pins, songs: { ...saved.songs, ...fresh } })
      if (pinned) void sync()
    }
    channel?.addEventListener('message', heard)
    return () => {
      removeEventListener('online', back)
      document.removeEventListener('visibilitychange', seen)
      channel?.removeEventListener('message', heard)
      clearTimeout(retry)
      retry = undefined
      stop.abort()
      turn.abort()
      fresh = {}
      swept = false
      app = null
      loaded = false
      likes = undefined
      refused.clear()
      broken.clear()
      state = NONE
    }
  }, [context])
  useEffect(() => {
    likes = known
    if (loaded && state.pins.liked) void sync()
  }, [known])
  return null
}
