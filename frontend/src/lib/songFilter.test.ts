import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { facetSongs, parseSongFilter } from './songFilter'

const NOW = 1_700_000_000
const DAY = 86_400
const albums = new Map<string, Album>([
  ['a', { id: 'a', name: 'A', artist: 'x', songCount: 1, duration: 1, year: 1994, genre: 'Dub; Ambient' }],
  ['b', { id: 'b', name: 'B', artist: 'x', songCount: 1, duration: 1, genre: 'dub' }],
])
const song = (id: string, albumId: string, year?: number): Song => ({ id, albumId, title: id, album: albumId, artist: 'x', duration: 1, year })
const songs = [song('1', 'a'), song('2', 'a'), song('3', 'b', 2003), song('4', 'gone')]
const stats: Record<string, { plays: number; last?: number }> = { 1: { plays: 2, last: NOW - DAY }, 2: { plays: 1, last: NOW - 400 * DAY }, 3: { plays: 0 }, 4: { plays: 3, last: NOW - 90 * DAY } }
const run = (q: string) => facetSongs(songs, parseSongFilter(new URLSearchParams(q)), albums, (s) => stats[s.id]!, NOW, (id) => ({ a: ['idm', 'jazz'], b: ['jazz'] })[id] ?? [])
const ids = (q: string) => run(q).songs.map((s) => s.id)

describe('facetSongs', () => {
  it('takes genre and decade from the album, and the year of the song when the album has none', () => {
    expect(ids('')).toEqual(['1', '2', '3', '4'])
    expect(ids('genre=Dub')).toEqual(['1', '2', '3'])
    expect(ids('scene=idm')).toEqual(['1', '2'])
    expect(ids('decade=2000')).toEqual(['3'])
  })
  it('knows never, not for a year and in the last month', () => {
    expect(ids('heard=never')).toEqual(['3'])
    expect(ids('heard=year')).toEqual(['2'])
    expect(ids('heard=month')).toEqual(['1'])
    expect(ids('heard=toString')).toHaveLength(4)
  })
  it('counts each chip over what the others leave', () => {
    const r = run('decade=1990')
    expect(r.scenes.map((g) => [g.key, g.count])).toEqual([['idm', 2], ['jazz', 2]])
    expect(r.decades.map((d) => [d.key, d.count])).toEqual([[1990, 2], [2000, 1]])
    expect(r.heard.map((h) => [h.key, h.count])).toEqual([['year', 1], ['month', 1]])
  })
  it('offers no heard chip while the plays load', () => {
    expect(facetSongs(songs, { genre: '' }, albums, undefined, NOW).heard).toEqual([])
  })
})
