import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import type { LibraryArtist } from './library'
import { starterQueue, starters } from './starter'

const artist = (name: string, ...albums: string[]) => ({ id: name, name, albums: albums.map((id) => ({ id }) as Album), letter: 'A' }) as LibraryArtist
const songs = (albumId: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${albumId}-${i}`, albumId }) as Song)

describe('starters', () => {
  it('leaves out who is nobody, and keeps an order for the day', () => {
    const all = [artist('Various Artists', 'v1', 'v2'), artist('A', 'a1'), artist('B', 'b1', 'b2'), artist('C', 'c1')]
    const today = starters(all, 1).map((a) => a.name)
    expect([...today].sort()).toEqual(['A', 'B', 'C'])
    expect(starters(all, 1).map((a) => a.name)).toEqual(today)
  })
})

describe('starterQueue', () => {
  const a = artist('A', 'a1', 'a2')
  const b = artist('B', 'b1')
  const all = [...songs('a1', 3), ...songs('a2', 3), ...songs('b1', 2), ...songs('z', 9)]
  it('takes turns, moves on to another album, and has nothing of anyone else', () => {
    const got = starterQueue([a, b], all, 4, () => 0.5).map((s) => s.albumId)
    expect(got).toEqual(['a1', 'b1', 'a2', 'b1'])
  })
  it('goes on with who is left, and has no song twice', () => {
    const got = starterQueue([a, b, artist('A and B', 'a1', 'b1')], all, 99)
    expect(got).toHaveLength(8)
    expect(new Set(got).size).toBe(8)
  })
})
