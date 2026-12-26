// Albums to hear later: a shelf of your own, kept by the sidecar (server/later.ts). An album leaves
// it by itself once most of it has been heard since it was put there.
import type { AlbumSnapshot } from '../api/niche'
import type { Album } from '../api/subsonic'
import { createAlbumStore, rekeyMoves } from './albumState'
import type { AlbumPlay, HomeItem } from './home'

export interface LaterEntry extends AlbumSnapshot {
  /** ISO time it was put there. */
  at: string
}
export const laterStore = createAlbumStore<LaterEntry>((niche) => niche.later())

/** Heard: this share of its songs since it was put on the shelf. */
const HEARD = 0.6

/**
 * The shelf as a row, the last put there first, and the ids that are done. An album whose id
 * changed with its tags is found by its name; one no longer in the library is left out.
 */
export function shelf(entries: Record<string, LaterEntry>, library: Album[], plays: AlbumPlay[]): { items: HomeItem[]; heard: Album[] } {
  const byId = new Map(library.map((a) => [a.id, a]))
  const moved = new Map(rekeyMoves(entries, library).map((m) => [m.from, m.to]))
  const since = new Map<string, number>()
  const rows = Object.entries(entries)
    .flatMap(([id, e]) => {
      const album = byId.get(id) ?? byId.get(moved.get(id) ?? '')
      if (!album) return []
      since.set(album.id, Date.parse(e.at) / 1000)
      return [{ album, at: e.at }]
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
    heard: rows.filter(({ album }) => done(album)).map((r) => r.album),
  }
}
