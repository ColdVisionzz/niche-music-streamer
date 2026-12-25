import { describe, expect, it } from 'vitest'
import type { Song } from '../api/subsonic'
import { queueSections, noted, noteOf } from './queueOrigin'

const song = (album: string, n: number): Song => ({ id: `${album}${n}`, title: `${album} ${n}`, album: `Album ${album}`, albumId: album, artist: 'x', duration: 1 })
const A = [1, 2, 3, 4, 5].map((n) => song('a', n))
const sections = (queue: Song[], index: number, manual: Song[] = [], radio: Song[] = [], name?: string) =>
  queueSections(queue, index, (s) => manual.includes(s), (s) => radio.includes(s), name).map((x) => [x.label, x.from, x.to])

describe('queueSections', () => {
  it('names the album when the rest is one album', () => {
    expect(sections(A, 1)).toEqual([['next from Album a', 2, 4]])
    expect(sections(A, 4)).toEqual([])
  })

  it('puts play next ahead of the album, and add to queue after it', () => {
    const next = song('b', 1)
    const added = song('c', 1)
    const queue = [A[0]!, A[1]!, next, A[2]!, A[3]!, added]
    expect(sections(queue, 1, [next, added])).toEqual([
      ['next up', 2, 2],
      ['next from Album a', 3, 4],
      ['next up', 5, 5],
    ])
  })

  it('labels the radio tail with the station', () => {
    const picks = [song('r', 1), song('s', 1)]
    expect(sections([A[0]!, ...picks], 0, [], picks, 'Song')).toEqual([['radio · Song', 1, 2]])
    expect(sections([A[0]!, ...picks], 0, [], picks)).toEqual([['radio', 1, 2]])
  })

  it('calls a mixed tail the queue', () => {
    expect(sections([A[0]!, A[1]!, song('b', 1)], 0)).toEqual([['next from queue', 1, 2]])
  })

  it('puts a journey under its own heading, and leaves the library song without the note', () => {
    const lib = { id: 'j1', albumId: 'x', album: 'X' } as Song
    const step = noted(lib, { why: 'shoegaze, like Lush', label: 'journey · Lush to Eno' })
    expect(noteOf(step)?.why).toBe('shoegaze, like Lush')
    expect(noteOf(lib)).toBeUndefined()
    const none = () => false
    expect(queueSections([lib, step, step, lib], 0, none, none)).toEqual([
      { label: 'journey · Lush to Eno', from: 1, to: 2 },
      { label: 'next from X', from: 3, to: 3 },
    ])
  })
})
