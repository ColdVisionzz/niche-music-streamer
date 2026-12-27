// One song or album credited in several ways ("A" on the phone, "A & B" on the computer) is one
// entry in the stats, with the plays of all of them. Song counts do the same (lib/playcounts.ts).
import { normalise, trackKeys } from './normalise'
import { albumKey, artistKeys } from './playcounts'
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

/** The entry each group is shown as: its most played one, of those with an album if any has one. */
function leaders(entries: Entry[]): Map<Entry, Scrobble> {
  const best = new Map<Entry, Entry>()
  const worth = (e: Entry) => (e.row.album ? 1e9 : 0) + e.plays
  for (const e of entries) {
    const b = best.get(lead(e))
    if (!b || worth(e) > worth(b)) best.set(lead(e), e)
  }
  return new Map([...best].map(([l, e]) => [l, e.row]))
}

/**
 * How each play is named in the stats, worked out over the whole history so a name is the same in
 * every period. Songs are joined by artist and title, and across credits when the title, the album
 * and one credited artist agree; albums when the title (any edition) and one credited artist do.
 * Artists are left as they are: "A & B" isn't "A".
 */
export function combineCredits(rows: Scrobble[]): As {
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
  const albumAs = leaders(albums)
  const trackAs = leaders(tracks)
  return (s, dim) => {
    if (dim === 'artist') return s
    const a = by.get(s.artist)?.get(s.album)
    const e = dim === 'album' ? a?.album : a?.tracks.get(s.track)
    return (e && (dim === 'album' ? albumAs : trackAs).get(lead(e))) ?? s
  }
}
