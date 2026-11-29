// The whole album list, loaded once, cached in IndexedDB and refreshed in the background
// (stale-while-revalidate). Album views sort and filter it in memory.
import { useEffect, useSyncExternalStore } from 'react'
import { COVER_REV, type Album, type Client } from '../api/subsonic'
import { useApp } from '../AppContext'
import { coverPx, GRID_COVER } from '../components/Cover'
import { idbGet, idbSet } from './idb'
import { mark, measure } from './perf'

interface LibraryState {
  albums?: Album[]
  error?: Error
}

let state: LibraryState = {}
let loadedFor: Client | null = null
let albumCovers = new Map<string, string>()
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => {
  subscribers.add(cb)
  return () => void subscribers.delete(cb)
}

function set(next: LibraryState) {
  if (next.albums !== state.albums) albumCovers = new Map(next.albums?.flatMap((a) => (a.coverArt ? [[a.id, a.coverArt] as const] : [])))
  state = next
  subscribers.forEach((cb) => cb())
}

const PAGE = 500 // the most getAlbumList2 returns per call

async function fetchAll(client: Client) {
  const all: Album[] = []
  for (;;) {
    const page = await client.getAlbumList('alphabeticalByName', PAGE, all.length)
    all.push(...page)
    if (page.length < PAGE) return all
  }
}

async function refresh(client: Client) {
  loadedFor = client
  const key = 'albums:' + client.credentials.username
  if (!state.albums) {
    const cached = await idbGet<Album[]>(key)
    if (cached && loadedFor === client && !state.albums) set({ albums: cached })
  }
  if (state.error) set({ albums: state.albums })
  mark('library:fetch')
  try {
    const albums = await fetchAll(client)
    if (loadedFor !== client) return
    measure('library: fetch all albums', 'library:fetch')
    // Swap only on a real change, so a background refresh doesn't re-render (or reshuffle) the grid.
    if (JSON.stringify(albums) !== JSON.stringify(state.albums)) {
      set({ albums })
      void idbSet(key, albums)
    }
    void warmCovers(client, albums)
  } catch (error) {
    if (loadedFor === client) set({ albums: state.albums, error: error as Error })
  }
}

const WARMED = 'niche.warmedCovers'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const idle = () => new Promise((r) => (window.requestIdleCallback ?? setTimeout)(r))

// Fetch every album's grid-size cover once per device, in idle time. This fills Navidrome's
// image cache (so a cold cover never has to be extracted from an mp3 while someone waits) and
// the service worker or browser cache. One at a time, at most ~5 per second: well under
// Caddy's covers zone of 1500 per minute, and it leaves connections free for the music.
async function warmCovers(client: Client, albums: Album[]) {
  const px = coverPx(GRID_COVER)
  let warmed = new Set<string>()
  try {
    const saved = JSON.parse(localStorage.getItem(WARMED) ?? 'null') as { px: number; rev?: number; ids: string[] } | null
    if (saved?.px === px && saved.rev === COVER_REV) warmed = new Set(saved.ids)
  } catch {
    /* no storage: warm everything */
  }
  const ids = albums.map((a) => a.coverArt).filter((id): id is string => !!id)
  const save = () => {
    try {
      localStorage.setItem(WARMED, JSON.stringify({ px, rev: COVER_REV, ids: ids.filter((id) => warmed.has(id)) }))
    } catch {
      /* storage full or blocked */
    }
  }
  for (const [i, id] of ids.filter((id) => !warmed.has(id)).entries()) {
    await idle()
    await sleep(200)
    if (loadedFor !== client) return
    try {
      const res = await fetch(client.coverArtUrl(id, px)!)
      await res.blob()
      if (res.ok) warmed.add(id)
      else if (res.status === 429) await sleep(60_000)
    } catch {
      /* offline: try again on the next page load */
    }
    if (i % 25 === 24) save()
  }
  save()
}

/** Every album in the library. `albums` is undefined until the cache or the server answers. */
function useLoad() {
  const { client } = useApp()
  useEffect(() => {
    if (loadedFor !== client) void refresh(client)
  }, [client])
  return client
}

export function useLibrary() {
  const client = useLoad()
  const snapshot = useSyncExternalStore(subscribe, () => state)
  return { ...snapshot, retry: () => void refresh(client) }
}

/**
 * The cover id to show for a song: its album's, when the library knows the album. Songs with
 * embedded art get their own id from Navidrome (mf-…), so a 12-track album would be 12 cold
 * fetches and extractions; the album's id (al-…) is the one the grid and warmCovers cached.
 * per-track art on compilations shows the album cover instead.
 */
export function useSongCover(song?: { albumId?: string; coverArt?: string }) {
  useLoad()
  // Until the library loads, `null`: render nothing yet rather than start the song's own fetch.
  const albumCover = useSyncExternalStore(subscribe, () =>
    !song?.albumId ? undefined : !state.albums && !state.error ? null : albumCovers.get(song.albumId),
  )
  return albumCover === null ? null : (albumCover ?? song?.coverArt)
}

/** Forget the in-memory index, for sign-out. (session.ts clears the IndexedDB copy.) */
export function resetLibrary() {
  loadedFor = null
  set({})
}
