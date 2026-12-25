import { describe, expect, it } from 'vitest'
import { isSkip, skipPenalty, withSkip, type Skips } from './skips'

const NOW = 1_800_000_000
const DAY = 86400

describe('skips', () => {
  it('a skip is Next within the first half minute, but not at once', () => {
    expect(isSkip(10, 200)).toBe(true)
    expect(isSkip(0.5, 200)).toBe(false) // on the way to another track
    expect(isSkip(45, 200)).toBe(false)
    expect(isSkip(15, 20)).toBe(false) // most of a skit
  })
  it('weighs a song down, more the more often, and lets go with time', () => {
    const once = withSkip({}, { id: 'a', artist: 'X' }, NOW)
    const twice = withSkip(once, { id: 'a', artist: 'X' }, NOW)
    expect(skipPenalty(once, NOW)('a', 'x')).toBe(3)
    expect(skipPenalty(twice, NOW)('a', 'x')).toBe(4)
    expect(skipPenalty(once, NOW + 90 * DAY)('a', 'x')).toBeCloseTo(0.75)
    expect(skipPenalty(once, NOW)('b', 'x')).toBe(0)
  })
  it('two of an artist lately count against the rest of theirs, for three days', () => {
    const s = withSkip(withSkip({}, { id: 'a', artist: 'X ' }, NOW), { id: 'b', artist: 'x' }, NOW)
    expect(skipPenalty(s, NOW)('c', 'x')).toBe(1)
    expect(skipPenalty(s, NOW)('c', 'y')).toBe(0)
    expect(skipPenalty(s, NOW + 4 * DAY)('c', 'x')).toBe(0)
  })
  it('keeps the latest 400', () => {
    let s: Skips = {}
    for (let i = 0; i < 410; i++) s = withSkip(s, { id: 's' + i, artist: 'X' }, NOW + i)
    expect(Object.keys(s)).toHaveLength(400)
    expect(s.s0).toBeUndefined()
    expect(s.s409).toBeDefined()
  })
})
