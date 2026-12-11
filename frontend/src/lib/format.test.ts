import { describe, expect, it } from 'vitest'
import { cleanLink, formatListened, formatListenedShort, formatPlays, formatRating, plainBiography, tabTitle, timeAgo } from './format'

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

describe('formatListened', () => {
  it('minutes under an hour, then hours with one decimal and no trailing .0', () => {
    expect(formatListened(0)).toBe('')
    expect(formatListened(59)).toBe('listened for 1 minute')
    expect(formatListened(30 * 60)).toBe('listened for 30 minutes')
    expect(formatListened(59.6 * 60)).toBe('listened for 1 hour') // rounds to 60 minutes: an hour
    expect(formatListened(3600)).toBe('listened for 1 hour')
    expect(formatListened(1.25 * 3600)).toBe('listened for 1.3 hours')
    expect(formatListened(12 * 3600)).toBe('listened for 12 hours')
  })

  it('has a compact form for list rows', () => {
    expect(formatListenedShort(0)).toBe('')
    expect(formatListenedShort(45 * 60)).toBe('45 min')
    expect(formatListenedShort(3.5 * 3600)).toBe('3.5 h')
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

describe('cleanLink', () => {
  it('drops the query and fragment, and anything but http(s)', () => {
    expect(cleanLink('https://www.last.fm/music/A/B?utm_source=x&ref=y#top')).toBe('https://www.last.fm/music/A/B')
    expect(cleanLink('javascript:alert(1)')).toBeUndefined()
    expect(cleanLink('/rest/x')).toBeUndefined()
    expect(cleanLink(undefined)).toBeUndefined()
  })
})

describe('tabTitle', () => {
  const song = { title: 'Kite', artist: 'Blue Band' }
  it('names the track, playing or paused, and the app with nothing loaded', () => {
    expect(tabTitle(song, true, 'niche')).toBe('▶ Kite · Blue Band')
    expect(tabTitle(song, false, 'niche')).toBe('❚❚ Kite · Blue Band')
    expect(tabTitle(undefined, false, 'niche')).toBe('niche')
  })
})
