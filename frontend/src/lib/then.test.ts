import { describe, expect, it } from 'vitest'
import type { Song } from '../api/subsonic'
import type { Scrobble } from './stats'
import { beside, lookBack, parseWhen, playAgain, someMonth, whenOf, yearRows } from './then'

const NOW = new Date(2026, 11, 26, 2)
const now = NOW.getTime() / 1000
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime() / 1000
const play = (uts: number, artist: string, track: string, album = 'LP'): Scrobble => ({ uts, artist, album, track })
const newest = (rows: Scrobble[]) => [...rows].sort((a, b) => b.uts - a.uts)
const song = (id: string, artist: string, title: string, album = 'LP') => ({ id, artist, title, album, albumId: album, duration: 200 }) as Song
const key = (t: string) => parseWhen(t, NOW)?.key

describe('words for a time', () => {
  it('years, months, days and seasons', () => {
    expect(key('2019')).toBe('2019')
    expect(key('July 2019')).toBe('2019-07')
    expect(key('jul 2019')).toBe('2019-07')
    expect(key('2019-07')).toBe('2019-07')
    expect(key('14 july 2019')).toBe('2019-07-14')
    expect(key('July 4th, 2019')).toBe('2019-07-04')
    expect(key('the summer of 2016')).toBe('2016-summer')
    expect(key('fall 2016')).toBe('2016-autumn')
    expect(whenOf('2019-winter')!.label).toBe('winter 2019–20')
    expect(whenOf('2019-winter')!.to).toBe(at(2020, 3, 1, 0))
  })
  it('without a year, the latest that has begun', () => {
    expect(key('july')).toBe('2026-07')
    expect(key('december')).toBe('2026-12')
    expect(key('last december')).toBe('2025-12')
    expect(key('31 december')).toBe('2025-12-31')
    expect(key('29 february')).toBe('2024-02-29')
    expect(key('summer')).toBe('2026-summer')
    expect(key('winter')).toBe('2026-winter')
    expect(key('last winter')).toBe('2025-winter')
  })
  it('so long ago', () => {
    expect(key('a year ago')).toBe('2025-12')
    expect(key('3 months ago')).toBe('2026-09')
    expect(key('2 weeks ago')).toBe('2026-12-12')
    expect(key('yesterday')).toBe('2026-12-25')
    expect(key('last month')).toBe('2026-11')
    expect(key('last year')).toBe('2025')
  })
  it('no time, or one to come', () => {
    for (const t of ['', 'slowdive', 'ma', '31 june 2019', '2019-13', '2031', 'january 2027', '14']) expect(key(t)).toBeUndefined()
  })
})

const rows = newest([
  play(at(2018, 1, 5), 'Low', 'Lullaby'),
  play(at(2019, 7, 1), 'Low', 'Lullaby'),
  play(at(2019, 7, 2), 'Duster', 'Inside Out'),
  play(at(2019, 7, 3), 'Duster', 'Inside Out'),
  play(at(2019, 7, 4), 'Codeine', 'D'),
  play(at(2019, 7, 5), 'Codeine', 'D'),
  play(at(2019, 7, 6), 'Codeine', 'D (Remastered)'),
  play(at(2020, 2, 6), 'duster', 'Inside Out'),
  play(at(2020, 2, 7), 'Duster', 'Stars Will Fall'),
])

describe('a time in the history', () => {
  const july = whenOf('2019-07')!
  it('what was new then, and what was left there', () => {
    const t = lookBack(rows, july, now)
    expect(t.rows).toHaveLength(6)
    expect(t.rows[0]!.uts).toBeGreaterThan(t.rows[1]!.uts)
    expect(t.met.map((m) => [m.artist, m.since])).toEqual([['Duster', 4], ['Codeine', 3]])
    expect(t.left).toEqual([{ artist: 'Codeine', track: 'D', album: 'LP', plays: 3 }])
  })
  it('its first month knows nobody new; a late one leaves nothing behind yet', () => {
    expect(lookBack(rows, whenOf('2018-01')!, now).met).toEqual([])
    expect(lookBack(rows, july, july.to + 86400).left).toEqual([])
  })
  it('the next one with plays, either way', () => {
    expect(beside(july, -1, rows)!.key).toBe('2018-01')
    expect(beside(july, 1, rows)!.key).toBe('2020-02')
    expect(beside(whenOf('2020-02')!, 1, rows)).toBeUndefined()
    expect(beside(whenOf('2019-07-04')!, 1, rows)!.key).toBe('2019-07-05')
    expect(beside(whenOf('2019-summer')!, 1, rows)!.key).toBe('2019-winter')
    expect(beside(whenOf('2019')!, -1, rows)!.key).toBe('2018')
  })
  it('plays per month, the latest year first', () => {
    const y = yearRows(rows, NOW)
    expect(y.map((r) => r.year)).toEqual([2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018])
    expect(y[7]!.months[6]).toBe(6)
    expect(y[6]!.months[1]).toBe(2)
    expect(someMonth(rows, NOW, () => 0)!.key).toBe('2020-02')
    expect(someMonth([], NOW)).toBeUndefined()
  })
})

describe('playing it again', () => {
  const songs = [song('l', 'Low', 'Lullaby'), song('d-best', 'Duster', 'Inside Out', 'Best of'), song('d', 'Duster', 'Inside Out'), song('c', 'Codeine', 'D'), song('x', 'Else', 'X')]
  const { rows: july } = lookBack(rows, whenOf('2019-07')!, now)
  it('a day in its order, each once, from the album it was heard on', () => {
    expect(playAgain(july, songs, 10, true).map((x) => [x.song.id, x.plays])).toEqual([['l', 1], ['d', 2], ['c', 3]])
  })
  it('longer is mixed, artists apart', () => {
    const many = [1, 2, 3, 4].flatMap((i) => [song(`a${i}`, 'A', `a${i}`), song(`b${i}`, 'B', `b${i}`)])
    const heard = many.map((s, i) => play(1000 + i, s.artist, s.title))
    const out = playAgain(heard, many, 8, false).map((x) => x.song.artist)
    expect(out).toHaveLength(8)
    expect(out.slice(0, 4).every((a, i) => a !== out[i + 1])).toBe(true)
    expect(playAgain(heard, many, 3, false)).toHaveLength(3)
  })
})
