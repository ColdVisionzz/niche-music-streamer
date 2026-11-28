// Per-album state kept by the sidecar (listened, ratings): one store per file, loaded once
// per sign-in, with in-place updates for optimistic UI. Also the shared re-key.
import { useEffect, useSyncExternalStore } from 'react'
import type { Album } from '../api/subsonic'
import type { AlbumFile, AlbumSnapshot, NicheClient } from '../api/niche'
import { useApp } from '../AppContext'
import { matchAlbums } from './normalise'

export interface AlbumState<E> {
  albums?: Record<string, E>
  error?: Error
}

export const snapshotOf = (a: Pick<Album, 'artist' | 'name' | 'year'>): AlbumSnapshot => ({ artist: a.artist, name: a.name, ...(a.year && { year: a.year }) })

export function createAlbumStore<E extends AlbumSnapshot>(fetchFile: (niche: NicheClient) => Promise<AlbumFile<E>>) {
  let state: AlbumState<E> = {}
  let loadedFor: NicheClient | null = null
  const subscribers = new Set<() => void>()
  const set = (next: AlbumState<E>) => {
    state = next
    subscribers.forEach((cb) => cb())
  }

  async function load(niche: NicheClient) {
    loadedFor = niche
    try {
      const file = await fetchFile(niche)
      if (loadedFor === niche) set({ albums: file.albums })
    } catch (error) {
      if (loadedFor === niche) set({ albums: state.albums, error: error as Error })
    }
  }

  return {
    get: () => state,
    loaded: (niche: NicheClient) => loadedFor === niche && !!state.albums,
    load,
    /** Replace (or with undefined, remove) one album's entry. */
    put(id: string, entry: E | undefined) {
      const albums = { ...state.albums }
      if (entry) albums[id] = entry
      else delete albums[id]
      set({ ...state, albums })
    },
    /** Subscribes the component and loads the file on first use after a sign-in. */
    use(): AlbumState<E> & { niche: NicheClient; retry: () => void } {
      const { niche } = useApp()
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
      return { ...snapshot, niche, retry: () => void load(niche) }
    },
    reset() {
      loadedFor = null
      set({})
    },
  }
}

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

type Store = ReturnType<typeof createAlbumStore<AlbumSnapshot>>
let rekeyedFor: NicheClient | null = null

/** Once per sign-in, after the library and every store are loaded: one rekey call moves all files. */
export async function rekeyAll(niche: NicheClient, library: Album[], stores: Store[]) {
  if (rekeyedFor === niche || !stores.every((s) => s.loaded(niche))) return
  rekeyedFor = niche
  const moves = rekeyMoves(Object.assign({}, ...stores.map((s) => s.get().albums)), library)
  if (!moves.length) return
  try {
    await niche.rekey(moves)
    await Promise.all(stores.map((s) => s.load(niche)))
  } catch {
    /* try again next sign-in */
  }
}

export function resetRekey() {
  rekeyedFor = null
}
