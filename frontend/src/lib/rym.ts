// Import of RateYourMusic ratings. The owner's export is a JSON array of
// { artist, title, rating, format, rym_url }, with ratings already on the 0.5–5 scale.
// Parsing, matching and the preview all happen in the browser.
import type { Album } from '../api/subsonic'
import { matchAlbums, normalise } from './normalise'

export interface RymEntry {
  artist: string
  title: string
  rating: number
  url?: string
}

/** Validates the export. Throws with a readable message on anything unexpected. */
export function parseRym(text: string): RymEntry[] {
  let data: unknown
  try {
    data = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    throw new Error('This is not a JSON file.')
  }
  if (!Array.isArray(data)) throw new Error('Expected a JSON array of ratings.')
  return data.map((x: Record<string, unknown>, i) => {
    const rating = Number(x?.rating)
    if (typeof x?.artist !== 'string' || typeof x.title !== 'string' || !x.artist.trim() || !x.title.trim())
      throw new Error(`Entry ${i + 1} has no artist or title.`)
    if (!(rating > 0 && rating <= 5 && Number.isInteger(rating * 2))) throw new Error(`Entry ${i + 1} (“${x.title}”) has rating ${String(x.rating)}; expected 0.5 to 5 in half steps.`)
    return { artist: x.artist, title: x.title, rating, ...(typeof x.rym_url === 'string' && { url: x.rym_url }) }
  })
}

export interface ImportPlan {
  /** One rating per matched album. Duplicate albums in the library each get the rating. */
  assign: Array<{ album: Album; rating: number; entry: RymEntry }>
  /** RYM entries that match no album, to fix by hand. */
  unmatched: RymEntry[]
  /** Albums that several RYM entries matched (editions); the first entry's rating is used. */
  conflicts: Array<{ album: Album; entries: RymEntry[] }>
  /** Matched on the title alone (the artist is spelled too differently); listed for a check. */
  byTitleOnly: Array<{ album: Album; entry: RymEntry }>
  /** Assignments that change an existing rating. */
  overwrites: Array<{ album: Album; from: number; to: number }>
}

/** Edit distance, for the last, spelling-tolerant pass. */
function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]!
}

const unique = <T>(xs: T[]) => [...new Set(xs.filter(Boolean))]
const outsideBrackets = (s: string) => s.replace(/\s*\[[^\]]*\]/g, '').trim()
const insideBrackets = (s: string) => [...s.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]!.trim())

/** RYM names: "Title [Latin alias]", "目黒将司 [Shoji Meguro] / 藤田真由美 [...]", "A, B & C", "A x B". */
function rymNames(e: RymEntry) {
  const artists = unique([e.artist, outsideBrackets(e.artist), ...insideBrackets(e.artist)]).flatMap((a) => unique([a, ...a.split(/\s*(?:\/|,|&| x | feat\.? )\s*/i)]))
  return { artists: unique(artists.flatMap((a) => [a, outsideBrackets(a), ...insideBrackets(a)])), titles: unique([e.title, outsideBrackets(e.title), ...insideBrackets(e.title)]) }
}

/** Library names: every credited artist; the title with any trailing "(...)", "[...]" or " - ..." dropped. */
function libraryNames(a: Album) {
  const loose = a.name.replace(/\s*(?:[([<][^()[\]<>]*[)\]>]|\s[-–—]\s.*)$/, '').trim()
  return { artists: unique([a.artist, a.displayArtist ?? '', ...(a.artists ?? []).map((x) => x.name)]), titles: unique([a.name, loose]) }
}

