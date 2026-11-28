import type { Album } from '../api/subsonic'

export type AlbumSort = 'artist' | 'played' | 'random' | 'unlistened' | 'newest' | 'title'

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
 * The artist key is Navidrome's own artist order: the library index is loaded as
 * alphabeticalByArtist, which follows album-artist sort tags (ND_PREFERSORTTAGS), so
 * "Hi-C" files under "yung hi c" as Navidrome shows it. getAlbumList2 does not expose the
 * sort name itself. An artist ranks where its first album appears; compilations sit under
 * "Various Artists" like any other album artist.
 */
function artistOrder(albums: Album[]) {
  // Keyed by the displayed name, ignoring case: Navidrome keeps "kuru" and "Kuru" as two artists.
  const key = (a: Album) => a.artist.toLowerCase()
  const rank = new Map<string, number>()
  albums.forEach((a, i) => {
    if (!rank.has(key(a))) rank.set(key(a), i)
  })
  const of = (a: Album) => rank.get(key(a))!
  return (a: Album, b: Album) => of(a) - of(b) || byDate(a, b) || byTitle(a, b)
}

/** A sorted copy of `albums`, which must be in the library index's (server) order. `random` reshuffles on every call. */
export function sortAlbums(albums: Album[], sort: AlbumSort): Album[] {
  if (sort === 'random') return shuffled(albums)
  if (sort === 'unlistened') throw new Error('filter by the listened map, then sort by artist')
  const byArtist = artistOrder(albums)
  const compare = {
    artist: byArtist,
    played: (a: Album, b: Album) => (b.playCount ?? 0) - (a.playCount ?? 0) || byArtist(a, b),
    newest: (a: Album, b: Album) => (b.created ?? '').localeCompare(a.created ?? ''),
    title: (a: Album, b: Album) => byTitle(a, b) || byArtist(a, b),
  }[sort]
  return [...albums].sort(compare)
}

export function shuffled<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}
