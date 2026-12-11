import { describe, expect, it } from 'vitest'
import type { PlayPage } from '../api/niche'
import { decodeHistory, mergeHistory, OVERLAP, pageOf, sinceFor } from './scrobbles'

const page = (rows: Array<[number, string, string, string]>): PlayPage => {
  const artists = [...new Set(rows.map((r) => r[1]))]
  const albums = [...new Set(rows.map((r) => r[2]))]
  const tracks = [...new Set(rows.map((r) => r[3]))]
  return { user: 'me', artists, albums, tracks, rows: rows.map(([u, a, al, t]) => [u, artists.indexOf(a), albums.indexOf(al), tracks.indexOf(t)]) }
}

describe('mergeHistory', () => {
  it('re-indexes new rows into the cached dictionaries, skips duplicates, keeps newest first', () => {
    const first = mergeHistory(undefined, page([[20, 'Bladee', 'Gluee', 'Gluee'], [10, 'Ecco2k', 'E', 'Peroxide']]), 'me')
    const next = mergeHistory(first, page([[30, 'Ecco2k', 'E', 'Calcium'], [20, 'Bladee', 'Gluee', 'Gluee']]), 'me')
    expect(next.artists).toEqual(['Bladee', 'Ecco2k'])
    expect(decodeHistory(next)).toEqual([
      { uts: 30, artist: 'Ecco2k', album: 'E', track: 'Calcium' },
      { uts: 20, artist: 'Bladee', album: 'Gluee', track: 'Gluee' },
      { uts: 10, artist: 'Ecco2k', album: 'E', track: 'Peroxide' },
    ])
  })
  it('keeps the same rows array when nothing is new, and starts over for another user', () => {
    const a = mergeHistory(undefined, page([[1, 'x', 'y', 'z']]), 'me')
    expect(mergeHistory(a, page([[1, 'x', 'y', 'z']]), 'me').rows).toBe(a.rows)
    expect(mergeHistory(a, page([[2, 'q', 'r', 's']]), 'someone').rows).toHaveLength(1)
  })
  it('finds duplicates among cached rows newer than the page, not only its own span', () => {
    const a = mergeHistory(undefined, page([[300, 'x', 'y', 'a'], [200, 'x', 'y', 'b'], [100, 'x', 'y', 'c']]), 'me')
    const b = mergeHistory(a, page([[200, 'x', 'y', 'b'], [150, 'x', 'y', 'd'], [150, 'x', 'y', 'd']]), 'me')
    expect(decodeHistory(b).map((r) => r.track)).toEqual(['a', 'b', 'd', 'c'])
  })
})

describe('sinceFor', () => {
  it('fetches everything for an empty cache, then from an hour before the newest row', () => {
    expect(sinceFor(undefined)).toBe(0)
    expect(sinceFor(mergeHistory(undefined, page([]), 'me'))).toBe(0)
    expect(sinceFor(mergeHistory(undefined, page([[OVERLAP + 5, 'a', 'b', 'c'], [3, 'a', 'b', 'd']]), 'me'))).toBe(5)
  })
})

describe('pageOf', () => {
  it('adds one play to a cache, once', () => {
    const a = mergeHistory(undefined, page([[1, 'x', 'y', 'z']]), 'me')
    const b = mergeHistory(a, pageOf({ uts: 2, artist: 'x', album: 'y', track: 'w' }), 'me')
    expect(decodeHistory(b).map((r) => r.track)).toEqual(['w', 'z'])
    expect(mergeHistory(b, pageOf({ uts: 2, artist: 'x', album: 'y', track: 'w' }), 'me')).toBe(b)
  })
})
