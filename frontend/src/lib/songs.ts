// Every song, for the songs page's sorting. Loaded once, cached in IndexedDB and
// refreshed in the background, like the album list (library.ts).
import { useEffect, useSyncExternalStore } from 'react'
import { SubsonicError, type Album, type Client, type Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { idbGet, idbSet } from './idb'
import { savedAlbum } from './library'

interface SongsState {
  songs?: Song[]
  error?: Error
}

let state: SongsState = {}
let loadedFor: Client | null = null
let pending: Promise<void> = Promise.resolve()
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function set(next: SongsState) {
  state = next
  subscribers.forEach((cb) => cb())
}

const PAGE = 500

// stops at an empty page, not a short one, so a server cap below PAGE can't cut the list; one extra request.
async function fetchAll(client: Client) {
  const all: Song[] = []
  for (;;) {
    const page = await client.getSongs(PAGE, all.length)
    if (!page.length) return all
    all.push(...page)
  }
}

async function refresh(client: Client) {
  loadedFor = client
  // Cleared before any await, so a second loadSongs meanwhile waits on this refresh instead of starting one.
  if (state.error) set({ songs: state.songs })
  const key = 'songs:' + client.credentials.username
  if (!state.songs) {
    const cached = await idbGet<Song[]>(key)
    if (cached && loadedFor === client && !state.songs) set({ songs: cached })
  }
  try {
    const songs = await fetchAll(client)
    if (loadedFor !== client) return
    if (JSON.stringify(songs) !== JSON.stringify(state.songs)) {
      set({ songs })
      void idbSet(key, songs)
    }
  } catch (error) {
    if (loadedFor === client) set({ songs: state.songs, error: error as Error })
  }
}

/** Every song in the library; `songs` is undefined until the cache or the server answers. */
export function useAllSongs() {
  const { client } = useApp()
  useEffect(() => {
    if (loadedFor !== client) pending = refresh(client)
  }, [client])
  const snapshot = useSyncExternalStore(subscribe, () => state)
  return { ...snapshot, retry: () => void refresh(client) }
}

/**
 * Every song, for code that needs them once (a click) without keeping a page subscribed. A failed
 * load is tried again; it rejects with the error when there are no songs, not even cached ones.
 */
export function loadSongs(client: Client): Promise<Song[] | undefined> {
  if (loadedFor !== client || state.error) pending = refresh(client)
  if (state.songs) return Promise.resolve(state.songs)
  return pending.then(() => {
    if (!state.songs && state.error) throw state.error
    return state.songs
  })
}

/**
 * An album from the server, or, when the server can't be reached, from the lists kept in this
 * browser: enough to open it and play what is kept offline.
 */
export async function getAlbum(client: Pick<Client, 'getAlbum' | 'credentials'>, all: () => Promise<Song[] | undefined>, id: string): Promise<Album & { song: Song[] }> {
  try {
    return await client.getAlbum(id)
  } catch (err) {
    if (!(err instanceof SubsonicError) || err.kind !== 'network') throw err
    const album = await savedAlbum(client.credentials.username, id)
    const song = album && (await all().catch(() => undefined))?.filter((s) => s.albumId === id)
    if (!album || !song?.length) throw err
    return { ...album, song: song.sort((a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.track ?? 0) - (b.track ?? 0)) }
  }
}

/** Forget the in-memory list, for sign-out. (session.ts clears the IndexedDB copy.) */
export function resetSongs() {
  loadedFor = null
  set({})
}
