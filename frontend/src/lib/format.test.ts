import { describe, expect, it } from 'vitest'
import { formatPlays, formatRating, plainBiography, timeAgo } from './format'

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

describe('plainBiography', () => {
  it('drops the Last.fm link, the licence line and any markup, and decodes entities', () => {
    const bio =
      'Machine Girl is a <b>digital hardcore</b> project from Long Island &amp; NYC. It&#39;s loud. <a href="https://www.last.fm/music/Machine+Girl">Read more on Last.fm</a>. User-contributed text is available under the Creative Commons By-SA License; additional terms may apply.'
    expect(plainBiography(bio)).toBe("Machine Girl is a digital hardcore project from Long Island & NYC. It's loud.")
  })

  it('is empty when there is only the link, or nothing', () => {
    expect(plainBiography(' <a href="https://www.last.fm/music/x">Read more on Last.fm</a>')).toBe('')
    expect(plainBiography(undefined)).toBe('')
  })

  it('keeps invalid character codes as text instead of throwing', () => {
    expect(plainBiography('a &#x110000; b &#99999999; c &#abc; d &#X41;&#66;')).toBe('a &#x110000; b &#99999999; c &#abc; d AB')
  })

  it('never lets markup through', () => {
    expect(plainBiography('<img src=x onerror=alert(1)>hi<script>x</script>')).toBe('hix')
  })
})
