// The whole album list, loaded once, cached in IndexedDB and refreshed in the background
// (stale-while-revalidate). Album views sort and filter it in memory.
import { useEffect, useSyncExternalStore } from 'react'
import { COVER_REV, type Album, type Client } from '../api/subsonic'
import { useApp } from '../AppContext'
import { coverPx, GRID_COVER } from '../components/Cover'
import { idbGet, idbSet } from './idb'
import { peopleOf } from './people'
import { mark, measure } from './perf'
import { releaseKey } from './sort'

interface LibraryState {
  albums?: Album[]
  error?: Error
  /** From the server this visit, not the copy of the last one: safe to compare ids with. */
  fresh?: boolean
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
  if (state.error) set({ ...state, error: undefined })
  mark('library:fetch')
  try {
    const albums = await fetchAll(client)
    if (loadedFor !== client) return
    measure('library: fetch all albums', 'library:fetch')
    // Swap only on a real change, so a background refresh doesn't re-render (or reshuffle) the grid.
    if (JSON.stringify(albums) !== JSON.stringify(state.albums)) {
      set({ albums, fresh: true })
      void idbSet(key, albums)
    } else if (!state.fresh) set({ ...state, fresh: true })
    void warmCovers(client, albums)
  } catch (error) {
    if (loadedFor === client) set({ ...state, error: error as Error })
  }
}

const WARMED = 'niche.warmedCovers'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const idle = () => new Promise((r) => (window.requestIdleCallback ?? setTimeout)(r))

// True from a track's new src until it plays (PlayerContext): the warm-up waits meanwhile, so
// covers don't share Funnel's ~0.6 MB/s with the start of a track.
let audioLoading = false
export function setAudioLoading(v: boolean) {
  audioLoading = v
}

/** Resolves once no track is waiting for its first sound: anything that can wait lets it have the line. */
export async function songQuiet() {
  while (audioLoading) await sleep(250)
}

// The grid's display order (warmFirst): the warm-up fetches those covers first.
let warmOrder: string[] = []

/** Called by album grids with their covers in display order, so the warm-up starts with what is on screen. */
export function warmFirst(ids: string[]) {
  warmOrder = ids
}

// Fetch every album's grid-size cover once per device, in idle time. This fills Navidrome's
// image cache (so a cold cover never has to be extracted from an mp3 while someone waits) and
// the service worker or browser cache. WARM_PARALLEL at a time: over Funnel (~0.65 MB/s) the
// library's ~18 MB takes about 30 s, locally a few seconds. One pass of ~500 covers stays under
// Caddy's covers zone of 1500 per minute.
const WARM_PARALLEL = 4

/** Removes and returns the first id of `order` still in `todo`, else any one left. */
// scans `order` per pick, O(n²) over ~500 covers; a cursor if libraries get big.
export function takeNext(order: string[], todo: Set<string>): string | undefined {
  const id = order.find((id) => todo.has(id)) ?? todo.values().next().value
  if (id) todo.delete(id)
  return id
}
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
  const todo = new Set(ids.filter((id) => !warmed.has(id)))
  const next = () => takeNext(warmOrder, todo)
  let done = 0
  async function worker() {
    for (let id = next(); id; id = next()) {
      await idle()
      await songQuiet()
      if (loadedFor !== client) return
      try {
        const res = await fetch(client.coverArtUrl(id, px)!)
        await res.blob()
        if (res.ok) warmed.add(id)
        else if (res.status === 429) await sleep(60_000)
      } catch {
        /* offline: try again on the next page load */
      }
      if (++done % 25 === 0) save()
    }
  }
  await Promise.all(Array.from({ length: WARM_PARALLEL }, worker))
  save()
}

/** One of the albums loaded so far, outside React. */
export const loadedAlbum = (id: string) => state.albums?.find((a) => a.id === id)
/** The same, or from the last visit's list while this one's is still on its way. */
export const savedAlbum = async (user: string, id: string) => loadedAlbum(id) ?? (await idbGet<Album[]>('albums:' + user))?.find((a) => a.id === id)

/** Every album in the library. `albums` is undefined until the cache or the server answers. */
function useLoad() {
  const { client } = useApp()
  useEffect(() => {
    if (loadedFor !== client) void refresh(client)
  }, [client])
  return client
}

/** The albums loaded so far, outside React (a command). */
export const loadedAlbums = () => state.albums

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

export interface LibraryArtist {
  id: string
  name: string
  /** Newest first. */
  albums: Album[]
  letter: string
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
const sortName = (name: string) => name.replace(/^the\s+/i, '')
/** Latest release first; undated albums last. */
export const newestFirst = (x: Album, y: Album) => (releaseKey(y) || '0').localeCompare(releaseKey(x) || '0') || collator.compare(x.name, y.name)

/**
 * Every album artist in the library, by id, in index order (ignoring case, accents and a leading
 * "The", like the album sort). An album counts for each artist it credits, both of
 * "A & B" (lib/people.ts). `letter` is A–Z, or # for anything else.
 * only album artists get a row (getArtists listed the same), and albums with no artist
 * id are left out. Only "The" is ignored, where Navidrome also drops "A", "El", "La"…; add them
 * to sortName if an index letter ever looks wrong.
 */
export function artistIndex(albums: Album[]): Map<string, LibraryArtist> {
  const byId = new Map<string, LibraryArtist>()
  const people = peopleOf(albums)
  for (const al of albums) {
    for (const { id, name } of people.ofAlbum(al)) {
      const hit = byId.get(id)
      if (hit) hit.albums.push(al)
      else {
        const first = sortName(name).normalize('NFD').charAt(0).toUpperCase()
        byId.set(id, { id, name, albums: [al], letter: /[A-Z]/.test(first) ? first : '#' })
      }
    }
  }
  for (const a of byId.values()) a.albums.sort(newestFirst)
  // By letter first, so names the collator files among the letters (Ø, Ł) still sit under #, which comes first.
  const byLetter = (a: LibraryArtist, b: LibraryArtist) => (a.letter < b.letter ? -1 : a.letter > b.letter ? 1 : 0)
  return new Map([...byId].sort(([, a], [, b]) => byLetter(a, b) || collator.compare(sortName(a.name), sortName(b.name))))
}

// One index per album list: the index and every artist page share it.
let indexed: { albums: Album[]; index: Map<string, LibraryArtist> } | null = null
export function useArtistIndex() {
  const { albums, error, retry } = useLibrary()
  if (albums && indexed?.albums !== albums) indexed = { albums, index: artistIndex(albums) }
  return { index: albums ? indexed!.index : undefined, error, retry }
}

/** Whom each credit names (lib/people.ts), by the library as loaded so far. */
export function usePeople() {
  return peopleOf(useLibrary().albums)
}

/** Forget the in-memory index, for sign-out. (session.ts clears the IndexedDB copy.) */
export function resetLibrary() {
  loadedFor = null
  set({})
}
