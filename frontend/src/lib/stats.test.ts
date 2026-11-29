import { describe, expect, it } from 'vitest'
import {
  buildBuckets,
  dayStart,
  formatChange,
  itemName,
  listeningClock,
  MAX_BUCKETS,
  monthStart,
  nextStart,
  periodStats,
  summarize,
  textBar,
  toSeries,
  topItems,
  weekStart,
  windowOf,
  yearBounds,
  between,
} from './stats'

// Local time is the point of these tests: run them in a zone with DST.
// Europe/Stockholm left summer time on 2026-10-25 at 03:00 (back to 02:00).
// Node re-reads TZ when it is assigned. (No @types/node here, hence the cast.)
;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ = 'Europe/Stockholm'

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime() / 1000
const row = (uts: number, artist: string, album = '', track = 'T') => ({ uts, artist, album, track })
const names = (r: ReturnType<typeof topItems>) => r.map((x) => x.name)

describe('local buckets', () => {
  it('days start at local midnight', () => {
    expect(dayStart(local(2026, 11, 3, 0, 0))).toBe(local(2026, 11, 3))
    expect(dayStart(local(2026, 11, 3, 23, 59))).toBe(local(2026, 11, 3))
    expect(dayStart(local(2026, 11, 3, 23, 59) + 60)).toBe(local(2026, 11, 4))
  })
  it('a DST change gives a 25-hour day, not a drifting edge', () => {
    const sun = local(2026, 10, 25)
    expect(nextStart(sun, 'day') - sun).toBe(25 * 3600)
    expect(nextStart(nextStart(sun, 'day'), 'day')).toBe(local(2026, 10, 27))
    expect(dayStart(local(2026, 10, 25, 23, 30))).toBe(sun)
  })
  it('weeks start on Monday local midnight; months on the 1st', () => {
    expect(weekStart(local(2026, 11, 29, 15))).toBe(local(2026, 11, 23)) // a Sunday
    expect(weekStart(local(2026, 11, 30))).toBe(local(2026, 11, 30))
    expect(monthStart(local(2026, 11, 1) - 1)).toBe(local(2026, 10, 1))
    expect(nextStart(local(2026, 10, 1), 'month')).toBe(local(2026, 11, 1))
  })
})

describe('windowOf', () => {
  it('7 days rolls back to the same local time 7 days ago', () => {
    const now = local(2026, 11, 29, 10, 30)
    const w = windowOf(7, now)
    expect(w.from).toBe(local(2026, 11, 22, 10, 30))
    expect(w.to).toBe(now)
    expect(w.prevFrom).toBe(local(2026, 11, 15, 10, 30))
  })
  it('a 7-day window across the DST change keeps the clock time (and is an hour longer)', () => {
    const now = local(2026, 10, 28, 12)
    const w = windowOf(7, now)
    expect(w.from).toBe(local(2026, 10, 21, 12))
    expect(now - w.from).toBe(7 * 86400 + 3600)
  })
  it('the window edge: a scrobble a minute before it is outside, one at it is inside', () => {
    const now = local(2026, 11, 29, 10)
    const rows = [row(local(2026, 11, 22, 9, 59), 'Before'), row(local(2026, 11, 22, 10, 0), 'First'), row(now, 'Now')]
    expect(periodStats(rows, 7, now).rows.map((r) => r.artist)).toEqual(['First', 'Now'])
  })
})

describe('periodStats', () => {
  const now = local(2026, 11, 29, 12)
  const rows = [
    ...Array.from({ length: 14 }, (_, i) => row(local(2026, 11, 23 + (i % 7), 9), i % 2 ? 'A' : 'B', 'X', `t${i % 3}`)),
    ...Array.from({ length: 7 }, (_, i) => row(local(2026, 11, 16 + i, 9), 'A', 'X', 't0')),
  ]
  it('totals, uniques and the average per day', () => {
    const p = periodStats(rows, 7, now)
    expect(p.now).toEqual({ scrobbles: 14, artists: 2, albums: 2, tracks: 6, perDay: 2 })
    expect(p.prev).toEqual({ scrobbles: 7, artists: 1, albums: 1, tracks: 1, perDay: 1 })
  })
  it('the change against the previous window', () => {
    const p = periodStats(rows, 7, now)
    expect(p.delta.scrobbles).toBe(1)
    expect(formatChange(p.delta.scrobbles)).toBe('+100 %')
    expect(formatChange(-0.034)).toBe('−3 %')
    expect(formatChange(0)).toBe('±0 %')
    expect(periodStats(rows.slice(0, 14), 7, now).delta.scrobbles).toBeNull()
    expect(formatChange(null)).toBe('')
  })
})

