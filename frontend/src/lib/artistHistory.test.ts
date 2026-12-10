import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import type { LibraryArtist } from './library'
import { block, closeArtists, playsPerMonth } from './artistHistory'

// Local noon, so the tests pass in any time zone.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime() / 1000
const NOW = at(2026, 12, 10)

describe('plays per month', () => {
  it('buckets local months across a year boundary, oldest first, square-root scaled to the peak', () => {
    const uts = [at(2026, 12, 1), ...Array(8).fill(at(2026, 1, 15)), at(2025, 12, 31, 23), at(2025, 1, 1), at(2024, 12, 31)]
    const p = playsPerMonth(uts, NOW)!
    expect(p.levels).toHaveLength(24)
    expect(p.levels[0]).toBe(3) // 2025-01, √(1/8)·8 rounded up; 2024-12 falls outside
    expect(p.levels[11]).toBe(3) // 2025-12
    expect(p.levels[12]).toBe(8) // 2026-01
    expect(p.levels[23]).toBe(3) // 2026-12
    expect(p.levels.filter((l) => l === 0)).toHaveLength(20)
    expect(p.peak).toEqual({ month: '2026-01', plays: 8 })
    expect([1, 8, 0].map(block)).toEqual(['▁', '█', ''])
  })

  it('is null with nothing in the window', () => {
    expect(playsPerMonth([], NOW)).toBeNull()
    expect(playsPerMonth([at(2020, 5, 1)], NOW)).toBeNull()
    expect(playsPerMonth([at(2025, 11, 1)], NOW, 12)).toBeNull()
  })
})

describe('close artists', () => {
  const artist = (id: string, name: string, ...genres: string[]): LibraryArtist => ({
    id,
    name,
    letter: name[0]!,
    albums: genres.map((genre, i) => ({ id: `${id}-${i}`, name: 'x', artist: name, songCount: 1, duration: 1, genre }) as Album),
  })
  const me = artist('a', 'Me', 'Rock; Shoegaze')
  const all = [me, artist('b', 'Genre Two', 'Shoegaze', 'rock'), artist('c', 'Genre One', 'Rock'), artist('d', 'Co Play', 'Jazz'), artist('e', 'Nothing', 'Folk'), artist('f', 'me ', 'Rock')]
  const affinity = (x: string, y: string) => (x === 'me' && y === 'co play' ? 0.5 : 0)

  it('ranks shared sessions, then shared genres; drops self and the unrelated', () => {
    expect(closeArtists(me, all, affinity).map((a) => a.id)).toEqual(['d', 'b', 'c'])
  })

  it('caps the list', () => {
    const many = Array.from({ length: 12 }, (_, i) => artist(`x${i}`, `X${i}`, 'Rock'))
    expect(closeArtists(me, [me, ...many], () => 0)).toHaveLength(8)
  })
})
