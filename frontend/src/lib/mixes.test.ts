import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import type { AlbumPlay } from './home'
import { dayNumber, discoverySongs, discoveryStation, mixCovers, mixes, mixLine, mixSongs } from './mixes'

const NOW = 1_800_000_000
const DAY = 86400
const album = (id: string, artist: string, genre?: string, extra: Partial<Album> = {}): Album => ({ id, name: id, artist, genre, songCount: 10, duration: 2400, ...extra })
/** `n` plays of each album, a day apart, newest first. */
const listens = (ids: string[], n = 10, from = 1): AlbumPlay[] => Array.from({ length: n }, (_, d) => ids.map((albumId, i) => ({ uts: NOW - (from + d) * DAY - i * 240, albumId, track: 't' + d }))).flat()
/** Three artists, two albums each, of one style. */
const style = (genre: string, artists: string[], year = 1990) => artists.flatMap((a, i) => [0, 1].map((k) => album(`${a}${k}`, a, genre, { year: year + i + k })))
/** No scenes known; how close two artists are. */
const taste = (near: (a: string, b: string) => number = () => 0) => ({ near, scenesOf: () => [], fitOf: () => 0 })
const none = taste()
const DATE = 20261211

describe('mixes', () => {
  const lib = [...style('Shoegaze', ['A', 'B', 'C']), ...style('Boom-Bap', ['D', 'E', 'F'], 2005), ...style('Hard Bop', ['G', 'H', 'I'], 1960)]
  const plays = listens(['A0', 'B0', 'D0', 'E0', 'G0'])
  const run = (p = plays, albums = lib, day = DATE) => mixes(p, albums, none, NOW, day)
  const genresOf = (m: { albumIds: string[] }, albums = lib) => new Set(m.albumIds.map((id) => albums.find((a) => a.id === id)!.genre))

  it('makes one mix per style you play, each of that style only, the played and the unplayed', () => {
    const out = run()
    expect(out.map((m) => m.name).sort()).toEqual(['boom-bap mix', 'hard bop mix', 'shoegaze mix'])
    for (const m of out) expect(genresOf(m).size).toBe(1)
    const shoegaze = out.find((m) => m.name === 'shoegaze mix')!
    expect([...shoegaze.albumIds].sort()).toEqual(['A0', 'A1', 'B0', 'B1', 'C0', 'C1'])
    expect(shoegaze.artists[2]).toBe('C') // no plays: last
    expect(shoegaze.why).toBe('1990–1993')
    expect(new Set(out.flatMap((m) => m.albumIds)).size).toBe(out.flatMap((m) => m.albumIds).length)
  })

  it('leads with the style played most, a rare one over a broad one at the same plays', () => {
    expect(run([...listens(['D0'], 20), ...listens(['A0', 'G0'], 6)].sort((a, b) => b.uts - a.uts))[0]!.name).toBe('boom-bap mix')
    const broad = Array.from({ length: 30 }, (_, i) => album('r' + i, 'R' + i, 'Rock'))
    expect(run(listens(['A0', 'r0'], 20), [...lib, ...broad])[0]!.name).toBe('shoegaze mix')
  })

  it('fills a small style with the one its artists also play, and says so', () => {
    const near = [
      ...['A', 'B'].flatMap((a) => [album(a + '0', a, 'Slowcore'), album(a + '1', a, 'Dream Pop')]),
      album('C0', 'C', 'Slowcore'),
      album('Z0', 'Z', 'Dream Pop'),
      ...style('Techno', ['X', 'Y', 'W']),
    ]
    const m = mixes(listens(['A0', 'B0', 'C0'], 12), near, none, NOW, DATE)[0]!
    expect(m.name).toBe('slowcore mix')
    expect(m.albumIds.slice(0, 3).sort()).toEqual(['A0', 'B0', 'C0'])
    expect(m.albumIds).toContain('Z0')
    expect(m.albumIds.some((id) => 'XYW'.includes(id[0]!))).toBe(false)
    expect(m.why).toBe('dream pop')
  })

  it('goes by moods too, reads spellings of a style as one, and gives an untagged album its artist\'s style', () => {
    const moody = ['A', 'B', 'C'].map((a) => album(a, a, undefined, { moods: ['Melancholic'] }))
    expect(run(listens(['A'], 40), moody)[0]!.name).toBe('melancholic mix')
    const spelt = [album('1', 'A', 'Boom-Bap'), album('2', 'B', 'boom bap'), album('3', 'C', 'Boom-Bap'), album('4', 'C')]
    const m = run(listens(['1'], 40), spelt)[0]!
    expect(m.name).toBe('boom-bap mix')
    expect([...m.albumIds].sort()).toEqual(['1', '2', '3', '4'])
  })

  it('makes none of a tag as wide as "hip hop", and one of a scene the tags know nothing of', () => {
    const wide = [...style('Hip-Hop', ['A', 'B', 'C']), ...style('Rock', ['D', 'E', 'F'])]
    const heard = listens(['A0', 'B0', 'D0'], 12)
    expect(run(heard, wide).map((m) => m.why)).not.toContain('hip-hop')
    const scene = { near: () => 0, scenesOf: (a: string): Array<[string, number]> => ('ABC'.includes(a) ? [['cloud rap', 0.8]] : []), fitOf: (a: Album) => ('ABC'.includes(a.artist) ? 0.8 : 0) }
    const [first] = mixes(heard, wide, scene, NOW, DATE)
    expect([first!.name, [...first!.artists].sort()]).toEqual(['cloud rap mix', ['A', 'B', 'C']])
  })

  it('is the same all day and needs 30 plays in the last 90 days', () => {
    expect(run()).toEqual(run())
    expect(run(plays, lib, 20261212).map((m) => m.name).sort()).toEqual(run().map((m) => m.name).sort())
    expect(dayNumber(new Date(2026, 11, 11, 23, 59))).toBe(DATE)
    expect(run(plays.slice(0, 29))).toEqual([])
    expect(run(listens(['A0', 'B0', 'D0'], 20, 91))).toEqual([])
  })

  it('without tags, groups the artists played in the same sessions, or one on repeat', () => {
    const bare = ['A', 'B', 'C', 'D', 'E', 'Z'].map((a) => album(a, a))
    const together = (x: string, y: string) => ('ABC'.includes(x.toUpperCase()) && 'ABC'.includes(y.toUpperCase()) ? 0.5 : 0)
    const out = mixes(listens(['A', 'B', 'C', 'D']), bare, taste(together), NOW, DATE)
    expect(out.map((m) => [[...m.artists].sort(), m.why])).toEqual([[['A', 'B', 'C'], 'often played together']])
    expect(mixes(listens(['Z'], 40), bare, none, NOW, DATE).map((m) => [m.artists, m.why])).toEqual([[['Z'], 'on repeat lately']])
  })

  it('lines', () => {
    expect(mixLine({ artists: ['A', 'B', 'C'] })).toBe('A, B and more')
    expect(mixLine({ artists: ['A', 'B'] })).toBe('A and B')
  })
})

