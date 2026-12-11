import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import type { Wish } from '../api/niche'
import { ago, firstUnplayed, freshInLibrary, homeRows, jumpBackIn, onThisDay, rediscover, resolvePlays, unfinished, unheard, wishNews, type AlbumPlay } from './home'

// Local noon, so the tests pass in any time zone.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime() / 1000
const NOW = at(2026, 12, 10, 20)
const album = (id: string, extra: Partial<Album> = {}): Album => ({ id, name: id, artist: 'A', songCount: 10, duration: 2400, ...extra })
const albums = ['a', 'b', 'c', 'd'].map((id) => album(id))
const byId = new Map(albums.map((a) => [a.id, a]))
const play = (albumId: string, uts: number, track = 't'): AlbumPlay => ({ uts, albumId, track })
const ids = (items: { album: Album }[]) => items.map((i) => i.album.id)

describe('home rows', () => {
  it('resolves rows through the matched ids, dropping the rest', () => {
    const ids = new Map([['A', new Map([['x', 'a']])]])
    const rows = [{ uts: 2, artist: 'A', album: 'x', track: 't' }, { uts: 1, artist: 'B', album: 'x', track: 't' }]
    expect(resolvePlays(rows, ids)).toEqual([{ uts: 2, albumId: 'a', track: 't' }])
  })

  it('jump back in: distinct albums, newest first', () => {
    const plays = [play('b', NOW - 60), play('a', NOW - 3600), play('b', NOW - 7200), play('c', at(2026, 12, 9))]
    expect(jumpBackIn(plays, byId, NOW)).toEqual([
      { album: byId.get('b'), note: 'today' },
      { album: byId.get('a'), note: 'today' },
      { album: byId.get('c'), note: 'yesterday' },
    ])
  })

  it('unfinished: 2+ but under 60 % of the tracks in the last 14 days', () => {
    const tracks = (id: string, n: number, uts: number) => Array.from({ length: n }, (_, i) => play(id, uts - i, 'song ' + i))
    const plays = [...tracks('a', 3, NOW - 100), ...tracks('b', 6, NOW - 200), ...tracks('c', 1, NOW - 300), ...tracks('d', 3, NOW - 15 * 86400)]
    expect(unfinished(plays, byId, NOW)).toEqual([{ album: byId.get('a'), note: '3/10 tracks', played: new Set(['song 0', 'song 1', 'song 2']) }])
  })

  it('unfinished picks up at the first song not played, by title', () => {
    const songs = ['Intro', 'Two', 'Three'].map((title) => ({ title }))
    expect(firstUnplayed(songs, new Set(['intro', 'three']))).toBe(1)
    expect(firstUnplayed(songs, new Set(['intro', 'two', 'three']))).toBe(0)
  })

  it('rediscover: played a lot or rated 4+, not in the last 90 days', () => {
    const old = at(2026, 6, 1)
    const plays = [play('d', NOW - 100), ...Array.from({ length: 25 }, () => play('d', old)), ...Array.from({ length: 30 }, () => play('a', old)), play('b', old)]
    const r = rediscover(plays, albums, { b: { rating: 4.5 }, c: { rating: 3 } }, NOW)
    expect(ids(r)).toEqual(['a', 'b'])
    expect(r[0]!.note).toBe('6 months ago')
  })

  it('on this day: earlier years first, then earlier months; never today', () => {
    const plays = [play('a', NOW - 60), play('b', at(2026, 9, 10)), play('c', at(2024, 12, 10)), play('d', at(2025, 12, 10)), play('b', at(2026, 12, 9))]
    expect(onThisDay(plays, byId, NOW).map((i) => [i.album.id, i.note])).toEqual([
      ['d', '1 year ago'],
      ['c', '2 years ago'],
      ['b', '3 months ago'],
    ])
  })

  it('new in the library: added in the last 90 days and never played', () => {
    const lib = [album('a', { created: '2026-12-01T00:00:00Z' }), album('b', { created: '2026-12-08T00:00:00Z' }), album('c', { created: '2026-01-01T00:00:00Z' }), album('d', { created: '2026-12-09T00:00:00Z', playCount: 2 })]
    expect(ids(freshInLibrary([play('a', NOW - 9)], lib, NOW))).toEqual(['b'])
  })

  it('an empty play log leaves only the rows that need none', () => {
    const rows = homeRows([], [album('a', { created: '2026-12-08T00:00:00Z' })], {}, { a: { at: '2026-12-01' } }, NOW)
    expect(rows.map((r) => r.key)).toEqual(['fresh', 'picks'])
    expect(homeRows([], [album('a', { created: '2026-12-08T00:00:00Z' })], {}, { a: { at: '2026-12-01' } }, NOW, 1).map((r) => r.key)).toEqual(['fresh'])
  })

  it('ago', () => {
    expect([at(2026, 12, 5), at(2026, 11, 20), at(2026, 8, 10), at(2024, 11, 1)].map((u) => ago(u, NOW))).toEqual(['5 days ago', '3 weeks ago', '4 months ago', '2 years ago'])
  })

  it("you haven't heard: unplayed albums only, closest to what you play, the same through a day", () => {
    const lib = [
      album('p1', { artist: 'Seed', genre: 'Jazz' }),
      album('p2', { artist: 'Old', genre: 'Rock' }),
      album('same', { artist: 'Seed' }), // the seed's artist: full affinity
      album('friend', { artist: 'Friend' }), // shares sessions with the seed's artist
      album('jazz', { artist: 'Other', genre: 'Jazz' }),
      album('counted', { artist: 'Seed', playCount: 3 }), // Navidrome has plays of it
      album('far', { artist: 'Nobody', genre: 'Noise' }), // unrelated
    ]
    const affinity = (a: string, b: string) => ([a, b].sort().join() === 'friend,seed' ? 0.5 : 0)
    // p1 played this month, p2 a year ago: only p1 seeds.
    const plays = [play('p1', NOW - 100), play('p1', NOW - 200), play('p2', at(2025, 12, 1))]
    const r = unheard(plays, lib, affinity, NOW, 20261210)
    expect(ids(r)).toEqual(['same', 'friend', 'jazz'])
    expect(r[0]!.note).toBe('like p1')
    expect(unheard(plays, lib, affinity, NOW, 20261210)).toEqual(r)
    // Nothing in 90 days: the all-time top seeds, p2 among them, so a rock album counts.
    const lib2 = [...lib, album('rock', { artist: 'R', genre: 'Rock' })]
    expect(ids(unheard([play('p1', at(2025, 1, 1)), play('p2', at(2025, 1, 3))], lib2, affinity, NOW, 1))).toContain('rock')
    expect(unheard([], lib, affinity, NOW, 1)).toEqual([])
  })

  it('your request is in: yours, added, since the last ×; the last 14 days before any', () => {
    const wish = (id: string, by: string, outcome: 'added' | 'declined' | null, at: string): Wish => ({ id, artist: 'A', name: id, by, at, up: 0, down: 0, mine: 0, ...(outcome && { resolved: { outcome, by: 'owner', at } }) })
    const wishes = [
      wish('old', 'owner', 'added', '2026-11-03T10:00:00Z'),
      wish('new', 'Owner', 'added', '2026-12-08T10:00:00Z'),
      wish('newer', 'owner', 'added', '2026-12-09T10:00:00Z'),
      wish('theirs', 'alice', 'added', '2026-12-09T10:00:00Z'),
      wish('no', 'owner', 'declined', '2026-12-09T10:00:00Z'),
      wish('open', 'owner', null, '2026-12-09T10:00:00Z'),
    ]
    expect(wishNews(wishes, 'owner', null, NOW).map((w) => w.id)).toEqual(['newer', 'new'])
    expect(wishNews(wishes, 'owner', Date.parse('2026-12-08T10:00:00Z'), NOW).map((w) => w.id)).toEqual(['newer'])
    expect(wishNews(wishes, 'owner', Date.parse('2026-01-01T00:00:00Z'), NOW).map((w) => w.id)).toEqual(['newer', 'new', 'old'])
  })
})
