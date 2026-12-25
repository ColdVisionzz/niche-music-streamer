import { describe, expect, it } from 'vitest'
import type { Song } from '../api/subsonic'
import { formatBytes, plan, standing, wanted, type Kept } from './offline'

const song = (id: string, albumId: string, track = 1, discNumber = 1) => ({ id, albumId, track, discNumber, title: id, duration: 100 }) as Song
const kept = (pins: Kept['pins'], ...songs: Song[]): Kept => ({ pins, songs: Object.fromEntries(songs.map((s) => [s.id, { song: s, bytes: 1e6 }])) })
const ids = (songs: Song[]) => songs.map((s) => s.id)
const library = [song('b2', 'b', 2), song('a1', 'a'), song('b1', 'b'), song('b3', 'b', 1, 2), song('c1', 'c')]

describe('plan', () => {
  it('fetches the albums chosen, in the order chosen and each in its own order, then the likes', () => {
    const p = plan(kept({ albums: ['b', 'a'], liked: true }), library, { c1: library[4]!, a1: library[1]! })
    expect(ids(p.get)).toEqual(['b1', 'b2', 'b3', 'a1', 'c1'])
    expect(p).toMatchObject({ drop: [], total: 5 })
  })
  it('skips what is here, and drops what nothing asks for any more', () => {
    const p = plan(kept({ albums: ['b'], liked: false }, song('b1', 'b'), song('a1', 'a')), library)
    expect(ids(p.get)).toEqual(['b2', 'b3'])
    expect(p.drop).toEqual(['a1'])
  })
  it('drops nothing on a guess: not while the likes are unknown, nor when the library did not answer', () => {
    expect(plan(kept({ albums: [], liked: true }, song('c1', 'c')), library, undefined).drop).toEqual([])
    expect(plan(kept({ albums: ['b'], liked: false }, song('b1', 'b')), []).drop).toEqual([])
    expect(plan(kept({ albums: [], liked: true }, song('c1', 'c')), library, {}).drop).toEqual(['c1'])
  })
})

it('keeps a liked song of an album that is no longer kept', () => {
  expect(wanted(song('a1', 'a'), { albums: [], liked: true }, { a1: {} })).toBe(true)
  expect(wanted(song('a1', 'a'), { albums: [], liked: false }, { a1: {} })).toBe(false)
})

it('says how much of an album or of the likes is here', () => {
  const s = kept({ albums: ['b'], liked: true }, song('b1', 'b'), song('c1', 'c'))
  expect(standing(s, { id: 'b', songCount: 3 })).toEqual({ on: true, here: 1, total: 3, all: false })
  expect(standing(s, { id: 'a', songCount: 1 })).toMatchObject({ on: false, all: false })
  expect(standing(s, 'liked', { c1: {} })).toEqual({ on: true, here: 1, total: 1, all: true })
})

it('writes sizes short', () => {
  expect([840_000, 12_300_000, 1_440_000_000].map(formatBytes)).toEqual(['840 kB', '12 MB', '1.4 GB'])
})
