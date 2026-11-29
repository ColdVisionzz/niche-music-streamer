import { describe, expect, it } from 'vitest'
import { isRatable, ratingFromKey, ratingFromPress, starGlyphs } from './ratings'

describe('starGlyphs', () => {
  it.each([
    [0, '☆☆☆☆☆'],
    [0.5, '½☆☆☆☆'],
    [3.5, '★★★½☆'],
    [5, '★★★★★'],
  ])('%d -> %s', (r, g) => expect(starGlyphs(r)).toBe(g))
})

describe('ratingFromPress', () => {
  it('pointer: right half is the full star, left half the half star', () => {
    expect(ratingFromPress(0, 2, false, false)).toBe(3)
    expect(ratingFromPress(0, 2, true, false)).toBe(2.5)
    expect(ratingFromPress(0, 0, true, false)).toBe(0.5)
  })
  it('pointer: clicking the current value clears it', () => {
    expect(ratingFromPress(3, 2, false, false)).toBe(0)
    expect(ratingFromPress(2.5, 2, true, false)).toBe(0)
  })
  it('touch: a tap chooses the star, tapping again toggles the half', () => {
    expect(ratingFromPress(0, 3, true, true)).toBe(4)
    expect(ratingFromPress(4, 3, false, true)).toBe(3.5)
    expect(ratingFromPress(3.5, 3, false, true)).toBe(4)
    expect(ratingFromPress(2, 3, false, true)).toBe(4)
  })
})

describe('ratingFromKey', () => {
  it('steps by 0.5 and stays within 0–5', () => {
    expect(ratingFromKey(3, 'ArrowRight')).toBe(3.5)
    expect(ratingFromKey(3, 'ArrowDown')).toBe(2.5)
    expect(ratingFromKey(5, 'ArrowUp')).toBe(5)
    expect(ratingFromKey(0, 'ArrowLeft')).toBe(0)
  })
  it('Home, Delete and 0 clear; End and digits jump', () => {
    expect(ratingFromKey(4, 'Home')).toBe(0)
    expect(ratingFromKey(4, 'Delete')).toBe(0)
    expect(ratingFromKey(1, 'End')).toBe(5)
    expect(ratingFromKey(1, '4')).toBe(4)
    expect(ratingFromKey(1, 'x')).toBeUndefined()
  })
})

describe('isRatable', () => {
  it('needs 2 or more tracks', () => {
    expect(isRatable({ songCount: 0 })).toBe(false)
    expect(isRatable({ songCount: 1 })).toBe(false)
    expect(isRatable({ songCount: 2 })).toBe(true)
  })
})
