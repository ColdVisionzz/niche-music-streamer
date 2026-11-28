import type { Album } from '../api/subsonic'

export type AlbumSort = 'newest' | 'alphabeticalByName' | 'alphabeticalByArtist' | 'frequent' | 'random'

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

// A missing year sorts last: Infinity - Infinity is NaN, which falls through to the title.
const byArtist = (a: Album, b: Album) =>
  collator.compare(a.artist, b.artist) || (a.year ?? Infinity) - (b.year ?? Infinity) || collator.compare(a.name, b.name)

const COMPARE: Record<Exclude<AlbumSort, 'random'>, (a: Album, b: Album) => number> = {
  newest: (a, b) => (b.created ?? '').localeCompare(a.created ?? ''),
  alphabeticalByName: (a, b) => collator.compare(a.name, b.name) || byArtist(a, b),
  alphabeticalByArtist: byArtist,
  frequent: (a, b) => (b.playCount ?? 0) - (a.playCount ?? 0) || byArtist(a, b),
}

/** A sorted copy; `random` is a fresh shuffle on every call. */
export function sortAlbums(albums: Album[], sort: AlbumSort): Album[] {
  return sort === 'random' ? shuffled(albums) : [...albums].sort(COMPARE[sort])
}

export function shuffled<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}
