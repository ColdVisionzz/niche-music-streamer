import { describe, expect, it } from 'vitest'
import type { Song } from '../api/subsonic'
import { evened, gainDb } from './loudness'

const song = (id: string, albumId: string, replayGain?: Song['replayGain']) => ({ id, albumId, replayGain }) as Song
const tags = { trackGain: -9, trackPeak: 1, albumGain: -7, albumPeak: 1 }

describe('gainDb', () => {
  it("takes the track's gain in a mixed queue and the album's inside an album", () => {
    const s = song('1', 'a', tags)
    expect(gainDb(s, song('x', 'b'), song('y', 'c'))).toBe(-9)
    expect(gainDb(s, undefined, song('2', 'a'))).toBe(-7)
    expect(gainDb(s, song('2', 'a'), song('y', 'c'))).toBe(-7)
    // The same song twice is no album.
    expect(gainDb(s, s, s)).toBe(-9)
  })
  it('falls back to the other gain, and is null without tags', () => {
    expect(gainDb(song('1', 'a', { albumGain: -5, albumPeak: 0.9 }))).toBe(-5)
    expect(gainDb(song('1', 'a', { trackGain: -4 }), undefined, song('2', 'a'))).toBe(-4)
    expect(gainDb(song('1', 'a', {}))).toBeNull()
    expect(gainDb(song('1', 'a', { trackGain: 0, albumGain: 0 }))).toBeNull()
    expect(gainDb(song('1', 'a'))).toBeNull()
    expect(gainDb(undefined)).toBeNull()
  })
  it('turns up only as far as the peak allows', () => {
    expect(gainDb(song('1', 'a', { trackGain: 8, trackPeak: 0.5 }))).toBeCloseTo(6.02, 2)
    expect(gainDb(song('1', 'a', { trackGain: 3, trackPeak: 0.5 }))).toBe(3)
    expect(gainDb(song('1', 'a', { trackGain: 8 }))).toBe(0)
  })
})

it('evened scales the listener’s volume and stays in range', () => {
  expect(evened(0.8, null)).toBe(0.8)
  expect(evened(0.8, -6.0206)).toBeCloseTo(0.4, 4)
  expect(evened(0.8, 12)).toBe(1)
  expect(evened(0, 12)).toBe(0)
})
