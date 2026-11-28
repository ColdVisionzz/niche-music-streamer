import { describe, expect, it } from 'vitest'
import { levels } from './spectrum'

describe('levels', () => {
  it('silence is all zeros, full scale all ones', () => {
    expect(levels(new Uint8Array(1024), 16)).toEqual(Array(16).fill(0))
    expect(levels(new Uint8Array(1024).fill(255), 16)).toEqual(Array(16).fill(1))
  })

  it('a bass tone lights the left columns only', () => {
    const bins = new Uint8Array(1024)
    bins[3] = 255 // ~65 Hz at 44.1 kHz with 1024 bins
    const lv = levels(bins, 20)
    expect(lv.slice(0, 5).some((v) => v === 1)).toBe(true)
    expect(lv.slice(10).every((v) => v === 0)).toBe(true)
  })
})
