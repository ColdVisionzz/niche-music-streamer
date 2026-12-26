// The library check: what looks wrong with the files' tags, worked out from the lists the app has
// anyway. It only looks; putting it right is for a tag editor, and a rescan.
import type { Album, Song } from '../api/subsonic'
import { albumGenres } from './facets'
import { plural } from './format'
import { clean } from './normalise'

export interface Found {
  /** One or more things to open: an album, an artist, a genre. */
  of: Array<{ kind: 'album' | 'artist' | 'genre'; id?: string; name: string }>
  by?: string
  what: string
}
export interface Check {
  id: string
  title: string
  /** Why it matters, in the app's terms. */
  why: string
  found: Found[]
}

const keyOf = (s: string) => clean(s).replace(/ /g, '') || s.trim().toLowerCase()
function groups<T>(xs: Iterable<T>, key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const x of xs) {
    const k = key(x)
    const had = out.get(k)
    if (had) had.push(x)
    else out.set(k, [x])
  }
  return out
}

/** "3", "3, 7", "1–8, 12". */
export function ranges(ns: number[]): string {
  const out: string[] = []
  for (let i = 0; i < ns.length; ) {
    let j = i
    while (ns[j + 1] === ns[j]! + 1) j++
    out.push(j - i > 1 ? `${ns[i]}–${ns[j]}` : ns.slice(i, j + 1).join(', '))
    i = j + 1
  }
  return out.join(', ')
}

/** Track numbers an album lacks, and those it has twice; by disc where there are several. */
export function gaps(songs: Song[]): { missing?: string; twice?: string } {
  const discs = groups(songs, (s) => String(s.discNumber || 1))
  const order = [...discs.keys()].map(Number).sort((a, b) => a - b)
  const missing: string[] = []
  const twice: string[] = []
  let last = 0
  for (let d = 1; d < order.at(-1)!; d++) if (!discs.has(String(d))) missing.push(`disc ${d}`)
  for (const d of order) {
    const tracks = discs.get(String(d))!.map((s) => s.track ?? 0)
    const has = new Set(tracks)
    const max = Math.max(...tracks)
    // Without numbers there is nothing to miss, and a lone song is a song, not an album with holes.
    if (!has.has(0) && has.size > 1 && max < 100) {
      const at = order.length > 1 ? `disc ${d}: ` : ''
      // Some sets count on from the disc before.
      const from = last && Math.min(...tracks) === last + 1 ? last + 1 : 1
      const lack = Array.from({ length: max - from + 1 }, (_, i) => from + i).filter((n) => !has.has(n))
      if (lack.length) missing.push(at + ranges(lack))
      const more = [...has].filter((n) => tracks.filter((t) => t === n).length > 1).sort((a, b) => a - b)
      if (more.length) twice.push(at + ranges(more))
    }
    last = max
  }
  return { missing: missing.join('; ') || undefined, twice: twice.join('; ') || undefined }
}

/** Kilobits a second, by format. Lossless files have no floor. */
const FLOOR: Record<string, number> = { mp3: 160, aac: 112, m4a: 112, ogg: 112, opus: 80, wma: 160 }

/** Spelled more than one way, the most used first. */
const spellings = (names: Map<string, { id?: string; n: number }>, kind: 'artist' | 'genre', unit: string): Found[] =>
  [...groups(names, ([name]) => keyOf(name)).values()]
    .filter((g) => g.length > 1)
    .map((g) => {
      const by = g.sort(([, a], [, b]) => b.n - a.n)
      return { of: by.map(([name, { id }]) => ({ kind, id, name })), what: by.map(([, { n }]) => n.toLocaleString()).join(' and ') + ` ${unit}` }
    })
    .sort((a, b) => a.of[0]!.name.localeCompare(b.of[0]!.name))

export function tidy(albums: Album[], songs: Song[]): Check[] {
  const tracks = groups(songs, (s) => s.albumId)
  const row = (a: Album, what: string): Found => ({ of: [{ kind: 'album', id: a.id, name: a.name }], by: a.artist, what })
  const sorted = [...albums].sort((a, b) => a.artist.localeCompare(b.artist) || a.name.localeCompare(b.name))

  const same = [...groups(sorted, (a) => `${keyOf(a.artist)}\0${keyOf(a.name)}`).values()].filter((g) => g.length > 1)
  // Half an album lacks the other half: said once.
  const split = new Set(same.flat().map((a) => a.id))
  const missing: Found[] = []
  const twice: Found[] = []
  const poor: Found[] = []
  for (const a of sorted) {
    const list = tracks.get(a.id)
    if (!list) continue
    const g = split.has(a.id) ? {} : gaps(list)
    if (g.missing) missing.push(row(a, `missing ${g.missing}`))
    if (g.twice) twice.push(row(a, `${g.twice} twice`))
    const low = list.filter((s) => s.bitRate && s.bitRate < (FLOOR[s.suffix?.toLowerCase() ?? ''] ?? 0))
    if (low.length > list.length / 2) poor.push(row(a, `${low[0]!.suffix!.toLowerCase()} · ${Math.round(low.reduce((n, s) => n + s.bitRate!, 0) / low.length)} kbps`))
  }

  const artists = new Map<string, { id?: string; n: number }>()
  for (const s of songs) {
    const had = artists.get(s.artist)
    if (had) had.n++
    else if (s.artist) artists.set(s.artist, { id: s.artistId, n: 1 })
  }
  const genres = new Map<string, { n: number }>()
  for (const a of albums) for (const g of albumGenres(a)) genres.set(g.toLowerCase(), { n: (genres.get(g.toLowerCase())?.n ?? 0) + 1 })

  return [
    { id: 'missing', title: 'missing tracks', why: 'by their numbers, these albums are not all here.', found: missing },
    { id: 'split', title: 'the same album twice', why: 'often one album whose songs disagree about the year or the album artist.', found: same.map((g) => ({ of: g.map((a) => ({ kind: 'album' as const, id: a.id, name: a.name })), by: g[0]!.artist, what: g.map((a) => a.songCount).join(' and ') + ' tracks' })) },
    { id: 'twice', title: 'the same track twice', why: 'two files with one number: a copy, or a wrong number.', found: twice },
    { id: 'artists', title: 'artists spelled two ways', why: 'their songs, plays and radio are kept apart.', found: spellings(artists, 'artist', 'songs') },
    { id: 'genres', title: 'genres spelled two ways', why: 'each is a filter and a mix of its own.', found: spellings(genres, 'genre', 'albums') },
    { id: 'genre', title: 'no genre', why: 'radio, mixes and the map know little about these.', found: sorted.filter((a) => !albumGenres(a).length).map((a) => row(a, plural(a.songCount, 'track'))) },
    { id: 'year', title: 'no year', why: 'they sort last, and no decade has them.', found: sorted.filter((a) => !a.year).map((a) => row(a, plural(a.songCount, 'track'))) },
    { id: 'poor', title: 'low quality', why: 'most of the album is under 160 kbps for mp3, 112 for aac or vorbis, 80 for opus.', found: poor },
  ]
}

/** A check as plain text, to take to a tag editor. */
export const listOf = (c: Check) => c.found.map((f) => `${[f.by, f.of.map((x) => x.name).join(' / ')].filter(Boolean).join(' - ')}: ${f.what}`).join('\n')
