import { describe, expect, it } from 'vitest'
import { advance, ease, FADE_MS } from './fade'

describe('the clock of a fade', () => {
  const run = (ms: number) => {
    let [at, n] = [0, 0]
    while (at < 1) [at, n] = [advance(at, ms), n + 1]
    return n * ms
  }
  it('takes the same time at 120, 60 and 30 frames a second', () => {
    for (const hz of [120, 60, 30]) expect(Math.abs(run(1000 / hz) - FADE_MS)).toBeLessThan(1000 / hz + 0.01)
  })
  it('goes on after a hitch instead of jumping to the end', () => {
    expect(advance(0.2, 5000)).toBeCloseTo(0.3)
    expect(advance(0.2, -5)).toBe(0.2)
  })
  it('eases from 0 to 1, never back', () => {
    expect([ease(0), ease(0.5), ease(1)]).toEqual([0, 0.5, 1])
    for (let t = 0; t < 1; t += 0.01) expect(ease(t + 0.01)).toBeGreaterThan(ease(t))
  })
})
