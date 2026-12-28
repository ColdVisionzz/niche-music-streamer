import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { atlas, closest, neighbours, somewhereNew, sway, towards, upright, type Link } from './atlas'
import type { LibraryArtist } from './library'
import { tasteOf } from './taste'

const artist = (id: string, ...genres: string[]): LibraryArtist => ({ id, name: id, letter: 'A', albums: [{ id: 'al-' + id, name: 'LP', artist: id, artistId: id, songCount: 10, duration: 1, genres: genres.map((name) => ({ name })) } as Album] })
const many = (n: number, prefix: string, ...genres: string[]) => Array.from({ length: n }, (_, i) => artist(`${prefix}${i}`, ...genres))
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)
const library = [...many(12, 'gaze', 'Shoegaze', 'Rock'), ...many(12, 'bop', 'Hard Bop', 'Rock'), ...many(10, 'none', 'Rock')]
const feat = (by: string, guest: string, n = 3): Song[] => Array.from({ length: n }, (_, i) => ({ id: by + guest + i, title: `${i} (feat. ${guest})`, artist: by, artistId: by, album: 'LP', albumId: 'al-' + by, duration: 1 }))
// none0 to none4 make songs with the next one each; none5 is on songs with gaze3.
const songs = [...[0, 1, 2, 3].flatMap((i) => feat(`none${i}`, `none${i + 1}`)), ...feat('none5', 'gaze3')]
const make = (lib = library, rows: Parameters<typeof tasteOf>[2] = []) => atlas(lib, tasteOf(lib.flatMap((a) => a.albums), songs, rows))

describe('atlas', () => {
  const map = make()
  const of = (p: string) => map.artists.filter((a) => a.id.startsWith(p))
  const one = (id: string) => map.artists.find((a) => a.id === id)!
  const middle = (p: string) => ({ x: of(p).reduce((n, a) => n + a.x, 0) / of(p).length, y: of(p).reduce((n, a) => n + a.y, 0) / of(p).length })
  const linked = (a: string, b: string, m = map) => m.links.find((l) => [m.artists[l.a]!.id, m.artists[l.b]!.id].sort().join() === [a, b].sort().join())
  it('is the same every time, whatever the order', () => {
    expect(make([...library].reverse())).toEqual(map)
  })
  it('links those on songs together, and never by a wide tag', () => {
    expect(linked('none0', 'none1')?.tie).toBe('songs')
    expect(linked('none5', 'gaze3')?.tie).toBe('songs')
    expect(neighbours(map)[map.artists.indexOf(one('none9'))]).toEqual([])
    expect(dist(one('none0'), one('none1'))).toBeLessThan(dist(one('none0'), middle('bop')))
  })
  it('links those played together', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ['none8', 'bop2'].map((artist, k) => ({ uts: 1e9 - i * 86400 - k * 200, artist, album: '', track: 't' }))).flat()
    expect(linked('none8', 'bop2')).toBeUndefined()
    expect(linked('none8', 'bop2', make(library, rows))?.tie).toBe('plays')
  })
  it('stays sparse: a graph, not a hairball', () => {
    expect(map.links.length).toBeLessThan(map.artists.length * 1.5)
    expect(new Set(map.links.map((l) => `${l.a},${l.b}`)).size).toBe(map.links.length)
  })
  it('gathers a scene, and names it', () => {
    for (const a of of('gaze')) expect(dist(a, middle('gaze'))).toBeLessThan(dist(a, middle('bop')))
    expect(map.places.map((p) => p.name)).toContain('shoegaze')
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
  it('has one of a name the server has twice, and does with next to nothing', () => {
    expect(make([artist('Kuru'), { ...artist('kuru'), id: 'other' }]).artists).toHaveLength(1)
    expect(make([]).artists).toEqual([])
    expect(make(many(5, 'x')).artists).toHaveLength(5)
  })
  it('a big library in a moment', () => {
    const big = Array.from({ length: 3000 }, (_, i) => artist('a' + i, 'g' + (i % 50), 'g' + ((i * 7) % 50)))
    const t = performance.now()
    const taste = tasteOf(big.flatMap((a) => a.albums))
    const u = performance.now()
    atlas(big, taste)
    console.info(`3000 artists: taste ${Math.round(u - t)} ms, map ${Math.round(performance.now() - u)} ms`)
    // About a second alone; the image build runs this beside others on a small machine, and it stops a deploy.
    expect(performance.now() - t).toBeLessThan(20_000)
  }, 30_000)
})

describe('sway', () => {
  it('takes the linked along, leaves the rest, and comes to rest at home', () => {
    const near = neighbours({ artists: Array(3).fill(0) as never, links: [{ a: 0, b: 1, tie: 'songs', w: 1 } as Link] })
    const still = () => [0, 1, 2].map(() => ({ x: 0, y: 0 }))
    const [d, v] = [still(), still()]
    d[0]!.x = 5
    for (let i = 0; i < 60; i++) expect(sway(d, v, near, 0)).toBe(true)
    expect(d[0]!.x).toBe(5)
    expect(d[1]!.x).toBeGreaterThan(1)
    expect(d[2]!.x).toBe(0)
    let steps = 0
    while (sway(d, v, near, undefined)) expect(++steps).toBeLessThan(1000)
    expect(Math.abs(d[0]!.x)).toBeLessThan(0.05)
  })
})

describe('getting around', () => {
  const at = (id: string, x: number, y: number) => ({ id, name: id, x, y, scenes: [], albums: 1 })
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
