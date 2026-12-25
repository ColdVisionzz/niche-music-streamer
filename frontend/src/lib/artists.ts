// The artists page's order and filters, over the cached library and the user's own plays.
import type { AlbumPlay } from './home'
import type { LibraryArtist } from './library'
import { albumGenres, type Facet } from './facets'
import { fuzzy } from './fuzzy'

const DAY = 86_400
/** What "lately" means here. */
export const LATELY = 60 * DAY

export const ARTIST_SORTS = ['name', 'played', 'heard', 'albums', 'added'] as const
export type ArtistSort = (typeof ARTIST_SORTS)[number]
export const parseArtistSort = (saved: string | null): ArtistSort => ARTIST_SORTS.find((key) => key === saved) ?? 'name'

export interface ArtistPlays {
  plays: number
  /** Plays within LATELY. */
  lately: number
  /** Unix seconds; 0 when never. */
  last: number
}

/** Each artist's plays: those of their albums, so an album by two counts for both, as on their pages. */
export function artistPlays(artists: Iterable<LibraryArtist>, plays: AlbumPlay[], now: number): Map<string, ArtistPlays> {
  const album = new Map<string, ArtistPlays>()
  for (const p of plays) {
    let a = album.get(p.albumId)
    if (!a) album.set(p.albumId, (a = { plays: 0, lately: 0, last: 0 }))
    a.plays++
    if (p.uts > now - LATELY) a.lately++
    if (p.uts > a.last) a.last = p.uts
  }
  const out = new Map<string, ArtistPlays>()
  for (const { id, albums } of artists) {
    const sum = { plays: 0, lately: 0, last: 0 }
    for (const { id: albumId } of albums) {
      const a = album.get(albumId)
      if (!a) continue
      sum.plays += a.plays
      sum.lately += a.lately
      sum.last = Math.max(sum.last, a.last)
    }
    if (sum.plays) out.set(id, sum)
  }
  return out
}

/** The artists played most lately, most first: the page's front row. */
export function latelyPlayed(artists: LibraryArtist[], plays: Map<string, ArtistPlays>, max: number): LibraryArtist[] {
  const n = (a: LibraryArtist) => plays.get(a.id)?.lately ?? 0
  return artists
    .filter((a) => n(a) > 0)
    .sort((a, b) => n(b) - n(a))
    .slice(0, max)
}

const added = (a: LibraryArtist) => a.albums.reduce((t, al) => ((al.created ?? '') > t ? al.created! : t), '')

/**
 * The artists that match, in the chosen order, and the genres to offer (each counted over the
 * text match). `artists` comes in index order, which is `name` and breaks every tie. "Heard"
 * is most recently heard first and keeps only those you have heard.
 */
export function arrangeArtists(artists: LibraryArtist[], f: { q: string; genre: string; sort: ArtistSort }, plays?: Map<string, ArtistPlays>): { artists: LibraryArtist[]; genres: Facet<string>[] } {
  const q = f.q.trim()
  const genres = new Map<string, Facet<string>>()
  const out: LibraryArtist[] = []
  for (const a of artists) {
    if (q && !fuzzy(q, a.name)) continue
    const own = new Map(a.albums.flatMap(albumGenres).map((g) => [g.toLowerCase(), g]))
    for (const [key, label] of own) {
      const hit = genres.get(key)
      if (hit) hit.count++
      else genres.set(key, { key, label, count: 1 })
    }
    if (!f.genre || own.has(f.genre)) out.push(a)
  }
  const of = (a: LibraryArtist) => plays?.get(a.id)
  if (f.sort === 'played') out.sort((a, b) => (of(b)?.plays ?? 0) - (of(a)?.plays ?? 0))
  if (f.sort === 'albums') out.sort((a, b) => b.albums.length - a.albums.length)
  if (f.sort === 'added') {
    const at = new Map(out.map((a) => [a, added(a)]))
    out.sort((a, b) => (at.get(a)! < at.get(b)! ? 1 : at.get(a)! > at.get(b)! ? -1 : 0))
  }
  return {
    artists: f.sort === 'heard' && plays ? out.filter((a) => of(a)).sort((a, b) => of(b)!.last - of(a)!.last) : out,
    genres: [...genres.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  }
}
