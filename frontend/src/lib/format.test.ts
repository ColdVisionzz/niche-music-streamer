import { describe, expect, it } from 'vitest'
import { formatPlays, formatRating, timeAgo } from './format'

describe('timeAgo', () => {
  const now = new Date(2026, 10, 28, 15, 0).getTime()
  const ago = (ms: number) => (now - ms) / 1000

  it('reads like a scrobble list', () => {
    expect(timeAgo(undefined, now)).toBe('now playing')
    expect(timeAgo(ago(20_000), now)).toBe('just now')
    expect(timeAgo(ago(3 * 60_000), now)).toBe('3 min ago')
    expect(timeAgo(ago(5 * 3_600_000), now)).toBe('5 h ago')
    expect(timeAgo(new Date(2026, 10, 27, 23, 30).getTime() / 1000, now)).toBe('yesterday')
    expect(timeAgo(new Date(2026, 10, 24, 12, 0).getTime() / 1000, now)).toBe('4 days ago')
    expect(timeAgo(new Date(2026, 9, 1).getTime() / 1000, now)).not.toMatch(/ago|2026/)
    expect(timeAgo(new Date(2025, 9, 1).getTime() / 1000, now)).toMatch(/2025/)
  })
})

describe('formatRating and formatPlays', () => {
  it('show a dash when unrated and nothing for zero plays', () => {
    expect(formatRating(4.5)).toBe('4.5/5')
    expect(formatRating(0)).toBe('–/5')
    expect(formatPlays(0)).toBe('')
    expect(formatPlays(undefined)).toBe('')
    expect(formatPlays(1)).toBe('1 play')
    expect(formatPlays(312)).toBe('312 plays')
  })
})