describe('itemName and topItems (ported)', () => {
  it('builds the key per dimension, and groups an empty album per artist', () => {
    const r = row(1, 'A', 'Alb', 'Trk')
    expect(itemName(r, 'artist')).toBe('A')
    expect(itemName(r, 'album')).toBe('A - Alb')
    expect(itemName(r, 'track')).toBe('A - Trk')
    expect(itemName(row(1, 'A'), 'album')).toBe('A - (no album)')
  })
  it('keeps the same album title by two artists apart', () => {
    expect(names(topItems([row(1, 'A', 'Greatest Hits'), row(2, 'B', 'Greatest Hits')], 'album', 10))).toEqual(['A - Greatest Hits', 'B - Greatest Hits'])
  })
  it('orders by plays, limits, breaks ties by name, and keeps the parts for matching', () => {
    const rows = [row(1, 'A'), row(2, 'B'), row(3, 'B'), row(4, 'C'), row(5, 'C'), row(6, 'C')]
    expect(topItems(rows, 'artist', 2).map((x) => [x.name, x.total])).toEqual([
      ['C', 3],
      ['B', 2],
    ])
    expect(names(topItems([row(1, 'B'), row(2, 'A')], 'artist', 1))).toEqual(['A'])
    expect(topItems([row(1, 'A', 'Alb', 'Trk')], 'track', 1)[0]).toMatchObject({ artist: 'A', title: 'Trk', album: 'Alb' })
  })
})

describe('buildBuckets and toSeries (ported, local days)', () => {
  const mon = () => local(2026, 11, 2)
  it('counts per day and item, sorted by time, dropping items outside keep', () => {
    const out = buildBuckets([row(mon() + 86400 + 5, 'A'), row(mon(), 'A'), row(mon() + 5, 'A'), row(mon(), 'B')], 'artist', 'day', ['A'])
    expect(out).toEqual([
      { bucketStart: mon(), key: 'A', count: 2 },
      { bucketStart: local(2026, 11, 3), key: 'A', count: 1 },
    ])
  })
  it('fills empty periods with 0 over the requested range, in keep order', () => {
    const b = buildBuckets([row(mon(), 'A'), row(local(2026, 11, 4, 12), 'B')], 'artist', 'day', ['B', 'A'])
    expect(toSeries(b, 'day', ['B', 'A'], { from: local(2026, 11, 1, 8), to: local(2026, 11, 4, 20) })).toEqual({
      starts: [local(2026, 11, 1), local(2026, 11, 2), local(2026, 11, 3), local(2026, 11, 4)],
      series: [
        { name: 'B', data: [0, 0, 0, 1] },
        { name: 'A', data: [0, 1, 0, 0] },
      ],
    })
  })
  it('fills empty weeks without a range, and returns empty past the cap or with nothing', () => {
    const b = buildBuckets([row(mon(), 'A'), row(mon() + 15 * 86400, 'A')], 'artist', 'week', ['A'])
    expect(toSeries(b, 'week', ['A']).series[0]!.data).toEqual([1, 0, 1])
    const far = [
      { bucketStart: mon(), key: 'A', count: 1 },
      { bucketStart: weekStart(mon() + (MAX_BUCKETS.week + 2) * 7 * 86400), key: 'A', count: 1 },
    ]
    expect(toSeries(far, 'week', ['A'])).toEqual({ starts: [], series: [] })
    expect(toSeries([], 'week', [])).toEqual({ starts: [], series: [] })
  })
})

describe('small helpers', () => {
  it('summarize', () => {
    expect(summarize([])).toBeNull()
    expect(summarize([{ uts: 100 }, { uts: 300 }, { uts: 200 }])).toEqual({ total: 3, firstUts: 100, lastUts: 300 })
  })
  it('textBar scales to the max with eighth cells', () => {
    expect(textBar(10, 10, 4)).toBe('████')
    expect(textBar(5, 10, 4)).toBe('██')
    expect(textBar(3, 10, 4)).toBe('█▎')
    expect(textBar(0, 10, 4)).toBe('')
    expect(textBar(1, 1000, 4)).toBe('▏')
  })
  it('listeningClock counts by local weekday (Monday first) and hour', () => {
    const g = listeningClock([{ uts: local(2026, 11, 30, 23, 30) }, { uts: local(2026, 11, 29, 0, 10) }]).week
    expect(g[0]![23]).toBe(1) // Monday
    expect(g[6]![0]).toBe(1) // Sunday
  })
  it('listeningClock counts by local month and hour', () => {
    const g = listeningClock([{ uts: local(2026, 1, 31, 23, 30) }, { uts: local(2026, 2, 1, 0, 10) }]).year
    expect(g[0]![23]).toBe(1) // January
    expect(g[1]![0]).toBe(1) // February
  })
  it('yearBounds splits at local New Year', () => {
    const rows = [row(local(2026, 1, 1, 0, 10), 'A'), row(local(2025, 12, 31, 23, 30), 'B')]
    expect(between(rows, ...yearBounds(2026)).map((r) => r.artist)).toEqual(['A'])
    expect(between(rows, ...yearBounds(2025)).map((r) => r.artist)).toEqual(['B'])
  })
})
