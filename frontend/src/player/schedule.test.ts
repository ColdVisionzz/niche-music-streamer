import { describe, expect, it } from 'vitest'
import { nextIndex, prevIndex, shouldPreload } from './schedule'

describe('prevIndex', () => {
  it('moves back, wrapping to the last track only under repeat', () => {
    expect(prevIndex(3, 2, 'off')).toBe(1)
    expect(prevIndex(3, 0, 'off')).toBeNull()
    expect(prevIndex(3, 0, 'all')).toBe(2)
    expect(prevIndex(3, 0, 'one')).toBe(2)
    expect(prevIndex(1, 0, 'all')).toBeNull()
    expect(prevIndex(0, -1, 'all')).toBeNull()
  })
})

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

  it('repeat-one replays only when the track ends on its own; a skip wraps', () => {
    expect(nextIndex(3, 1, 'one', true)).toBe(1)
    expect(nextIndex(3, 1, 'one', false)).toBe(2)
    expect(nextIndex(3, 2, 'one', false)).toBe(0)
  })

  it('handles an empty queue and an index left past the end by a removal', () => {
    expect(nextIndex(0, -1, 'all', true)).toBeNull()
    expect(nextIndex(2, 2, 'all', true)).toBeNull()
  })
})

describe('shouldPreload', () => {
  const idle = { suspended: false, sincePlaying: 5, remaining: 200 }

  it('waits while the current track is still downloading', () => {
    expect(shouldPreload(idle)).toBe(false)
    expect(shouldPreload({ ...idle, sincePlaying: 0 })).toBe(false)
  })

  it('starts once the browser stops fetching', () => {
    expect(shouldPreload({ ...idle, suspended: true })).toBe(true)
  })

  it('starts 20 s after playing as a fallback', () => {
    expect(shouldPreload({ ...idle, sincePlaying: 19.9 })).toBe(false)
    expect(shouldPreload({ ...idle, sincePlaying: 20 })).toBe(true)
  })

  it('starts when under 30 s are left, so a short track preloads in time', () => {
    expect(shouldPreload({ ...idle, sincePlaying: 1, remaining: 29 })).toBe(true)
    expect(shouldPreload({ ...idle, sincePlaying: 0, remaining: 25 })).toBe(true) // a 25 s track
  })

  it('an unknown duration never triggers on its own', () => {
    expect(shouldPreload({ ...idle, remaining: NaN })).toBe(false)
  })
})
