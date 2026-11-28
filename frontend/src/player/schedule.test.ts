import { describe, expect, it } from 'vitest'
import { nextIndex } from './schedule'

describe('nextIndex', () => {
  it('moves to the next track', () => {
    expect(nextIndex(3, 0, 'off', true)).toBe(1)
    expect(nextIndex(3, 1, 'all', false)).toBe(2)
  })

  it('stops at the end of the queue unless repeat-all wraps', () => {
    expect(nextIndex(3, 2, 'off', true)).toBeNull()
    expect(nextIndex(3, 2, 'all', true)).toBe(0)
    expect(nextIndex(1, 0, 'all', true)).toBe(0)
  })

  it('repeat-one replays only when the track ends on its own', () => {
    expect(nextIndex(3, 1, 'one', true)).toBe(1)
    expect(nextIndex(3, 1, 'one', false)).toBe(2)
    expect(nextIndex(3, 2, 'one', false)).toBeNull()
  })

  it('handles an empty queue and an index left past the end by a removal', () => {
    expect(nextIndex(0, -1, 'all', true)).toBeNull()
    expect(nextIndex(2, 2, 'all', true)).toBeNull()
  })
})
