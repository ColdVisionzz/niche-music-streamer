import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { coPlayAffinity } from './radio'
import { dayNumber, discoverySongs, discoveryStation, mixCovers, mixes, mixLine, mixSongs, nameMixes } from './mixes'
import type { Scrobble } from './stats'

const NOW = 1_800_000_000
const DAY = 86400
const play = (uts: number, artist: string): Scrobble => ({ uts, artist, album: '', track: 'x' })
// Sessions a day apart, each its artists in turn a few minutes apart: newest first.
const sessions = (groups: string[][], days = 10, from = 1) =>
  groups.flatMap((g, k) => Array.from({ length: days }, (_, d) => g.map((a, i) => play(NOW - (from + d * groups.length + k) * DAY - i * 240, a)))).flat()
const sorted = (rows: Scrobble[]) => rows.sort((a, b) => b.uts - a.uts)
const all = () => true
const run = (rows: Scrobble[], day = 20261211) => mixes(rows, coPlayAffinity(rows), all, NOW, day)

describe('mixes', () => {
  const rows = sorted(sessions([['A', 'B', 'C'], ['D', 'E'], ['F', 'G', 'H', 'I']]))

  it('groups the artists you play in the same sessions, each artist in one mix', () => {
    const out = run(rows)
    expect(out.map((m) => m.name)).toEqual(out.map((m) => `${m.artists[0]} mix`))
    expect(out.map((m) => [...m.artists].sort())).toEqual(expect.arrayContaining([['A', 'B', 'C'], ['D', 'E'], ['F', 'G', 'H', 'I']]))
    expect(new Set(out.flatMap((m) => m.artists)).size).toBe(9)
  })

  it('is the same all day and still valid on another', () => {
    expect(run(rows)).toEqual(run(rows))
    const other = run(rows, 20261212)
    expect(other.length).toBe(3)
    expect(new Set(other.flatMap((m) => m.artists)).size).toBe(9)
    expect(dayNumber(new Date(2026, 11, 11, 23, 59))).toBe(20261211)
  })

  it('needs 30 plays in the last 90 days, and leaves out artists the library lacks', () => {
    expect(run(rows.slice(0, 29))).toEqual([])
    expect(run(sorted(sessions([['A', 'B', 'C']], 20, 91))).length).toBe(0)
    expect(mixes(rows, coPlayAffinity(rows), (k) => k !== 'a', NOW, 1).flatMap((m) => m.artists)).not.toContain('A')
  })

  it('makes a mix of one artist only when it is a big share of your plays', () => {
    const solo = sorted([...sessions([['A', 'B']]), ...Array.from({ length: 40 }, (_, i) => play(NOW - 3600 - i * 2 * 3600, 'Z'))])
    expect(run(solo).map((m) => m.artists)).toEqual([['Z'], ['A', 'B']])
    const few = sorted([...sessions([['A', 'B']], 20), ...Array.from({ length: 5 }, (_, i) => play(NOW - 3600 - i * 2 * 3600, 'Z'))])
    expect(run(few).map((m) => m.artists)).toEqual([['A', 'B']])
  })

  it('names and lines', () => {
    expect(mixLine({ name: 'mix 1', artists: ['A', 'B', 'C'] })).toBe('A, B and more')
    expect(mixLine({ name: 'mix 1', artists: ['A', 'B'] })).toBe('A and B')
  })

  it('names a mix after a genre most of its albums share, else its lead artist, never twice', () => {
    const al = (artist: string, genre?: string, genres?: string[]) => ({ artist, genre, genres: genres?.map((name) => ({ name })) }) as Album
    const albums = [al('A', 'Shoegaze'), al('A', 'shoegaze'), al('B', 'Dream Pop', ['Dream Pop', 'Shoegaze']), al('C', 'Jazz'), al('D', 'Rock'), al('E', 'Shoegaze'), al('E')]
    const list = [
      { name: 'A mix', artists: ['A', 'B'] }, // 3 of 3: shoegaze
      { name: 'C mix', artists: ['C', 'D'] }, // 1 of 2 each: under 60 %
      { name: 'E mix', artists: ['E'] }, // 1 of 2, and shoegaze is taken anyway
      { name: 'F mix', artists: ['F'] }, // no albums
    ]
    expect(nameMixes(list, albums).map((m) => m.name)).toEqual(['shoegaze mix', 'C mix', 'E mix', 'F mix'])
    const taken = [al('G', 'Shoegaze'), ...albums]
    expect(nameMixes([{ name: 'A mix', artists: ['A'] }, { name: 'G mix', artists: ['G'] }], taken).map((m) => m.name)).toEqual(['shoegaze mix', 'G mix'])
  })
})

