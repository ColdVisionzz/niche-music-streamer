import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import type { Wish } from '../api/niche'
import { ago, freshInLibrary, homeRows, jumpBackIn, onThisDay, rediscover, resolvePlays, staffPicks, started, unfinished, unheard, wishNews, type AlbumPlay } from './home'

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

  const heard = (id: string, titles: string[], uts: number) => titles.map((t, i) => play(id, uts - i, t))
  const song = (title: string, extra: Partial<Song> = {}) => ({ id: title, title, duration: 200, ...extra }) as Song

  it('started: two or more titles heard but not as many as the album has, ever, closest to done first', () => {
    const n = (k: number) => Array.from({ length: k }, (_, i) => 'song ' + i)
    const plays = [...heard('a', n(3), NOW - 100), ...heard('b', n(10), NOW - 200), ...heard('c', n(1), NOW - 300), ...heard('d', n(9), NOW - 400 * 86400)]
    expect(ids(started(plays, byId, NOW).map(({ album }) => ({ album })))).toEqual(['d', 'a'])
    expect(started(plays, byId, NOW, 1)).toHaveLength(1)
  })

  it('unfinished: only songs of 30 s or more are left to hear, whatever edition the scrobble named', () => {
    const from = started(heard('a', ['One', 'Two (2011 Remaster)'], NOW), byId, NOW)
    const of = (songs?: Song[]) => unfinished(from, () => songs)
    expect(of([song('Intro', { duration: 12 }), song('One'), song('Two'), song('Three')])).toEqual([{ album: byId.get('a'), note: '1 left of 3', start: 3 }])
    expect(of([song('One'), song('Two'), song('Skit', { duration: 29 })])).toEqual([])
    // Played in another app: Navidrome counted it.
    expect(of([song('One'), song('Two'), song('Three', { playCount: 1 })])).toEqual([])
    // Its tracks not known yet: by the count.
    expect(of()).toEqual([{ album: byId.get('a'), note: '2 of 10 heard' }])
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
    const rows = homeRows([], [album('a', { created: '2026-12-08T00:00:00Z' })], {}, NOW, [])
    expect(rows.map((r) => r.key)).toEqual(['fresh'])
    expect(homeRows([], [album('a', { created: '2026-12-08T00:00:00Z' })], {}, NOW, [], 0)).toEqual([])
  })

  it('staff picks: latest first, played since they were picked last, gone from the library not at all', () => {
    const day = (n: number) => ({ at: new Date((NOW - n * 86400) * 1000).toISOString() })
    const plays = [play('a', NOW - 60), play('b', NOW - 9 * 86400)]
    expect(staffPicks({ a: day(1), b: day(5), c: day(3), gone: day(2) }, plays, byId, NOW).map((i) => [i.album.id, i.note])).toEqual([
      ['c', 'new to you'],
      ['b', 'picked 5 days ago'],
      ['a', 'picked yesterday'],
    ])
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
    // Singles and EPs stay out, tagged or not.
    const small = [album('single', { artist: 'Seed', songCount: 2, duration: 420 }), album('tagged', { artist: 'Seed', releaseTypes: ['Single'] }), album('ep', { artist: 'Friend', songCount: 5, duration: 1300 })]
    expect(unheard(plays, [...lib, ...small], affinity, NOW, 20261210).map((x) => x.album.id).sort()).toEqual(['friend', 'jazz', 'same'])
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
