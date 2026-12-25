import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { journey, type JourneyInput } from './journey'
import { seededRng } from './radio'

// A chain of scenes, each sharing one style with the next: shoegaze … techno.
const SCENES: Array<[artist: string, genres: string[], year: number]> = [
  ['Slowdive', ['Shoegaze'], 1991],
  ['Lush', ['Shoegaze', 'Dream Pop'], 1992],
  ['Cocteau', ['Dream Pop'], 1990],
  ['Seefeel', ['Dream Pop', 'Ambient'], 1993],
  ['Eno', ['Ambient'], 1983],
  ['Aphex', ['Ambient', 'IDM'], 1994],
  ['Autechre', ['IDM'], 1995],
  ['Plaid', ['IDM', 'Techno'], 1997],
  ['Jeff Mills', ['Techno'], 1996],
  ['Metal Band', ['Metal'], 1992],
  ['Polka Band', ['Polka'], 1960],
]
const albums = new Map(SCENES.map(([artist, g, year]) => [artist, { id: artist, name: artist, artist, songCount: 3, duration: 600, year, genres: g.map((name) => ({ name })) } as Album]))
const songs: Song[] = SCENES.flatMap(([artist]) => [0, 1, 2].map((n) => ({ id: `${artist}-${n}`, title: `${artist} ${n}`, artist, album: artist, albumId: artist, duration: 200 })))
const by = (artist: string, n = 0) => songs.find((s) => s.id === `${artist}-${n}`)!
const run = (over: Partial<JourneyInput> = {}) => journey({ from: by('Slowdive'), to: { artist: 'Jeff Mills' }, songs, albums, affinity: () => 0, playsOf: () => 0, rng: seededRng(1), ...over })
const artists = (steps: ReturnType<typeof run>) => steps!.map((x) => x.song.artist)

describe('journey', () => {
  it('goes from scene to scene without a leap, and ends at the target', () => {
    const way = artists(run())
    expect(way.at(-1)).toBe('Jeff Mills')
    expect(way).not.toContain('Slowdive')
    expect(way).not.toContain('Polka Band')
    expect(way).not.toContain('Metal Band')
    // Each step shares a style with the one before.
    const of = (a: string) => SCENES.find(([x]) => x === a)![1]
    ;['Slowdive', ...way].forEach((a, i, l) => i && expect(of(a).some((g) => of(l[i - 1]!).includes(g))).toBe(true))
    expect(new Set(way).size).toBe(way.length)
  })

  it('makes a way of it even between neighbours', () => {
    const way = artists(run({ to: { artist: 'Lush' } }))
    expect(way.at(-1)).toBe('Lush')
    expect(way.length).toBeGreaterThanOrEqual(3)
  })

  it('ends on the very song asked for, and plays the ones you play most on the way', () => {
    const steps = run({ to: { artist: 'Jeff Mills', song: by('Jeff Mills', 2) }, playsOf: (s) => (s.id.endsWith('-1') ? 40 : 0) })!
    expect(steps.at(-1)!.song.id).toBe('Jeff Mills-2')
    expect(steps.slice(0, -1).every((x) => x.song.id.endsWith('-1'))).toBe(true)
  })

  it('takes the sessions you play artists in as a road too, and says what ties each step', () => {
    const pairs = ['metal band,slowdive', 'metal band,polka band']
    const affinity = (a: string, b: string) => (pairs.includes([a, b].sort().join()) ? 0.6 : 0)
    const steps = run({ to: { artist: 'Polka Band' }, affinity })!
    const metal = steps.find((x) => x.song.artist === 'Metal Band')!
    expect(metal.why).toMatch(/^you play them with/)
    expect(run()!.some((x) => /, like /.test(x.why))).toBe(true)
  })

  it('is null with nowhere to go or nothing to go by', () => {
    expect(run({ to: { artist: 'slowdive' } })).toBeNull()
    expect(run({ to: { artist: 'Nobody' } })).toBeNull()
    expect(run({ albums: new Map(), affinity: () => 0 })).toBeNull()
  })

  it('takes a large library in its stride', () => {
    const many = Array.from({ length: 1200 }, (_, i) => ({ id: `s${i}`, title: `t${i}`, artist: `artist ${i}`, album: 'x', albumId: `a${i}`, duration: 200 }) as Song)
    const lib = new Map(many.map((s, i) => [s.albumId, { id: s.albumId, year: 1970 + (i % 50), genres: [{ name: `g${i % 40}` }, { name: `g${(i % 40) + 1}` }] } as Album]))
    const t = performance.now()
    expect(run({ from: many[0]!, to: { artist: 'artist 20' }, songs: many, albums: lib })!.length).toBeGreaterThan(3)
    expect(performance.now() - t).toBeLessThan(1500)
  })
})