/** Pairs where each side matches exactly one item on the other side. */
function oneToOne<L, R>(links: Array<[L, R]>): Array<[L, R]> {
  const count = <T>(xs: T[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<T, number>())
  const dedup = [...new Map(links.map((p) => [p, p])).keys()].filter((p, i, all) => all.findIndex((q) => q[0] === p[0] && q[1] === p[1]) === i)
  const nl = count(dedup.map((p) => p[0]))
  const nr = count(dedup.map((p) => p[1]))
  return dedup.filter(([l, r]) => nl.get(l) === 1 && nr.get(r) === 1)
}

/**
 * Matches RYM entries to albums, in passes:
 * 1. normalise() on album artist and title, through matchAlbums (MusicBrainz id, exact key,
 *    first artist word).
 * 2. Name variants on both sides: RYM bracket aliases and split artist credits; the library's
 *    other credited artists and its title without a trailing edition part.
 * 3. Spelling: artist within 1 edit and title within ~15 % edits of a variant.
 * 4. Title alone (artist aliases such as 菊池ひみこ / Himiko Kikuchi): titles of 6+ characters
 *    that no other album in the whole library, and no other entry, shares.
 * Passes 2 to 4 accept a match only when it is one-to-one.
 */
export function planImport(entries: RymEntry[], albums: Album[], current: Record<string, { rating: number }> = {}): ImportPlan {
  const remote = entries.map((e) => ({ artist: e.artist, name: e.title, e }))
  const first = matchAlbums(albums, remote)
  const pairs: Array<[Album, RymEntry]> = first.pairs.map(([a, r]) => [a, r.e])

  let left = first.unmatchedRemote.map((r) => r.e)
  let free = first.unmatchedLocal
  const keys = (artists: string[], titles: string[]) => artists.flatMap((a) => titles.map((t) => normalise(a, t)))

  // Pass 2: name variants.
  const byKey = new Map<string, Album[]>()
  for (const a of free) {
    const n = libraryNames(a)
    for (const k of keys(n.artists, n.titles)) byKey.set(k, [...(byKey.get(k) ?? []), a])
  }
  const second = oneToOne(left.flatMap((e) => {
    const n = rymNames(e)
    return keys(n.artists, n.titles).flatMap((k) => (byKey.get(k) ?? []).map((a): [Album, RymEntry] => [a, e]))
  }))
  pairs.push(...second)
  left = left.filter((e) => !second.some(([, x]) => x === e))
  free = free.filter((a) => !second.some(([x]) => x === a))

  // Pass 3: small spelling differences.
  const split = (k: string) => k.split('\u0000') as [string, string]
  const freeKeys = free.flatMap((a) => {
    const n = libraryNames(a)
    return keys(n.artists, n.titles).map((k) => [a, ...split(k)] as const)
  })
  const third = oneToOne(left.flatMap((e) => {
    const n = rymNames(e)
    return keys(n.artists, n.titles).flatMap((k) => {
      const [ar, ti] = split(k)
      return freeKeys
        .filter(([, fa, ft]) => levenshtein(ar, fa) <= 1 && ti.length >= 4 && levenshtein(ti, ft) <= Math.max(1, Math.floor(ti.length * 0.15)))
        .map(([a]): [Album, RymEntry] => [a, e])
    })
  }))
  pairs.push(...third)
  left = left.filter((e) => !third.some(([, x]) => x === e))
  free = free.filter((a) => !third.some(([x]) => x === a))

  // Pass 4: the title alone, unique across the whole library and the whole export.
  const title = (t: string) => split(normalise('', t))[1]
  const libCount = new Map<string, number>()
  for (const a of albums) for (const t of unique(libraryNames(a).titles.map(title))) libCount.set(t, (libCount.get(t) ?? 0) + 1)
  const rymCount = new Map<string, number>()
  for (const e of entries) for (const t of unique(rymNames(e).titles.map(title))) rymCount.set(t, (rymCount.get(t) ?? 0) + 1)
  const fourth = oneToOne(left.flatMap((e) =>
    unique(rymNames(e).titles.map(title))
      .filter((t) => t.length >= 6 && libCount.get(t) === 1 && rymCount.get(t) === 1)
      .flatMap((t) => free.filter((a) => libraryNames(a).titles.some((x) => title(x) === t)).map((a): [Album, RymEntry] => [a, e])),
  ))
  pairs.push(...fourth)
  left = left.filter((e) => !fourth.some(([, x]) => x === e))

  const byAlbum = new Map<string, { album: Album; entries: RymEntry[] }>()
  for (const [album, e] of pairs) {
    const slot = byAlbum.get(album.id) ?? { album, entries: [] }
    if (!slot.entries.includes(e)) slot.entries.push(e)
    byAlbum.set(album.id, slot)
  }
  const assign = [...byAlbum.values()].map(({ album, entries: es }) => ({ album, rating: es[0]!.rating, entry: es[0]! }))
  return {
    assign,
    unmatched: left,
    conflicts: [...byAlbum.values()].filter((x) => x.entries.length > 1),
    byTitleOnly: fourth.map(([album, entry]) => ({ album, entry })),
    overwrites: assign.filter((a) => current[a.album.id] && current[a.album.id]!.rating !== a.rating).map((a) => ({ album: a.album, from: current[a.album.id]!.rating, to: a.rating })),
  }
}
