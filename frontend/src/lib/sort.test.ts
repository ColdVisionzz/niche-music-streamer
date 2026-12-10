import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { parseSongSort, parseSort, releaseKey, sortAlbums, sortSongs } from './sort'

const al = (name: string, artist: string, extra: Partial<Album> = {}): Album => ({ id: `${artist}/${name}`, name, artist, artistId: artist, songCount: 2, duration: 1, ...extra })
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

  it('year: latest release first, undated last', () => {
    expect(names(sortAlbums(lib, 'year'))).toEqual([
      'MG Ultra', // 2024
      'High the Lonestarr Mixtape', // 2020
      'MRK90 MIX VOL 1', // 2018-03-27
      'The Ugly Art', // 2018-01-01
      'gemini',
      'WLFGRL',
      'Homogenic',
      'Debut',
      'Pet Sounds', // 1966
      'Undated',
    ])
  })

  it('picks: only the picked albums, latest pick first', () => {
    const picked = new Map([['Björk/Debut', '2026-12-01T10:00:00Z'], ['Hi-C/High the Lonestarr Mixtape', '2026-12-03T10:00:00Z']])
    expect(names(sortAlbums(lib, 'picks', undefined, undefined, picked))).toEqual(['High the Lonestarr Mixtape', 'Debut'])
    expect(sortAlbums(lib, 'picks')).toEqual([])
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

  const ratings = new Map([
    ['Björk/Debut', 4.5],
    ['Machine Girl/WLFGRL', 5],
    ['Machine Girl/gemini', 4.5],
    ['The Beach Boys/Pet Sounds', 0.5],
    ['Hi-C/High the Lonestarr Mixtape', 0],
  ])

  it('rating: 5 down to 0.5, then unrated; ties and the unrated in album-artist order', () => {
    expect(names(sortAlbums(lib, 'rating', undefined, ratings))).toEqual([
      'WLFGRL', // 5
      'Debut', // 4.5, Björk before Machine Girl
      'gemini',
      'Pet Sounds', // 0.5
      'Homogenic', // unrated, album-artist order from here
      'High the Lonestarr Mixtape', // 0 counts as unrated
      'The Ugly Art',
      'MRK90 MIX VOL 1',
      'MG Ultra',
      'Undated',
    ])
  })

  it('unlistened: exactly the unrated albums (missing or 0), in album-artist order', () => {
    expect(names(sortAlbums(lib, 'unlistened', undefined, ratings))).toEqual([
      'Homogenic',
      'High the Lonestarr Mixtape',
      'The Ugly Art',
      'MRK90 MIX VOL 1',
      'MG Ultra',
      'Undated',
    ])
    expect(sortAlbums(lib, 'unlistened')).toHaveLength(lib.length)
  })

  // Singles (1 track) can't be rated; a stored rating on one is ignored.
  const withSingles = [...lib, al('Single B', 'Abba', { songCount: 1 }), al('Single A', 'Zappa', { songCount: 1 })]
  const singleRated = new Map([...ratings, ['Abba/Single B', 5]])

  it('rating: singles go last, after the unrated, in album-artist order, even with a stored rating', () => {
    const sorted = names(sortAlbums(withSingles, 'rating', undefined, singleRated))
    expect(sorted).toHaveLength(withSingles.length)
    expect(sorted.slice(0, 4)).toEqual(['WLFGRL', 'Debut', 'gemini', 'Pet Sounds'])
    expect(sorted.slice(-3)).toEqual(['Undated', 'Single B', 'Single A'])
  })

  it('unlistened: leaves singles out', () => {
    expect(names(sortAlbums(withSingles, 'unlistened', undefined, singleRated))).not.toContain('Single A')
    expect(sortAlbums(withSingles, 'unlistened')).toHaveLength(lib.length)
  })
})

describe('parseSort', () => {
  it('keeps current modes, maps old Subsonic keys, and falls back to album artist', () => {
    expect(parseSort('random')).toBe('random')
    expect(parseSort('rating')).toBe('rating')
    expect(parseSort('unlistened')).toBe('unlistened')
    expect(parseSort('frequent')).toBe('played')
    expect(parseSort('alphabeticalByName')).toBe('title')
    expect(parseSort('newest')).toBe('newest')
    expect(parseSort('year')).toBe('year')
    expect(parseSort('picks')).toBe('picks')
    expect(parseSort('nonsense')).toBe('artist')
    expect(parseSort(null)).toBe('artist')
  })
})

describe('sortSongs', () => {
  const so = (title: string, artist: string, duration: number): Song => ({ id: `${artist}/${title}`, title, artist, duration }) as Song
  const songs = [so('b', 'X', 100), so('A', 'Y', 300), so('c', 'X', 200), so('a', 'X', 60), so('d', 'Z', 50)]
  const plays: Record<string, number> = { 'X/b': 6, 'Y/A': 2, 'X/c': 3, 'X/a': 10 } // d never played
  const count = (s: Song) => plays[s.id] ?? 0
  const ids = (xs: Song[]) => xs.map((s) => s.id)

  it('title: A→Z ignoring case, then artist', () => {
    expect(ids(sortSongs(songs, 'title', count))).toEqual(['X/a', 'Y/A', 'X/b', 'X/c', 'Z/d'])
  })

  it('listened: scrobbles × duration, largest first; ties by title', () => {
    // The four played songs all come to 600 s: a tie, so title order; d (unplayed) last.
    expect(ids(sortSongs(songs, 'listened', count))).toEqual(['X/a', 'Y/A', 'X/b', 'X/c', 'Z/d'])
    const more: Record<string, number> = { ...plays, 'X/c': 4 } // c: 800 s, now the most
    expect(ids(sortSongs(songs, 'listened', (s) => more[s.id] ?? 0))[0]).toBe('X/c')
  })

  it('scrobbles: largest first, unplayed last', () => {
    expect(ids(sortSongs(songs, 'scrobbles', count))).toEqual(['X/a', 'X/b', 'X/c', 'Y/A', 'Z/d'])
  })

  it('length: longest first', () => {
    expect(ids(sortSongs(songs, 'length', count))).toEqual(['Y/A', 'X/c', 'X/b', 'X/a', 'Z/d'])
  })

  it('added: newest first, undated last; ties by title', () => {
    const dated = songs.map((s, i) => ({ ...s, created: ['2026-03-01T00:00:00Z', '2026-05-01T00:00:00Z', undefined, '2026-03-01T00:00:00Z', undefined][i] }))
    expect(ids(sortSongs(dated, 'added', count))).toEqual(['Y/A', 'X/a', 'X/b', 'X/c', 'Z/d'])
  })

  it('does not change the input', () => {
    const copy = [...songs]
    sortSongs(songs, 'length', count)
    expect(songs).toEqual(copy)
  })
})

describe('parseSongSort', () => {
  it('keeps known modes and falls back to title', () => {
    expect(parseSongSort('listened')).toBe('listened')
    expect(parseSongSort('length')).toBe('length')
    expect(parseSongSort('added')).toBe('added')
    expect(parseSongSort('rating')).toBe('title')
    expect(parseSongSort(null)).toBe('title')
  })
})