describe('mix covers and songs', () => {
  const song = (artist: string, n: number): Song => ({ id: `${artist}-${n}`, title: `${artist} ${n}`, album: '', albumId: artist, artist, duration: 200 })
  const mix = (...artists: string[]) => ({ name: '', why: '', artists, albumIds: artists })

  it('covers: the best fitting album of each artist first, round the artists, up to four', () => {
    const albums = [album('a1', 'A'), album('a2', 'A'), album('a3', 'A'), album('b1', 'B'), album('x', 'A')]
    expect(mixCovers({ ...mix('A', 'B'), albumIds: ['a2', 'b1', 'a1', 'a3'] }, albums).map((a) => a.id)).toEqual(['a2', 'b1', 'a1', 'a3'])
  })

  it('opens with one song per artist in turn from their most played, then a second round, at most six', () => {
    const songs = ['A', 'B', 'C'].flatMap((a) => [0, 1, 2, 3, 4].map((n) => song(a, n)))
    const out = mixSongs(mix('A', 'B', 'C'), songs, (s) => 10 - +s.id.slice(2), 1)
    expect(out.map((s) => s.artist)).toEqual(['A', 'B', 'C', 'A', 'B', 'C'])
    expect(out.every((s) => +s.id.slice(2) < 3)).toBe(true)
    expect(new Set(out.map((s) => s.id)).size).toBe(6)
    // Another day opens with other songs from the same top three.
    const ids = (day: number) => mixSongs(mix('A', 'B', 'C'), songs, (s) => 10 - +s.id.slice(2), day).map((s) => s.id)
    expect(ids(20261211)).toEqual(ids(20261211))
    expect(ids(20261211)).not.toEqual(ids(20261212))
    // Nothing off the mix's albums.
    expect(mixSongs({ ...mix('A', 'B'), albumIds: ['B'] }, songs, () => 1, 1).every((s) => s.albumId === 'B')).toBe(true)
    // A second copy of a title (a compilation, a reissue) counts as the same song.
    const twice = mixSongs(mix('A'), [song('A', 0), { ...song('A', 1), title: 'A 0' }, song('A', 2)], () => 1, 1)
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
