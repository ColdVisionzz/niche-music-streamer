import { describe, expect, it } from 'vitest'
import type { Digest } from '../api/niche'
import type { Song } from '../api/subsonic'
import { blend } from './blend'

const song = (artist: string, n: number): Song => ({ id: `${artist}${n}`, title: `t${n}`, artist, album: `${artist} lp`, albumId: artist, duration: 200 }) as Song
const songs = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].flatMap((a) => [1, 2, 3, 4, 5, 6].map((n) => song(a, n)))
const plays = (...rows: Array<[string, number, number]>): Digest => rows.map(([artist, t, n]) => [artist, `${artist} lp`, `t${t}`, n])

const ann = plays(['A', 1, 9], ['A', 2, 8], ['A', 3, 7], ['A', 4, 7], ['B', 1, 5], ['C', 1, 4], ['C', 2, 3])
const bob = plays(['A', 1, 4], ['D', 1, 9], ['D', 2, 9], ['B', 2, 6], ['E', 1, 2], ['F', 1, 1])

describe('blend', () => {
  it('is one mix for both sides, seen from each', () => {
    const x = blend(ann, bob, songs, 'ann', 'bob', 20261226)
    const y = blend(bob, ann, songs, 'bob', 'ann', 20261226)
    expect(x.songs.map((s) => s.song.id)).toEqual(y.songs.map((s) => s.song.id))
    expect(x.match).toBeCloseTo(y.match)
    expect(x.artists).toEqual(y.artists)
    const swap = { both: 'both', me: 'them', them: 'me' } as const
    expect(x.songs.map((s) => swap[s.from])).toEqual(y.songs.map((s) => s.from))
  })
  it('says whose each song is, opens with a shared one and keeps to three an artist', () => {
    const { songs: mix, artists } = blend(ann, bob, songs, 'ann', 'bob', 1)
    expect(mix[0]!.song.id).toBe('A1')
    expect(mix[0]).toMatchObject({ from: 'both', mine: 9, theirs: 4 })
    expect(mix.find((s) => s.song.id === 'D1')!.from).toBe('them')
    expect(mix.find((s) => s.song.id === 'C1')!.from).toBe('me')
    expect(mix.filter((s) => s.song.artist === 'A')).toHaveLength(3)
    expect(new Set(mix.map((s) => s.song.id)).size).toBe(mix.length)
    expect(artists).toEqual(['B', 'A']) // bob plays B more than A
  })
  it('is 1 for the same taste and 0 for none in common, or no plays at all', () => {
    expect(blend(ann, ann, songs, 'ann', 'bob', 1).match).toBeCloseTo(1)
    expect(blend(plays(['A', 1, 3]), plays(['D', 1, 3]), songs, 'ann', 'bob', 1)).toMatchObject({ match: 0, artists: [] })
    expect(blend([], bob, songs, 'ann', 'bob', 1).match).toBe(0)
    expect(blend([], [], songs, 'ann', 'bob', 1).songs).toEqual([])
  })
})
