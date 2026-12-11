import { describe, expect, it } from 'vitest'
import { fitText, sizeToFit } from './wrappedImage'

const measure = (s: string) => [...s].length * 10

describe('fitText', () => {
  it('keeps text that fits', () => expect(fitText('abc', 30, measure)).toBe('abc'))
  it('cuts with an ellipsis, without a space before it', () => {
    expect(fitText('abcdef', 40, measure)).toBe('abc…')
    expect(fitText('ab cdef', 40, measure)).toBe('ab…')
  })
  it('gives nothing when not even one letter fits', () => expect(fitText('abc', 15, measure)).toBe(''))
})

describe('sizeToFit', () => {
  it('shrinks only what overflows', () => {
    expect(sizeToFit(64, 200, 300)).toBe(64)
    expect(sizeToFit(64, 400, 300)).toBe(48)
  })
})
