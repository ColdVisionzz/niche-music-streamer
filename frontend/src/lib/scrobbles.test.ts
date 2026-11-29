import { describe, expect, it } from 'vitest'
import type { HistoryStatus, ScrobblePage } from '../api/niche'
import { decodeHistory, mergeHistory, sinceFor } from './scrobbles'

const state = (complete: boolean): HistoryStatus => ({ newestUts: 0, oldestUts: 0, complete, total: 0, syncedAt: null, error: null, running: null })
const page = (rows: Array<[number, string, string, string]>, complete = true): ScrobblePage => {
  const artists = [...new Set(rows.map((r) => r[1]))]
  const albums = [...new Set(rows.map((r) => r[2]))]
  const tracks = [...new Set(rows.map((r) => r[3]))]
  return { configured: true, artists, albums, tracks, rows: rows.map(([u, a, al, t]) => [u, artists.indexOf(a), albums.indexOf(al), tracks.indexOf(t)]), state: state(complete) }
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
})

describe('sinceFor', () => {
  it('fetches everything until the cache is complete, then only newer rows', () => {
    expect(sinceFor(undefined)).toBe(0)
    expect(sinceFor(mergeHistory(undefined, page([[5, 'a', 'b', 'c']], false), 'me'))).toBe(0)
    expect(sinceFor(mergeHistory(undefined, page([[5, 'a', 'b', 'c'], [3, 'a', 'b', 'd']]), 'me'))).toBe(5)
  })
})
