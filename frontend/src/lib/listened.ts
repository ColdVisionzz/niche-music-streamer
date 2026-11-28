// Which albums the owner has listened to: the sidecar's listened.json.
// Loaded once per sign-in; toggles are optimistic and roll back if the sidecar refuses.
import { useEffect, useSyncExternalStore } from 'react'
import type { Album } from '../api/subsonic'
import type { AlbumSnapshot, ListenedEntry, NicheClient } from '../api/niche'
import { useApp } from '../AppContext'
import { matchAlbums } from './normalise'

interface ListenedState {
  albums?: Record<string, ListenedEntry>
  error?: Error
}

let state: ListenedState = {}
let loadedFor: NicheClient | null = null
let rekeyedFor: NicheClient | null = null
const subscribers = new Set<() => void>()

function set(next: ListenedState) {
  state = next
  subscribers.forEach((cb) => cb())
}

async function load(niche: NicheClient) {
  loadedFor = niche
  try {
    const file = await niche.listened()
    if (loadedFor === niche) set({ albums: file.albums })
  } catch (error) {
    if (loadedFor === niche) set({ albums: state.albums, error: error as Error })
  }
}

export const snapshotOf = (a: Pick<Album, 'artist' | 'name' | 'year'>): AlbumSnapshot => ({ artist: a.artist, name: a.name, ...(a.year && { year: a.year }) })

/**
 * Stored ids that are no longer in the library, matched to library albums by their snapshot.
 * Only one-to-one matches count; anything ambiguous stays where it is.
 */
export function rekeyMoves(stored: Record<string, AlbumSnapshot>, library: Album[]): Array<{ from: string; to: string }> {
  const ids = new Set(library.map((a) => a.id))
  const stale = Object.entries(stored)
    .filter(([id]) => !ids.has(id))
    .map(([id, snap]) => ({ id, ...snap }))
  if (!stale.length) return []
  const free = library.filter((a) => !Object.hasOwn(stored, a.id))
  const { pairs } = matchAlbums(free, stale)
  const count = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())
  const byLocal = count(pairs.map(([l]) => l.id))
  const byStale = count(pairs.map(([, r]) => r.id))
  return pairs.filter(([l, r]) => byLocal.get(l.id) === 1 && byStale.get(r.id) === 1).map(([l, r]) => ({ from: r.id, to: l.id }))
}

/** Once per sign-in, after both the library and the listened file are loaded. */
export async function rekeyListened(niche: NicheClient, library: Album[]) {
  if (rekeyedFor === niche || !state.albums || loadedFor !== niche) return
  rekeyedFor = niche
  const moves = rekeyMoves(state.albums, library)
  if (!moves.length) return
  try {
    await niche.rekey(moves)
    await load(niche)
  } catch {
    /* try again next sign-in */
  }
}

export function useListened() {
  const { niche, notify } = useApp()
  useEffect(() => {
    if (loadedFor !== niche) void load(niche)
  }, [niche])
  const snapshot = useSyncExternalStore(
    (cb) => {
      subscribers.add(cb)
      return () => subscribers.delete(cb)
    },
    () => state,
  )

  async function toggle(album: Pick<Album, 'id' | 'artist' | 'name' | 'year'>) {
    const was = state.albums?.[album.id]
    const put = (entry: ListenedEntry | undefined) => {
      const albums = { ...state.albums }
      if (entry) albums[album.id] = entry
      else delete albums[album.id]
      set({ ...state, albums })
    }
    put(was ? undefined : { at: new Date().toISOString(), ...snapshotOf(album) })
    try {
      if (was) await niche.unmarkListened(album.id)
      else put(await niche.markListened(album.id, snapshotOf(album)))
    } catch (err) {
      put(was)
      notify(err instanceof Error ? `Couldn’t save listened state: ${err.message}` : 'Couldn’t save listened state', 'error')
    }
  }

  return { ...snapshot, isListened: (id: string) => !!snapshot.albums?.[id], toggle, retry: () => void load(niche) }
}

/** Forget the in-memory state, for sign-out. */
export function resetListened() {
  loadedFor = null
  rekeyedFor = null
  set({})
}
