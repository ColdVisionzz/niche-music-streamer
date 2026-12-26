import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { gaps, listOf, ranges, tidy } from './tidy'

const song = (track: number | undefined, more: Partial<Song> = {}) => ({ id: `${more.albumId}-${more.discNumber}-${track}-${Math.random()}`, title: 't', artist: 'Low', albumId: 'a', track, ...more }) as Song
const album = (id: string, more: Partial<Album> = {}) => ({ id, name: id, artist: 'Low', songCount: 2, year: 1999, genre: 'Slowcore', ...more }) as Album

describe('gaps', () => {
  it('holes and doubles, by disc', () => {
    expect(gaps([1, 2, 4, 5, 9].map((n) => song(n)))).toEqual({ missing: '3, 6–8', twice: undefined })
    expect(gaps([1, 2, 2].map((n) => song(n)))).toEqual({ missing: undefined, twice: '2' })
    expect(gaps([song(1), song(2), song(1, { discNumber: 3 }), song(3, { discNumber: 3 })])).toEqual({ missing: 'disc 2; disc 3: 2', twice: undefined })
  })
  it('nothing about a lone song, songs without numbers, or discs that count on', () => {
    expect(gaps([song(7)])).toEqual({})
    expect(gaps([song(undefined), song(4)])).toEqual({})
    expect(gaps([song(1), song(2), song(3, { discNumber: 2 }), song(4, { discNumber: 2 })])).toEqual({})
  })
  it('ranges', () => expect(ranges([1, 2, 3, 5, 6, 9])).toBe('1–3, 5, 6, 9'))
})

it('the whole check', () => {
  const albums = [
    album('one'),
    album('half', { name: 'Secret Name', songCount: 5 }),
    album('other', { name: 'Secret name', songCount: 4 }),
    album('bare', { year: undefined, genre: undefined }),
    album('hip', { genre: 'Hip-Hop' }),
    album('hop', { genre: 'hip hop' }),
    album('hop2', { genre: 'hip hop' }),
  ]
  const songs = [
    ...[1, 3].map((n) => song(n, { albumId: 'one', suffix: 'mp3', bitRate: 128 })),
    ...[6, 7, 8].map((n) => song(n, { albumId: 'other', suffix: 'flac', bitRate: 90 })),
    song(1, { albumId: 'bare', artist: 'Sigur Rós' }),
    song(2, { albumId: 'bare', artist: 'Sigur Rós' }),
    song(3, { albumId: 'bare', artist: 'Sigur Ros' }),
  ]
  const found = Object.fromEntries(tidy(albums, songs).map((c) => [c.id, c.found.map((f) => [f.of.map((x) => x.name).join('|'), f.what])]))
  expect(found).toEqual({
    missing: [['one', 'missing 2']],
    split: [['Secret name|Secret Name', '4 and 5 tracks']],
    twice: [],
    artists: [['Sigur Rós|Sigur Ros', '2 and 1 songs']],
    genres: [['hip hop|hip-hop', '2 and 1 albums']],
    genre: [['bare', '2 tracks']],
    year: [['bare', '2 tracks']],
    poor: [['one', 'mp3 · 128 kbps']],
  })
  expect(listOf(tidy(albums, songs)[0]!)).toBe('Low - one: missing 2')
})
