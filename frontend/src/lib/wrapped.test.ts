import { describe, expect, it } from 'vitest'
import type { Scrobble } from './stats'
import { offeredYear, wrapped } from './wrapped'

// Local times, so the test holds in any time zone.
const at = (m: number, d: number, h: number, min = 0, y = 2026) => new Date(y, m, d, h, min).getTime() / 1000
const play = (uts: number, artist: string, track: string, album = 'A'): Scrobble => ({ uts, artist, album, track })

const rows: Scrobble[] = [
  play(at(5, 1, 12, 0, 2025), 'Old', 'Before'), // last year: Old is not new in 2026
  play(at(0, 1, 7), 'Old', 'Morning'), // the first play of 2026, before 08:00
  play(at(0, 2, 23), 'Old', 'Late'),
  play(at(0, 3, 23), 'New', 'Loop', 'N'),
  play(at(2, 14, 22), 'New', 'Loop', 'N'),
  play(at(2, 14, 22, 5), 'New', 'Loop', 'N'),
  play(at(2, 14, 22, 10), 'New', 'Loop', 'N'),
  play(at(2, 14, 15), 'Other', 'Hum', ''),
  play(at(0, 1, 0, 0, 2027), 'Old', 'Next year'),
]
const albumOf = (r: Scrobble) => (r.album === 'N' ? 'al-n' : undefined)
const w = wrapped(rows, 2026, albumOf, () => 180)

describe('wrapped', () => {
  it('counts the year only, in hours of song length', () => {
    expect(w.plays).toBe(7)
    expect(w.hours).toBeCloseTo((7 * 180) / 3600)
    expect(w.days).toBe(4)
    expect(w.yearsWithData).toEqual([2027, 2026, 2025])
  })
  it('ranks artists with their top song and album, and albums without empty names', () => {
    expect(w.topArtists.map((a) => [a.name, a.plays, a.top.track, a.top.plays, a.albumId])).toEqual([
      ['New', 4, 'Loop', 4, 'al-n'],
      ['Old', 2, 'Late', 1, undefined],
      ['Other', 1, 'Hum', 1, undefined],
    ])
    expect(w.topAlbums.map((a) => [a.album, a.plays])).toEqual([
      ['N', 4],
      ['A', 2],
    ])
    expect(w.topSongs[0]).toMatchObject({ track: 'Loop', plays: 4 })
    expect(w.topSongs.map((s) => s.plays)).toEqual([4, 1, 1, 1])
  })
  it('finds the loop day, new artists, the clock, the streak and the first song', () => {
    expect(w.loopDay).toEqual({ song: { artist: 'New', track: 'Loop', albumId: 'al-n' }, date: '2026-03-14', count: 3 })
    expect(w.newArtists).toEqual({ count: 2, examples: [{ name: 'New', albumId: 'al-n' }, { name: 'Other', albumId: undefined }] })
    expect(w.clock.nightOwl).toBeCloseTo(5 / 7)
    expect(w.clock.earlyBird).toBeCloseTo(1 / 7)
    expect(w.clock.peakHour).toBe(22)
    // Two in the morning is a late night, not an early one.
    expect(wrapped([play(at(1, 1, 2), 'Old', 'Late')], 2026, albumOf, () => 180).clock).toMatchObject({ nightOwl: 1, earlyBird: 0 })
    expect(w.longestStreak).toBe(3)
    expect(w.calendar).toHaveLength(365)
    expect([w.streakFrom, ...w.calendar.slice(0, 4)]).toEqual([0, 1, 1, 1, 0])
    expect(w.firstSong).toEqual({ song: { artist: 'Old', track: 'Morning', albumId: undefined }, at: at(0, 1, 7) })
  })
  it('shares the plays out over the styles of their albums, a play of two halved', () => {
    expect(w.styles).toEqual([]) // none given
    const both = wrapped(rows, 2026, (r) => r.album || undefined, () => 180, (id) => (id === 'N' ? ['Noise', 'Rock'] : ['rock']))
    expect(both.styles).toEqual([{ name: 'rock', share: 4 / 6 }, { name: 'noise', share: 2 / 6 }])
  })
  it('an empty year has no facts but still knows the years with data', () => {
    const none = wrapped(rows, 2019, albumOf, () => 180)
    expect([none.plays, none.topArtists, none.loopDay, none.firstSong, none.longestStreak]).toEqual([0, [], undefined, undefined, 0])
    expect(none.yearsWithData).toEqual([2027, 2026, 2025])
  })
})

describe('offeredYear', () => {
  const fifty = Array.from({ length: 50 }, (_, i) => play(at(5, 1, 12, i), 'A', 'T'))
  it('offers this year in December and last year in January, with 50 plays', () => {
    expect(offeredYear(fifty, new Date(2026, 11, 5))).toBe(2026)
    expect(offeredYear(fifty, new Date(2027, 0, 20))).toBe(2026)
    expect(offeredYear(fifty, new Date(2026, 10, 30))).toBeUndefined()
    expect(offeredYear(fifty.slice(1), new Date(2026, 11, 5))).toBeUndefined()
  })
})
