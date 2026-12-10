import { describe, expect, it } from 'vitest'
import { nextIndex } from './useRovingGrid'

// 10 cards, 4 wide: rows 0-3, 4-7, 8-9.
describe('nextIndex', () => {
  it('moves by one sideways and stops at the ends', () => {
    expect(nextIndex(2, 'ArrowRight', 4, 10)).toBe(3)
    expect(nextIndex(4, 'ArrowLeft', 4, 10)).toBe(3)
    expect(nextIndex(0, 'ArrowLeft', 4, 10)).toBe(0)
    expect(nextIndex(9, 'ArrowRight', 4, 10)).toBe(9)
  })
  it('moves by a row up and down', () => {
    expect(nextIndex(2, 'ArrowDown', 4, 10)).toBe(6)
    expect(nextIndex(6, 'ArrowUp', 4, 10)).toBe(2)
    expect(nextIndex(2, 'ArrowUp', 4, 10)).toBe(2)
  })
  it('drops to the last card from above a short last row, and stays on the last row', () => {
    expect(nextIndex(7, 'ArrowDown', 4, 10)).toBe(9)
    expect(nextIndex(9, 'ArrowDown', 4, 10)).toBe(9)
    expect(nextIndex(3, 'ArrowDown', 4, 4)).toBe(3)
  })
  it('jumps with Home and End', () => {
    expect(nextIndex(5, 'Home', 4, 10)).toBe(0)
    expect(nextIndex(5, 'End', 4, 10)).toBe(9)
  })
  it('leaves up and down to the page in a single row, and other keys always', () => {
    expect(nextIndex(2, 'ArrowDown', 0, 10)).toBeNull()
    expect(nextIndex(2, 'ArrowUp', 0, 10)).toBeNull()
    expect(nextIndex(2, 'ArrowRight', 0, 10)).toBe(3)
    expect(nextIndex(2, 'Enter', 4, 10)).toBeNull()
  })
})
