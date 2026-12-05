import { describe, expect, it } from 'vitest'
import { clamp, settled, spring, step } from './spring'

describe('spring', () => {
  it('overshoots a little, then settles on the target', () => {
    const s = spring()
    let peak = 0
    for (let i = 0; i < 300; i++) {
      step(s, 100, 0.18, 0.6, 1)
      peak = Math.max(peak, s.x)
    }
    expect(peak).toBeGreaterThan(100)
    expect(peak).toBeLessThan(110)
    expect(settled(s, 100)).toBe(true)
  })

  it('moves at the same speed at 60 and 120 Hz', () => {
    const a = spring()
    const b = spring()
    for (let i = 0; i < 12; i++) step(a, 100, 0.18, 0.6, 1)
    for (let i = 0; i < 24; i++) step(b, 100, 0.18, 0.6, 0.5)
    expect(Math.abs(a.x - b.x)).toBeLessThan(6)
  })

  it('clamps, and a range narrower than nothing pins to its low end', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-1, 0, 10)).toBe(0)
    expect(clamp(11, 0, 10)).toBe(10)
    expect(clamp(3, 4, 2)).toBe(4)
  })
})