describe('mix covers and songs', () => {
  const album = (artist: string, year: number): Album => ({ id: `${artist}${year}`, name: `${artist} ${year}`, artist, year }) as Album
  const song = (artist: string, n: number): Song => ({ id: `${artist}-${n}`, title: `${artist} ${n}`, album: '', albumId: '', artist, duration: 200 })

  it('takes each artist newest album first, round the artists, up to four', () => {
    const albums = [album('A', 1990), album('A', 2001), album('A', 1980), album('B', 1999), album('C', 2010)]
    expect(mixCovers({ name: 'mix 1', artists: ['A', 'B'] }, albums).map((a) => a.id)).toEqual(['A2001', 'B1999', 'A1990', 'A1980'])
  })

  it('opens with one song per artist in turn from their most played, then a second round, at most six', () => {
    const songs = ['A', 'B', 'C'].flatMap((a) => [0, 1, 2, 3, 4].map((n) => song(a, n)))
    const out = mixSongs({ name: 'mix 1', artists: ['A', 'B', 'C'] }, songs, (s) => 10 - +s.id.slice(2), 1)
    expect(out.map((s) => s.artist)).toEqual(['A', 'B', 'C', 'A', 'B', 'C'])
    expect(out.every((s) => +s.id.slice(2) < 3)).toBe(true)
    expect(new Set(out.map((s) => s.id)).size).toBe(6)
    // Another day opens with other songs from the same top three.
    const ids = (day: number) => mixSongs({ name: 'mix 1', artists: ['A', 'B', 'C'] }, songs, (s) => 10 - +s.id.slice(2), day).map((s) => s.id)
    expect(ids(20261211)).toEqual(ids(20261211))
    expect(ids(20261211)).not.toEqual(ids(20261212))
    // A second copy of a title (a compilation, a reissue) counts as the same song.
    const twice = mixSongs({ name: 'mix 1', artists: ['A'] }, [song('A', 0), { ...song('A', 1), title: 'A 0' }, song('A', 2)], () => 1, 1)
    expect(twice.map((s) => s.title).sort()).toEqual(['A 0', 'A 2'])
  })
})

describe('discovery', () => {
  const song = (id: string, artist: string, albumId: string): Song => ({ id, title: id, artist, albumId, album: albumId, duration: 200 })
  const unheard = [{ id: 'u1' }, { id: 'u2' }] as Album[]
  const songs = [
    ...['a', 'b', 'c'].map((t) => song(`u1${t}`, 'New', 'u1')),
    song('u2a', 'Newer', 'u2'),
    song('u2b', 'Newer', 'u2'),
    ...['x', 'y', 'z', 'w'].map((t) => song(`k${t}`, 'Known', 'k1')),
    song('o1', 'Other', 'o1'),
  ]
  // u2a was played once on another release; kx twice, ky once.
  const plays: Record<string, number> = { u2a: 1, kx: 2, ky: 1 }
  const playsOf = (s: Song) => plays[s.id] ?? 0
  const run = (day = 20261211) => discoverySongs(unheard, ['Known'], songs, playsOf, day)

  it('opens with an unplayed track of each unheard album, then the deep cuts, unplayed first', () => {
    const out = run()
    expect(out.slice(0, 2).map((s) => s.albumId)).toEqual(['u1', 'u2'])
    expect(out[1]!.id).toBe('u2b')
    expect(out.slice(2, 4).map((s) => s.id).sort()).toEqual(['kw', 'kz'])
    expect(out[4]!.id).toBe('ky')
    expect(out).toHaveLength(5)
  })

  it('is the same all day, at most six, and named by the date', () => {
    expect(run()).toEqual(run())
    const more = [...songs, ...['p', 'q', 'r'].map((t) => song(t, 'New', 'n2'))]
    expect(discoverySongs(unheard, ['Known', 'New'], more, playsOf, 1)).toHaveLength(6)
    expect(discoverySongs([], [], songs, playsOf, 1)).toEqual([])
    expect(discoveryStation(20261211)).toBe('discovery · 2026-12-11')
  })
})
