// One song or album credited in several ways ("A" on the phone, "A & B" on the computer) is one
// entry in the stats, wrapped and back then, with the plays of all of them. Song counts do the same (lib/playcounts.ts).
import { useMemo } from 'react'
import type { Album, Song } from '../api/subsonic'
import { useLibrary } from './library'
import { normalise, trackKeys } from './normalise'
import { albumKey, artistKeys, countsFor } from './playcounts'
import { useAllSongs } from './songs'
import type { As, Scrobble } from './stats'

interface Entry {
  row: Scrobble
  plays: number
  /** The entry it was joined to; itself when it leads. */
  up: Entry
}

function lead(e: Entry): Entry {
  while (e.up !== e) e = e.up = e.up.up
  return e
}

/** Joins entries that share a key. */
function joiner() {
  const seen = new Map<string, Entry>()
  return (key: string, e: Entry) => {
    const had = seen.get(key)
    if (had) lead(e).up = lead(had)
    else seen.set(key, e)
  }
}

/**
 * The row each group is shown as: the library's own name for it, so nobody credited goes missing,
 * else its most played one, of those with an album if any has one.
 */
function leaders(entries: Entry[], known: (row: Scrobble) => Partial<Scrobble> | undefined): Map<Entry, Scrobble> {
  const worth = (e: Entry) => (e.row.album ? 1e9 : 0) + e.plays
  const groups = new Map<Entry, Entry[]>()
  for (const e of entries) {
    const l = lead(e)
    const had = groups.get(l)
    if (had) had.push(e)
    else groups.set(l, [e])
  }
  const out = new Map<Entry, Scrobble>()
  for (const [l, group] of groups) {
    group.sort((a, b) => worth(b) - worth(a))
    let name: Partial<Scrobble> | undefined
    for (const e of group) if ((name = known(e.row))) break
    out.set(l, { ...group[0]!.row, ...name })
  }
  return out
}

/** What the library calls a play's album and its song, when it has them. */
function libraryNames(rows: Scrobble[], albums: Album[], songs: Song[]) {
  const { ids } = countsFor(rows, albums)
  const byId = new Map(albums.map((a) => [a.id, a]))
  const byAlbum = new Map<string, Song>()
  const byArtist = new Map<string, Song>()
  const add = (m: Map<string, Song>, k: string, x: Song) => void (m.has(k) || m.set(k, x))
  for (const x of songs) {
    add(byAlbum, `${x.albumId}\0${trackKeys('', x.title).exact}`, x)
    add(byArtist, trackKeys(x.artist, x.title).exact, x)
  }
  const idOf = (r: Scrobble) => ids.get(r.artist)?.get(r.album)
  return {
    album(r: Scrobble) {
      const a = byId.get(idOf(r) ?? '')
      return a && { artist: a.displayArtist || a.artist, album: a.name }
    },
    track(r: Scrobble) {
      const x = byAlbum.get(`${idOf(r)}\0${trackKeys('', r.track).exact}`) ?? byArtist.get(trackKeys(r.artist, r.track).exact)
      return x && { artist: x.artist, album: x.album, track: x.title }
    },
  }
}

/**
 * How each play is named in the stats, worked out over the whole history so a name is the same in
 * every period. Songs are joined by artist and title, and across credits when the title, the album
 * and one credited artist agree; albums when the title (any edition) and one credited artist do.
 * Artists are left as they are: "A & B" isn't "A".
 */
export function combineCredits(rows: Scrobble[], library: Album[] = [], songs: Song[] = []): As {
  // By artist, album, then track: no key string per play (tens of thousands of them).
  const by = new Map<string, Map<string, { album: Entry; tracks: Map<string, Entry> }>>()
  const albums: Entry[] = []
  const tracks: Entry[] = []
  const entry = (row: Scrobble) => {
    const e = { row, plays: 0 } as Entry
    return (e.up = e)
  }
  for (const r of rows) {
    let of = by.get(r.artist)
    if (!of) by.set(r.artist, (of = new Map()))
    let a = of.get(r.album)
    if (!a) {
      of.set(r.album, (a = { album: entry(r), tracks: new Map() }))
      albums.push(a.album)
    }
    a.album.plays++
    let t = a.tracks.get(r.track)
    if (!t) {
      a.tracks.set(r.track, (t = entry(r)))
      tracks.push(t)
    }
    t.plays++
  }

  const join = joiner()
  for (const e of albums) if (e.row.album) for (const a of artistKeys([e.row.artist])) join(`album\0${a}\0${normalise('', e.row.album)}`, e)
  for (const e of tracks) {
    join(`song\0${trackKeys(e.row.artist, e.row.track).exact}`, e)
    if (e.row.album) for (const a of artistKeys([e.row.artist])) join(`on\0${a}\0${trackKeys('', e.row.track).exact}\0${albumKey(e.row.album)}`, e)
  }
  const names = libraryNames(rows, library, songs)
  const albumAs = leaders(albums, names.album)
  const trackAs = leaders(tracks, names.track)
  return (s, dim) => {
    if (dim === 'artist') return s
    const a = by.get(s.artist)?.get(s.album)
    const e = dim === 'album' ? a?.album : a?.tracks.get(s.track)
    return (e && (dim === 'album' ? albumAs : trackAs).get(lead(e))) ?? s
  }
}

/** combineCredits for a history, named as the signed-in user's library has it. */
export function useCredits(rows: Scrobble[] | undefined): As {
  const { albums } = useLibrary()
  const { songs } = useAllSongs()
  return useMemo(() => combineCredits(rows ?? [], albums, songs), [rows, albums, songs])
}
