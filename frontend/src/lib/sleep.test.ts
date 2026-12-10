import { describe, expect, it } from 'vitest'
import type { Song } from '../api/subsonic'
import { parseSleep, sleepLeft } from './sleep'

const song = (id: string, albumId: string) => ({ id, albumId }) as Song

describe('sleepLeft', () => {
  it('counts down to a time', () => {
    expect(sleepLeft({ at: 61_000 }, 1_000, { left: 5 })).toBe(60)
    expect(sleepLeft({ at: 1_000 }, 9_000, { left: 5 })).toBe(0)
  })

  it('ends with the track, or when it changes', () => {
    const t = { end: 'track', id: 's1' } as const
    expect(sleepLeft(t, 0, { song: song('s1', 'a'), left: 12 })).toBe(12)
    expect(sleepLeft(t, 0, { song: song('s2', 'a'), left: 200 })).toBe(0)
  })

  it("waits for the album's last track, then ends with it", () => {
    const a = { end: 'album', id: 'a' } as const
    expect(sleepLeft(a, 0, { song: song('s1', 'a'), next: song('s2', 'a'), left: 12 })).toBe(Infinity)
    expect(sleepLeft(a, 0, { song: song('s2', 'a'), next: song('s3', 'b'), left: 12 })).toBe(12)
    expect(sleepLeft(a, 0, { song: song('s2', 'a'), left: 3 })).toBe(3)
    expect(sleepLeft(a, 0, { song: song('s3', 'b'), left: 200 })).toBe(0)
  })
})

describe('parseSleep', () => {
  const cur = song('s1', 'a')
  it('reads minutes and the ends of things', () => {
    expect(parseSleep('30', cur, 0)).toEqual({ at: 1_800_000 })
    expect(parseSleep('15 min', undefined, 0)).toEqual({ at: 900_000 })
    expect(parseSleep('end of track', cur)).toEqual({ end: 'track', id: 's1' })
    expect(parseSleep('album', cur)).toEqual({ end: 'album', id: 'a' })
    expect(parseSleep('off', cur)).toBe('cancel')
    expect(parseSleep('end of track', undefined)).toBeNull()
    expect(parseSleep('0', cur)).toBeNull()
    expect(parseSleep('tomorrow', cur)).toBeNull()
  })
})
