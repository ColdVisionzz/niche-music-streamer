import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { atlas, closest, somewhereNew, towards, upright } from './atlas'
import type { LibraryArtist } from './library'

const artist = (id: string, ...genres: string[]): LibraryArtist => ({ id, name: id, letter: 'A', albums: [{ id: 'al-' + id, name: 'LP', artist: id, artistId: id, songCount: 10, duration: 1, genres: genres.map((name) => ({ name })) } as Album] })
const many = (n: number, prefix: string, ...genres: string[]) => Array.from({ length: n }, (_, i) => artist(`${prefix}${i}`, ...genres))
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
const library = [...many(20, 'gaze', 'Shoegaze', 'Rock'), ...many(20, 'dream', 'Dream Pop', 'Shoegaze'), ...many(20, 'jazz', 'Hard Bop', 'Jazz'), ...many(10, 'none')]

describe('atlas', () => {
  const map = atlas(library)
  const of = (p: string) => map.artists.filter((a) => a.id.startsWith(p))
  const middle = (p: string) => ({ x: of(p).reduce((n, a) => n + a.x, 0) / of(p).length, y: of(p).reduce((n, a) => n + a.y, 0) / of(p).length })
  it('is the same every time, whatever the order', () => {
    expect(atlas([...library].reverse())).toEqual(map)
  })
  it('puts styles that share artists near each other', () => {
    expect(dist(middle('gaze'), middle('dream'))).toBeLessThan(dist(middle('gaze'), middle('jazz')))
    for (const a of of('jazz')) expect(dist(a, middle('jazz'))).toBeLessThan(dist(a, middle('gaze')))
  })
  it('names the places', () => {
    expect(map.places.map((p) => p.name)).toContain('dream pop')
    expect(map.places.every((p) => p.size >= 3)).toBe(true)
  })
  it('leaves room around everyone, and none at NaN', () => {
    for (const [i, a] of map.artists.entries()) {
      expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true)
      for (const b of map.artists.slice(i + 1)) expect(dist(a, b)).toBeGreaterThan(0.6)
    }
  })
  it('is wider than high, and stands up for a phone', () => {
    expect(map.width).toBeGreaterThanOrEqual(map.height)
    expect(Math.max(...map.artists.map((a) => Math.abs(a.x)))).toBeCloseTo(map.width)
    const tall = upright(map)
    expect([tall.width, tall.height]).toEqual([map.height, map.width])
    expect(tall.artists[0]!.x).toBe(map.artists[0]!.y)
  })
  it('without tags: beside the ones played with them, else the outskirts', () => {
    const near = atlas(library, (a, b) => (a === 'none0' && b.startsWith('jazz') ? 0.5 : 0))
    const jazz = near.artists.filter((a) => a.id.startsWith('jazz'))
    const at = near.artists.find((a) => a.id === 'none0')!
    expect(Math.min(...jazz.map((j) => dist(j, at)))).toBeLessThan(2.5)
    expect(atlas([]).artists).toEqual([])
    expect(atlas(many(5, 'x')).artists).toHaveLength(5)
  })
  it('a big library in a moment', () => {
    const big = Array.from({ length: 3000 }, (_, i) => artist('a' + i, 'g' + (i % 50), 'g' + ((i * 7) % 50)))
    const t = performance.now()
    atlas(big)
    expect(performance.now() - t).toBeLessThan(1500)
  })
})

describe('getting around', () => {
  const at = (id: string, x: number, y: number) => ({ id, name: id, x, y, styles: [], albums: 1 })
  const all = [at('o', 0, 0), at('e', 2, 0.5), at('far', 9, 0), at('n', 0, -3)]
  it('by arrow and by distance', () => {
    expect(towards(all[0]!, all, 1, 0)?.id).toBe('e')
    expect(towards(all[0]!, all, 0, -1)?.id).toBe('n')
    expect(towards(all[0]!, all, -1, 0)).toBeUndefined()
    expect(closest(all[0]!, all, 2).map((a) => a.id)).toEqual(['e', 'n'])
  })
  it('somewhere new is unheard and near what is played', () => {
    const plays = (id: string) => (id === 'o' ? 50 : 0)
    expect(somewhereNew(all, plays, () => 0)?.id).toBe('e')
    expect(somewhereNew(all, () => 1)).toBeUndefined()
  })
})
