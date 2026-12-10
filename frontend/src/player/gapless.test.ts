import { describe, expect, it } from 'vitest'
import { DECODER_DELAY, seekPoint, segmentAt, segmentEnd, type Segment } from './gapless'

const seg = (start: number, extra: Partial<Segment> = {}): Segment => ({
  id: String(start), url: '', start, end: Infinity, origin: start, delay: 0, padding: 0, done: true, bytes: 0, audioAt: 0, duration: 0, ...extra,
})

describe('segmentEnd', () => {
  it('cuts the delay and padding: a 5.3 s tone track of 204 frames ends at exactly 5.3 s', () => {
    // As measured on the bench (ffmpeg's LAME: delay 576, padding 702).
    for (const d of Object.values(DECODER_DELAY)) {
      const s = { start: 0, delay: 576, padding: 702, origin: -576 - d }
      expect(segmentEnd(s, 204, 1152)).toBe(5.3 * 44100)
    }
  })
  it('the next track starts where the previous one ends', () => {
    const s = { start: 233730, delay: 576, padding: 702, origin: 233730 - 576 - 529 }
    expect(segmentEnd(s, 204, 1152)).toBe(2 * 233730)
  })
  it('no LAME header and a decoder delay: ends where the frames end, not past them', () => {
    expect(segmentEnd({ start: 0, delay: 0, padding: 0, origin: -529 }, 10, 1152)).toBe(11520 - 529)
  })
})

describe('segmentAt', () => {
  const list = [seg(0), seg(44100), seg(88200)]
  it('finds the track playing at a time', () => {
    expect(segmentAt(list, 0, 44100)).toBe(list[0])
    expect(segmentAt(list, 0.999, 44100)).toBe(list[0])
    expect(segmentAt(list, 1, 44100)).toBe(list[1])
    expect(segmentAt(list, 5, 44100)).toBe(list[2])
  })
  it('before the first start (a delay overhang): the first track', () => {
    expect(segmentAt([seg(100)], 0, 44100)?.start).toBe(100)
  })
})

describe('seekPoint', () => {
  // 100 s of 320 kbps CBR: 4,000,000 bytes after a 1044-byte Info frame.
  const track = { bytes: 1044 + 4_000_000, audioAt: 1044, duration: 100 }
  it('is linear in the audio bytes', () => {
    expect(seekPoint(track, 50, 1152, 44100)).toEqual({ byte: 1044 + 2_000_000, frame: Math.floor((50 * 44100) / 1152) })
  })
  it('clamps to the track', () => {
    expect(seekPoint(track, -5, 1152, 44100).byte).toBe(1044)
    expect(seekPoint(track, 500, 1152, 44100).byte).toBeLessThan(track.bytes)
  })
})
