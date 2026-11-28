import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { sortAlbums } from './sort'

const al = (name: string, artist: string, extra: Partial<Album> = {}): Album => ({ id: name, name, artist, songCount: 1, duration: 1, ...extra })
const names = (xs: Album[]) => xs.map((a) => a.name)

const lib = [
  al('MG Ultra', 'Machine Girl', { year: 2024, created: '2026-01-02', playCount: 3 }),
  al('WLFGRL', 'Machine Girl', { year: 2014, created: '2026-01-03' }),
  al('10,000 gecs', '100 gecs', { year: 2023, created: '2026-01-01', playCount: 9 }),
  al('1000 gecs', '100 gecs', { year: 2019, created: '2026-01-04', playCount: 3 }),
  al('Undated', 'Machine Girl'),
  al('élan', 'Ásgeir', { year: 2020 }),
]

describe('sortAlbums', () => {
  it('by artist: artist, then year (missing last), then title; case and accents ignored', () => {
    expect(names(sortAlbums(lib, 'alphabeticalByArtist'))).toEqual(['1000 gecs', '10,000 gecs', 'élan', 'WLFGRL', 'MG Ultra', 'Undated'])
  })

  it('A–Z by title (numeric collation reads "10,000" as 10)', () => {
    expect(names(sortAlbums(lib, 'alphabeticalByName'))).toEqual(['10,000 gecs', '1000 gecs', 'élan', 'MG Ultra', 'Undated', 'WLFGRL'])
  })

  it('newest added first', () => {
    expect(names(sortAlbums(lib, 'newest')).slice(0, 4)).toEqual(['1000 gecs', 'WLFGRL', 'MG Ultra', '10,000 gecs'])
  })

  it('most played first, ties in artist order', () => {
    expect(names(sortAlbums(lib, 'frequent')).slice(0, 3)).toEqual(['10,000 gecs', '1000 gecs', 'MG Ultra'])
  })

  it('random keeps every album and leaves the input alone', () => {
    const copy = [...lib]
    expect(sortAlbums(lib, 'random').map((a) => a.id).sort()).toEqual(copy.map((a) => a.id).sort())
    expect(lib).toEqual(copy)
  })
})
