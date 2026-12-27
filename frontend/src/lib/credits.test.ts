import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { combineCredits } from './credits'
import { buildBuckets, periodStats, topItems, type Scrobble } from './stats'
import { wrapped } from './wrapped'

let uts = 1_700_000_000
const plays = (n: number, artist: string, album: string, track: string): Scrobble[] => Array.from({ length: n }, () => ({ uts: uts++, artist, album, track }))
const top = (rows: Scrobble[], dim: 'artist' | 'album' | 'track') => topItems(rows, dim, 10, combineCredits(rows)).map((x) => [x.artist, x.title, x.total])

describe('combineCredits', () => {
  const rows = [...plays(5, 'Ann', 'Heat', 'heat'), ...plays(3, 'ANN & BOB', 'HEAT', 'HEAT'), ...plays(1, 'Ann & Bob', '', 'Heat'), ...plays(2, 'Cat', 'Heat', 'Heat')]

  it('one song or album credited in several ways is one entry, named as it was played most', () => {
    expect(top(rows, 'track')).toEqual([['Ann', 'heat', 9], ['Cat', 'Heat', 2]])
    expect(top(rows, 'album')).toEqual([['Ann', 'Heat', 8], ['Cat', 'Heat', 2], ['Ann & Bob', '(no album)', 1]])
  })

  const albums: Album[] = [{ id: 'h', name: 'HEAT', artist: 'Ann & Bob', songCount: 1, duration: 1 }]
  const songs: Song[] = [{ id: 's', title: 'HEAT', album: 'HEAT', albumId: 'h', artist: 'Ann & Bob', duration: 1 }]

  it('is named as the library has it, so a guest most plays left out is there', () => {
    const as = combineCredits(rows, albums, songs)
    expect(topItems(rows, 'track', 1, as)[0]).toMatchObject({ artist: 'Ann & Bob', title: 'HEAT', total: 9 })
    expect(topItems(rows, 'album', 1, as)[0]).toMatchObject({ artist: 'Ann & Bob', title: 'HEAT', total: 8 })
    expect(topItems(rows, 'track', 2, as)[1]).toMatchObject({ artist: 'Cat', total: 2 })
  })

  it('wrapped counts every credit of a song, an album and the song of a day', () => {
    const w = wrapped(rows, new Date(rows[0]!.uts * 1000).getFullYear(), (r) => (r.album && r.artist !== 'Cat' ? 'h' : undefined), () => 1, undefined, combineCredits(rows, albums, songs))
    expect(w.topSongs[0]).toEqual({ artist: 'Ann & Bob', track: 'HEAT', plays: 9, albumId: 'h' })
    expect(w.topAlbums[0]).toEqual({ artist: 'Ann & Bob', album: 'HEAT', plays: 8, albumId: 'h' })
    expect(w.loopDay).toMatchObject({ song: { artist: 'Ann & Bob' }, count: 9 })
  })

  it('artists stay as they are credited', () => {
    expect(top(rows, 'artist')).toEqual([['Ann', 'Ann', 5], ['ANN & BOB', 'ANN & BOB', 3], ['Cat', 'Cat', 2], ['Ann & Bob', 'Ann & Bob', 1]])
  })

  it('versions, and one title on two albums by different credits, stay apart', () => {
    const x = [...plays(4, 'Ann', 'One', 'Intro'), ...plays(3, 'Ann & Bob', 'Two', 'Intro'), ...plays(2, 'Ann & Bob', 'One', 'Intro (Live)')]
    expect(top(x, 'track').map((t) => t[2])).toEqual([4, 3, 2])
    expect(top(x, 'album').map((t) => t[2])).toEqual([6, 3])
  })

  it('the totals and the chart count the same entries, and a period keeps the name of the whole history', () => {
    const as = combineCredits(rows)
    const p = periodStats([...rows].reverse(), 0, uts, as)
    expect(p.now).toMatchObject({ scrobbles: 11, artists: 4, albums: 2, tracks: 2 })
    const some = rows.slice(5, 8)
    expect(topItems(some, 'track', 1, as)[0]).toMatchObject({ name: 'Ann - heat', total: 3 })
    expect(buildBuckets(some, 'track', 'month', ['Ann - heat'], as).map((b) => b.count)).toEqual([3])
  })
})
