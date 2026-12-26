import { expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { blocks, CLIP, dayOf, marksOf, points, rounds, standings } from './guess'

const albums = Array.from({ length: 30 }, (_, i) => ({ id: 'al' + i, genre: i % 2 ? 'Rock' : 'Jazz', year: 1980 + i }) as Album)
const songs = Array.from({ length: 300 }, (_, i) => ({ id: 's' + i, title: 't' + i, artist: 'artist ' + (i % 30), albumId: 'al' + (i % 30), year: 1980 + (i % 30), duration: i % 50 ? 200 : 20 }) as Song)

it('the same ten for everyone on a day, others the next', () => {
  const a = rounds(songs, albums, '2026-12-26')
  expect(a).toHaveLength(10)
  expect(rounds([...songs].reverse(), albums, '2026-12-26')).toEqual(a)
  expect(rounds(songs, albums, '2026-12-27').map((r) => r.song.id)).not.toEqual(a.map((r) => r.song.id))
  // One song more in the library changes one of them at most.
  const more = rounds([...songs, { ...songs[1]!, id: 'new', artist: 'someone' }], albums, '2026-12-26').map((r) => r.song.id)
  expect(a.filter((r) => !more.includes(r.song.id)).length).toBeLessThanOrEqual(1)
})

it('four names by four artists, the right one among them, of the same style', () => {
  const rs = rounds(songs, albums, 'x')
  expect(new Set(rs.map((r) => r.song.artist)).size).toBe(10)
  const style = (s: Song) => albums.find((a) => a.id === s.albumId)!.genre
  for (const r of rs) {
    expect(new Set(r.options.map((o) => o.artist)).size).toBe(4)
    expect(r.options).toContain(r.song)
    expect(new Set(r.options.map(style)).size).toBe(1)
    expect(r.at + CLIP).toBeLessThan(r.song.duration)
    expect(r.at).toBeGreaterThan(0)
  }
  // Not always in the same place.
  expect(new Set(rs.map((r) => r.options.indexOf(r.song))).size).toBeGreaterThan(1)
})

it('nothing to play with three artists', () => {
  expect(rounds(songs.filter((s) => ['artist 1', 'artist 2', 'artist 3'].includes(s.artist)), albums, 'x')).toEqual([])
})

it('quick is worth more', () => {
  expect([points(0), points(CLIP / 2), points(CLIP), points(99)]).toEqual([100, 55, 10, 10])
})

it('marks, the day, and the table', () => {
  const rs = rounds(songs, albums, 'x', 2)
  expect(blocks(marksOf(rs, [{ pick: rs[0]!.song.id, points: 90 }, { pick: 'no', points: 0 }]))).toBe('■□')
  expect(dayOf(new Date(2026, 0, 5))).toBe('2026-01-05')
  const days = { '2026-12-19': [{ who: 'ann', score: 5, marks: '1' }], '2026-12-25': [{ who: 'ann', score: 900, marks: '1' }], '2026-12-26': [{ who: 'bob', score: 300, marks: '1' }] }
  expect(standings({ days }, '2026-12-26').map((s) => [s.who, s.today?.score, s.week])).toEqual([['bob', 300, 300], ['ann', undefined, 900]])
})
