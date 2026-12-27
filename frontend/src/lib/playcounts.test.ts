import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { aggregate, countsFromRows, listenedSeconds, trackCounter, trackStats } from './playcounts'

const al = (id: string, artist: string, name: string, extra: Partial<Album> = {}): Album => ({ id, artist, name, songCount: 1, duration: 1, ...extra })

describe('countsFromRows', () => {
  it('adds up editions, uses MusicBrainz ids, and lists what is not in the library', () => {
    const lib = [al('crest', 'Bladee & Ecco2k', 'Crest', { artists: [{ id: '1', name: 'Bladee' }, { id: '2', name: 'Ecco2k' }] }), al('fool', 'Bladee', 'The Fool', { musicBrainzId: 'mb-fool' })]
    const { counts, unmatched } = countsFromRows(
      [
        { artist: 'Bladee & Ecco2k', name: 'Crest', playcount: 400 },
        { artist: 'Bladee', name: 'Crest', playcount: 386 },
        { artist: 'bladee', name: 'Fool (2021)', mbid: 'mb-fool', playcount: 729 },
        { artist: 'Buckshot', name: 'Fever', playcount: 452 },
      ],
      lib,
    )
    expect(Object.fromEntries(counts)).toEqual({ crest: 786, fool: 729 })
    expect(unmatched.map((u) => u.name)).toEqual(['Fever'])
  })
})

describe('listenedSeconds', () => {
  it('adds up plays times duration over an album', () => {
    const songs = [
      { id: 'a', duration: 200 },
      { id: 'b', duration: 100 },
      { id: 'c', duration: 300 },
    ]
    const plays: Record<string, number> = { a: 3, b: 10 }
    expect(listenedSeconds(songs, (s) => plays[s.id] ?? 0)).toBe(1600)
    expect(listenedSeconds([], () => 5)).toBe(0)
  })
})

describe('trackStats', () => {
  const rows = [
    { artist: 'Bladee', name: 'FUN FACT (feat. Yung Lean)', playcount: 54 },
    { artist: 'Yung Lean & Bladee', name: 'FUN FACT (feat. Yung Lean)', playcount: 9 },
    { artist: 'Bladee', name: 'Desire is a Trap', playcount: 87 },
    { artist: 'Jamiroquai', name: 'Scam (Live)', playcount: 5 },
    { artist: 'Jamiroquai', name: 'Scam', playcount: 30 },
    { artist: 'Jamiroquai', name: 'Runaway (Remastered 2006)', playcount: 1 },
    { artist: 'Kero One', name: 'Give Thanks (feat. Niamaj)', playcount: 80 },
    { artist: 'Kero One', name: 'give thanks', playcount: 3 },
  ]
  const stat = trackStats(rows)
  const song = (artist: string, title: string, displayAlbumArtist?: string) => stat({ artist, title, displayAlbumArtist })?.plays ?? 0

  it('matches on artist and title, ignoring guest credits; one key adds up', () => {
    expect(song('Bladee', 'FUN FACT')).toBe(54)
    expect(song('Kero One', 'Give Thanks')).toBe(83)
  })

  it('a live take keeps its own count; the version is dropped only when the other side lacks it', () => {
    expect(song('Jamiroquai', 'Scam (Live)')).toBe(5)
    expect(song('Jamiroquai', 'Scam')).toBe(30)
    expect(song('Jamiroquai', 'Runaway')).toBe(1)
    expect(song('Jamiroquai', 'Runaway - 2006 Remaster')).toBe(1)
  })

  it('falls back to the album artist, then to each credited artist', () => {
    expect(song('Various', 'Desire is a Trap', 'Bladee')).toBe(87)
    expect(song('Bladee & Ecco2k', 'Desire is a Trap')).toBe(87)
  })

  it('nothing when nothing matches', () => {
    expect(stat({ artist: 'Bladee', title: 'Not a song' })).toBeUndefined()
  })

  it('one song credited in several ways counts every play, as its album does', () => {
    let uts = 0
    const plays = (n: number, artist: string, album: string, track: string) => Array.from({ length: n }, () => ({ uts: ++uts, artist, album, track }))
    const history = [
      ...plays(8, 'Ann', 'Heat', 'heat'),
      ...plays(5, 'ANN & BOB', 'HEAT', 'HEAT'),
      ...plays(2, 'Ann & Bob', 'HEAT', 'Heat'),
      ...plays(7, 'Cat', 'Heat', 'Heat'),
    ]
    const album = countsFromRows(aggregate(history, 'album'), [al('heat', 'Ann & Bob', 'HEAT')])
    const songs = trackStats(aggregate(history, 'track', true))
    for (const artist of ['Ann & Bob', 'Ann', 'Bob']) expect(songs({ artist, title: 'HEAT', album: 'HEAT', displayAlbumArtist: 'Ann & Bob' })).toEqual({ plays: 15, first: 1, last: 15 })
    expect(album.counts.get('heat')).toBe(15)
  })

  it('adds other credits only for the same album and version', () => {
    const count = trackCounter([
      { artist: 'A', album: 'One', name: 'Intro', playcount: 10 },
      { artist: 'A & B', album: 'Two', name: 'Intro', playcount: 4 },
      { artist: 'A & B', album: 'One (Deluxe)', name: 'Intro', playcount: 2 },
      { artist: 'A & B', album: 'One', name: 'Intro (Live)', playcount: 1 },
      { artist: 'A & B', album: '', name: 'Intro', playcount: 3 },
      { artist: 'A & D', album: '', name: 'Intro', playcount: 20 },
      { artist: 'C', album: 'One', name: 'Intro', playcount: 50 },
    ])
    expect(count({ artist: 'A', title: 'Intro', album: 'One' })).toBe(15)
    expect(count({ artist: 'A & B', title: 'Intro (Live)', album: 'One' })).toBe(1)
  })

  it('keeps the earliest first play of the rows it adds up', () => {
    const first = trackStats([
      { artist: 'A', name: 'Song', playcount: 2, first: 500, last: 900 },
      { artist: 'A', name: 'song', playcount: 1, first: 200, last: 300 },
      { artist: 'A', name: 'Other', playcount: 1 },
    ])
    expect(first({ artist: 'A', title: 'Song' })).toEqual({ plays: 3, first: 200, last: 900 })
    expect(first({ artist: 'A', title: 'Other' })).toEqual({ plays: 1, first: undefined })
  })
})

describe('aggregate', () => {
  it('counts plays, the first and the latest per artist and album or track, and skips rows without one', () => {
    const rows = [
      { uts: 3, artist: 'Bladee', album: 'Gluee', track: 'Gluee' },
      { uts: 2, artist: 'Bladee', album: 'Gluee', track: 'Gluee' },
      { uts: 1, artist: 'Ecco2k', album: '', track: 'Gluee' },
    ]
    expect(aggregate(rows, 'album')).toEqual([{ artist: 'Bladee', name: 'Gluee', playcount: 2, first: 2, last: 3 }])
    expect(aggregate(rows, 'track')).toEqual([
      { artist: 'Bladee', name: 'Gluee', playcount: 2, first: 2, last: 3 },
      { artist: 'Ecco2k', name: 'Gluee', playcount: 1, first: 1, last: 1 },
    ])
  })
})
