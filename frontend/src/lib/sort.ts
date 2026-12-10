import type { Album, Song } from '../api/subsonic'
import { isRatable } from './ratings'

/** The album sort modes, in the order the sort control shows them. */
export const ALBUM_SORTS = ['picks', 'artist', 'played', 'rating', 'unlistened', 'random', 'year', 'newest', 'title'] as const
export type AlbumSort = (typeof ALBUM_SORTS)[number]

// Values saved by earlier versions, which used the Subsonic list types as keys.
const OLD_SORTS: Record<string, AlbumSort> = { alphabeticalByArtist: 'artist', frequent: 'played', alphabeticalByName: 'title' }

/** The sort mode for a saved value; anything unknown is album artist. */
export function parseSort(saved: string | null): AlbumSort {
  return ALBUM_SORTS.find((key) => key === saved) ?? OLD_SORTS[saved ?? ''] ?? 'artist'
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/**
 * Release date as YYYY-MM-DD: the original release, then this edition's release, then the year.
 * Missing month or day count as 01. Empty when the album has no date at all.
 */
export function releaseKey(a: Album): string {
  const d = [a.originalReleaseDate, a.releaseDate].find((x) => x?.year) ?? (a.year ? { year: a.year } : undefined)
  if (!d?.year) return ''
  const p = (n = 1) => String(n).padStart(2, '0')
  return `${String(d.year).padStart(4, '0')}-${p(d.month)}-${p(d.day)}`
}

// Albums without a date go last within their artist. Plain comparison: the keys are ISO dates.
const byDate = (a: Album, b: Album) => {
  const x = releaseKey(a) || '9999'
  const y = releaseKey(b) || '9999'
  return x < y ? -1 : x > y ? 1 : 0
}
const byTitle = (a: Album, b: Album) => collator.compare(a.name, b.name)

/**
 * Artists sort by their displayed name, ignoring case, accents and a leading "The", so
 * "kuru" and "Kuru" (two artists in Navidrome) and "Björk"/"Bjork" share one place. The
 * owner chose this over sort tags, which are on few albums and disagree within
 * artists. Compilations sort under "Various Artists", their album artist.
 */
const artistName = (a: Album) => a.artist.replace(/^the\s+/i, '')
const byArtist = (a: Album, b: Album) => collator.compare(artistName(a), artistName(b)) || byDate(a, b) || byTitle(a, b)

/**
 * A sorted copy of `albums`. `random` reshuffles on every call. `played` uses `plays` (album id -> count)
 * when given, else Navidrome's playCount. `rating` and `unlistened` use `ratings` (album id -> stars);
 * a missing or 0 rating is unrated. `unlistened` keeps only the unrated albums, in album-artist order.
 * Singles can't be rated (isRatable): `rating` puts them last, after the unrated albums, and
 * `unlistened` leaves them out, since they could never leave it. `year` is release date, latest
 * first; undated albums go last. `picks` keeps only the albums in `picked` (album id -> ISO time
 * picked), latest pick first.
 */
export function sortAlbums(albums: Album[], sort: AlbumSort, plays?: Map<string, number>, ratings?: Map<string, number>, picked?: Map<string, string>): Album[] {
  const count = (a: Album) => (plays ? (plays.get(a.id) ?? 0) : (a.playCount ?? 0))
  const stars = (a: Album) => (isRatable(a) ? (ratings?.get(a.id) ?? 0) : -1)
  if (sort === 'random') return shuffled(albums)
  if (sort === 'picks') return albums.filter((a) => picked?.has(a.id)).sort((a, b) => picked!.get(b.id)!.localeCompare(picked!.get(a.id)!) || byArtist(a, b))
  if (sort === 'unlistened') return albums.filter((a) => stars(a) === 0).sort(byArtist)
  const compare = {
    artist: byArtist,
    played: (a: Album, b: Album) => count(b) - count(a) || byArtist(a, b),
    rating: (a: Album, b: Album) => stars(b) - stars(a) || byArtist(a, b),
    year: (a: Album, b: Album) => releaseKey(b).localeCompare(releaseKey(a)) || byArtist(a, b), // '' sorts last
    newest: (a: Album, b: Album) => (b.created ?? '').localeCompare(a.created ?? ''),
    title: (a: Album, b: Album) => byTitle(a, b) || byArtist(a, b),
  }[sort]
  return [...albums].sort(compare)
}

/** The song sort modes, in the order the songs page's control shows them. */
export const SONG_SORTS = ['title', 'added', 'listened', 'scrobbles', 'length'] as const
export type SongSort = (typeof SONG_SORTS)[number]

/** The song sort mode for a saved value; anything unknown is title. */
export function parseSongSort(saved: string | null): SongSort {
  return SONG_SORTS.find((key) => key === saved) ?? 'title'
}

const bySongTitle = (a: Song, b: Song) => collator.compare(a.title, b.title) || collator.compare(a.artist, b.artist)

/**
 * A sorted copy of `songs`: title A→Z (then artist), newest added first (undated last), or
 * largest first by listened time (scrobbles × duration), scrobbles or length. Ties fall back to
 * title. `count` is a song's scrobbles.
 */
export function sortSongs(songs: Song[], sort: SongSort, count: (s: Song) => number): Song[] {
  if (sort === 'title') return [...songs].sort(bySongTitle)
  if (sort === 'added') {
    // Plain comparison, not localeCompare: the keys are ISO dates, and '' sorts last.
    const at = (s: Song) => s.created ?? ''
    return [...songs].sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : bySongTitle(a, b)))
  }
  const key = { listened: (s: Song) => count(s) * (s.duration || 0), scrobbles: count, length: (s: Song) => s.duration || 0 }[sort]
  const keys = new Map(songs.map((s) => [s, key(s)])) // once per song, not per comparison
  return [...songs].sort((a, b) => keys.get(b)! - keys.get(a)! || bySongTitle(a, b))
}

export function shuffled<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}
