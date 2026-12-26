// A first listen for someone who has played nothing yet: a few artists to pick from, and a queue
// made of the ones picked. After that the plays speak for themselves (mixes.ts, radio.ts).
import type { Song } from '../api/subsonic'
import type { LibraryArtist } from './library'
import { seededRng } from './radio'

const POOL = 60
const NOBODY = /^(various( artists)?|va|unknown( artist)?|\[unknown\])$/i

/** The artists with the most albums here, `POOL` of them, in the day's order: a new one each day. */
export function starters(artists: Iterable<LibraryArtist>, day: number): LibraryArtist[] {
  const rng = seededRng(day)
  return [...artists]
    .filter((a) => !NOBODY.test(a.name))
    .sort((a, b) => b.albums.length - a.albums.length || a.name.localeCompare(b.name))
    .slice(0, POOL)
    .map((a) => ({ a, r: rng() }))
    .sort((x, y) => x.r - y.r)
    .map((x) => x.a)
}

/** Up to `n` songs, the artists taking turns, each from another album than their last while they have one. */
export function starterQueue(chosen: LibraryArtist[], songs: Song[], n: number, random: () => number = Math.random): Song[] {
  const mix = <T>(list: T[]) => list.map((x) => ({ x, r: random() })).sort((a, b) => a.r - b.r).map(({ x }) => x)
  const byAlbum = new Map<string, Song[]>()
  for (const s of songs) {
    const l = byAlbum.get(s.albumId)
    if (l) l.push(s)
    else byAlbum.set(s.albumId, [s])
  }
  // Each artist's own order: one song from each album, then the next from each.
  const piles = mix(chosen).map(({ albums }) => {
    const lists = mix(albums.map((al) => mix(byAlbum.get(al.id) ?? [])))
    const out: Song[] = []
    for (let i = 0; lists.some((l) => l[i]); i++) for (const l of lists) if (l[i]) out.push(l[i]!)
    return out
  })
  const out: Song[] = []
  const had = new Set<string>() // an album two of them share
  for (let i = 0; out.length < n && piles.some((p) => p[i]); i++)
    for (const p of piles) {
      const s = p[i]
      if (s && !had.has(s.id) && out.length < n) had.add(s.id), out.push(s)
    }
  return out
}
