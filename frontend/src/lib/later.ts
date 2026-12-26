// Albums to hear later: a shelf of your own, kept by the sidecar (server/later.ts). An album leaves
// it by itself once most of it has been heard since it was put there.
import type { AlbumSnapshot, NicheClient } from '../api/niche'
import type { Album } from '../api/subsonic'
import { createAlbumStore, rekeyMoves } from './albumState'
import type { AlbumPlay, HomeItem } from './home'

export interface LaterEntry extends AlbumSnapshot {
  /** ISO time it was put there. */
  at: string
}
export const laterStore = createAlbumStore<LaterEntry>((niche) => niche.later())

/** The change on its way for an album: what the server has, and how many were asked for since. */
const turns = new Map<string, { niche: NicheClient; saved?: LaterEntry; tail: Promise<unknown>; n: number }>()

/**
 * Puts an album on the shelf, or takes it off: shown at once, sent one after the other. True when
 * it is done; undefined when it failed (and was put back) or something newer was asked for.
 */
export async function changeLater(niche: NicheClient, id: string, entry: LaterEntry | undefined, failed?: (err: unknown) => void): Promise<true | undefined> {
  let t = turns.get(id)
  if (t?.niche !== niche) turns.set(id, (t = { niche, saved: laterStore.get().albums?.[id], tail: Promise.resolve(), n: 0 }))
  const turn = t!
  const n = ++turn.n
  laterStore.put(id, entry)
  const work = turn.tail.then(async () => (entry ? await niche.addLater(id, entry) : void (await niche.dropLater(id))))
  turn.tail = work.catch(() => {})
  // Someone else may have signed in meanwhile: their shelf is not this one.
  const last = () => turn.n === n && laterStore.loaded(niche)
  try {
    turn.saved = await work
    if (!last()) return
    laterStore.put(id, turn.saved)
    return true
  } catch (err) {
    if (!last()) return
    laterStore.put(id, turn.saved)
    failed?.(err)
  } finally {
    if (turn.n === n && turns.get(id) === turn) turns.delete(id)
  }
}

/** Heard: this share of its songs since it was put on the shelf. */
const HEARD = 0.6

/**
 * The shelf as a row, the last put there first, and what is done, under the id it is stored by. An album whose id
 * changed with its tags is found by its name; one no longer in the library is only in `gone`.
 */
export function shelf(entries: Record<string, LaterEntry>, library: Album[], plays: AlbumPlay[]): { items: HomeItem[]; heard: Array<{ id: string; album: Album; at: string }>; gone: string[] } {
  const byId = new Map(library.map((a) => [a.id, a]))
  const moved = new Map(rekeyMoves(entries, library).map((m) => [m.from, m.to]))
  const since = new Map<string, number>()
  const gone: string[] = []
  const rows = Object.entries(entries)
    .flatMap(([id, e]) => {
      const album = byId.get(id) ?? byId.get(moved.get(id) ?? '')
      if (!album) return gone.push(id), []
      since.set(album.id, Date.parse(e.at) / 1000)
      return [{ id, album, at: e.at }]
    })
    .sort((a, b) => b.at.localeCompare(a.at) || (a.album.id < b.album.id ? -1 : 1))
  const songs = new Map<string, Set<string>>()
  for (const p of plays) {
    const from = since.get(p.albumId)
    if (from === undefined || p.uts < from) continue
    const had = songs.get(p.albumId)
    if (had) had.add(p.track.toLowerCase())
    else songs.set(p.albumId, new Set([p.track.toLowerCase()]))
  }
  const count = (a: Album) => songs.get(a.id)?.size ?? 0
  const done = (a: Album) => count(a) >= Math.max(1, Math.ceil(a.songCount * HEARD))
  return {
    items: rows.filter(({ album }) => !done(album)).map(({ album }) => ({ album, note: count(album) ? `${count(album)} of ${album.songCount} heard` : String(album.year ?? '') })),
    heard: rows.filter(({ album }) => done(album)),
    gone,
  }
}
