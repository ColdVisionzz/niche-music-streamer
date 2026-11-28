import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { releaseKey, sortAlbums } from './sort'

const al = (name: string, artist: string, extra: Partial<Album> = {}): Album => ({ id: `${artist}/${name}`, name, artist, artistId: artist, songCount: 1, duration: 1, ...extra })
const names = (xs: Album[]) => xs.map((a) => a.name)

// Deliberately not in artist order: sorting must not depend on the server's order.
const lib = [
  al('Debut', 'Björk', { year: 1993, created: '2026-01-05' }),
  al('Homogenic', 'Björk', { year: 1997, created: '2026-01-01', playCount: 2 }),
  al('MG Ultra', 'Machine Girl', { year: 2024, created: '2026-01-02', playCount: 3 }),
  al('WLFGRL', 'Machine Girl', { originalReleaseDate: { year: 2014 }, releaseDate: { year: 2014, month: 2, day: 16 }, created: '2026-01-03' }),
  al('Undated', 'Machine Girl'),
  al('The Ugly Art', 'Machine Girl', { year: 2018 }),
  al('MRK90 MIX VOL 1', 'Machine Girl', { releaseDate: { year: 2018, month: 3, day: 27 } }),
  al('gemini', 'Machine Girl', { year: 2015 }),
  al('High the Lonestarr Mixtape', 'Hi-C', { year: 2020, playCount: 9 }),
  al('Pet Sounds', 'The Beach Boys', { year: 1966 }),
]

describe('releaseKey', () => {
  it('prefers the original release, then the release, then the year; missing parts are 01', () => {
    expect(releaseKey(al('a', 'x', { originalReleaseDate: { year: 2014 }, releaseDate: { year: 2015, month: 2, day: 16 } }))).toBe('2014-01-01')
    expect(releaseKey(al('a', 'x', { releaseDate: { year: 2018, month: 3, day: 27 }, year: 2017 }))).toBe('2018-03-27')
    expect(releaseKey(al('a', 'x', { originalReleaseDate: {}, year: 2017 }))).toBe('2017-01-01')
    expect(releaseKey(al('a', 'x'))).toBe('')
  })
})

describe('sortAlbums', () => {
  it('album artist: display name ("The" ignored), then release date (undated last), then title', () => {
    expect(names(sortAlbums(lib, 'artist'))).toEqual([
      'Pet Sounds', // Beach Boys
      'Debut',
      'Homogenic',
      'High the Lonestarr Mixtape', // Hi-C, between Björk and Machine Girl
      'WLFGRL', // 2014
      'gemini', // 2015
      'The Ugly Art', // 2018-01-01 (year only)
      'MRK90 MIX VOL 1', // 2018-03-27
      'MG Ultra', // 2024
      'Undated',
    ])
  })

  it('same date: title, ignoring case and diacritics', () => {
    const xs = [al('élan', 'A', { year: 2020 }), al('Zed', 'A', { year: 2020 }), al('apple', 'A', { year: 2020 })]
    expect(names(sortAlbums(xs, 'artist'))).toEqual(['apple', 'élan', 'Zed'])
  })

  it('keeps an artist together whatever the input order, ignoring case', () => {
    const xs = [al('b', 'Osno1', { year: 2021 }), al('x', 'Other'), al('a', 'osno1', { year: 2020 })]
    expect(names(sortAlbums(xs, 'artist'))).toEqual(['a', 'b', 'x'])
  })

  it('most played first, ties in album-artist order', () => {
    expect(names(sortAlbums(lib, 'played')).slice(0, 4)).toEqual(['High the Lonestarr Mixtape', 'MG Ultra', 'Homogenic', 'Pet Sounds'])
  })

  it('most played can use outside counts (Last.fm) instead of playCount', () => {
    const plays = new Map([['Björk/Debut', 50], ['Machine Girl/WLFGRL', 80]])
    expect(names(sortAlbums(lib, 'played', plays)).slice(0, 2)).toEqual(['WLFGRL', 'Debut'])
  })

  it('recently added first', () => {
    expect(names(sortAlbums(lib, 'newest')).slice(0, 3)).toEqual(['Debut', 'WLFGRL', 'MG Ultra'])
  })

  it('A–Z by title, numbers compared numerically', () => {
    const xs = [al('10 b', 'x'), al('9 a', 'x'), al('Ápple', 'x')]
    expect(names(sortAlbums(xs, 'title'))).toEqual(['9 a', '10 b', 'Ápple'])
  })

  it('random keeps every album and leaves the input alone', () => {
    const copy = [...lib]
    expect(sortAlbums(lib, 'random').map((a) => a.id).sort()).toEqual(copy.map((a) => a.id).sort())
    expect(lib).toEqual(copy)
  })
})
