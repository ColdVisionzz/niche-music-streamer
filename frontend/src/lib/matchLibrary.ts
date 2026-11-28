// Matching outside lists (RYM ratings, Last.fm play counts) to the library, beyond the exact
// normalised key: name variants, small spelling differences and unique titles.
import type { Album } from '../api/subsonic'
import { matchAlbums, normalise } from './normalise'

export interface Outside {
  artist: string
  title: string
  mbid?: string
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

// Separators between credited artists: "A / B", "A, B & C", "A x B", "A feat. B", "A • B".
const SPLIT = /\s*(?:\/|,|&| x | feat\.? |•)\s*/i

const unique = <T>(xs: T[]) => [...new Set(xs.filter(Boolean))]
/** The title without a trailing "(...)", "[...]" or " - ..." part, whatever it says. */
const withoutEdition = (s: string) => s.replace(/\s*(?:[([<][^()[\]<>]*[)\]>]|\s[-–—]\s.*)$/, '').trim()
const outsideBrackets = (s: string) => s.replace(/\s*\[[^\]]*\]/g, '').trim()
const insideBrackets = (s: string) => [...s.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]!.trim())

/** Outside names (RYM style): "Title [Latin alias]", "目黒将司 [Shoji Meguro] / 藤田真由美 [...]", "A, B & C", "A x B". */
function outsideNames(e: Outside) {
  const artists = unique([e.artist, outsideBrackets(e.artist), ...insideBrackets(e.artist)]).flatMap((a) => unique([a, ...a.split(SPLIT)]))
  return { artists: unique(artists.flatMap((a) => [a, outsideBrackets(a), ...insideBrackets(a)])), titles: unique([e.title, outsideBrackets(e.title), withoutEdition(e.title), ...insideBrackets(e.title)]) }
}

/** Library names: every credited artist; the title with any trailing "(...)", "[...]" or " - ..." dropped. */
function libraryNames(a: Album) {
  const credited = [a.artist, a.displayArtist ?? '', ...(a.artists ?? []).map((x) => x.name)]
  return { artists: unique(credited.flatMap((x) => [x, ...x.split(SPLIT)])), titles: unique([a.name, withoutEdition(a.name)]) }
}

/** Pairs where the item (and, unless `share`, also the album) takes part in exactly one pair. */
function unambiguous<L, R>(links: Array<[L, R]>, share = false): Array<[L, R]> {
  const count = <T>(xs: T[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<T, number>())
  const dedup = links.filter((p, i, all) => all.findIndex((q) => q[0] === p[0] && q[1] === p[1]) === i)
  const nl = count(dedup.map((p) => p[0]))
  const nr = count(dedup.map((p) => p[1]))
  return dedup.filter(([l, r]) => (share || nl.get(l) === 1) && nr.get(r) === 1)
}

export interface LibraryMatch<T> {
  /** Every match found. Duplicate albums in the library can each get the same item. */
  pairs: Array<[Album, T]>
  unmatched: T[]
  /** Pairs found on the title alone (artist spelled too differently), for a check. */
  byTitleOnly: Array<[Album, T]>
}

/**
 * Matches `items` to albums, in passes:
 * 1. normalise() on album artist and title, through matchAlbums (MusicBrainz id, exact key,
 *    first artist word).
 * 2. Name variants on both sides: bracket aliases and split artist credits; the library's
 *    other credited artists and its title without a trailing edition part.
 * 3. Spelling: artist within 1 edit and title within ~15 % edits of a variant.
 * 4. Title alone (artist aliases such as 菊池ひみこ / Himiko Kikuchi): titles of 6+ characters
 *    that no other album in the whole library, and no other item, shares.
 * Passes 2 to 4 accept a match only when it is one-to-one. With `share` (play counts, where
 * editions add up), passes 2 and 3 may give several items to one album, already matched or not;
 * each item still needs exactly one album.
 */
export function matchLibrary<T extends Outside>(items: T[], albums: Album[], share = false): LibraryMatch<T> {
  const remote = items.map((e) => ({ artist: e.artist, name: e.title, mbid: e.mbid, e }))
  const first = matchAlbums(albums, remote)
  const pairs: Array<[Album, T]> = first.pairs.map(([a, r]) => [a, r.e])

  let left = first.unmatchedRemote.map((r) => r.e)
  let free = first.unmatchedLocal
  const keys = (artists: string[], titles: string[]) => artists.flatMap((a) => titles.map((t) => normalise(a, t)))

  // Pass 2: name variants.
  const byKey = new Map<string, Album[]>()
  for (const a of share ? albums : free) {
    const n = libraryNames(a)
    for (const k of keys(n.artists, n.titles)) byKey.set(k, [...(byKey.get(k) ?? []), a])
  }
  const second = unambiguous(
    left.flatMap((e) => {
      const n = outsideNames(e)
      return keys(n.artists, n.titles).flatMap((k) => (byKey.get(k) ?? []).map((a): [Album, T] => [a, e]))
    }),
    share,
  )
  pairs.push(...second)
  left = left.filter((e) => !second.some(([, x]) => x === e))
  free = free.filter((a) => !second.some(([x]) => x === a))

  // Pass 3: small spelling differences.
  const split = (k: string) => k.split('\u0000') as [string, string]
  const freeKeys = (share ? albums : free).flatMap((a) => {
    const n = libraryNames(a)
    return keys(n.artists, n.titles).map((k) => [a, ...split(k)] as const)
  })
  const third = unambiguous(
    left.flatMap((e) => {
      const n = outsideNames(e)
      return keys(n.artists, n.titles).flatMap((k) => {
        const [ar, ti] = split(k)
        if (ti.length < 4) return []
        return freeKeys
          .filter(([, fa, ft]) => Math.abs(ar.length - fa.length) <= 1 && levenshtein(ar, fa) <= 1 && levenshtein(ti, ft) <= Math.max(1, Math.floor(ti.length * 0.15)))
          .map(([a]): [Album, T] => [a, e])
      })
    }),
    share,
  )
  pairs.push(...third)
  left = left.filter((e) => !third.some(([, x]) => x === e))
  free = free.filter((a) => !third.some(([x]) => x === a))

  // Pass 4: the title alone, unique across the whole library and the whole list.
  const title = (t: string) => split(normalise('', t))[1]
  const libCount = new Map<string, number>()
  for (const a of albums) for (const t of unique(libraryNames(a).titles.map(title))) libCount.set(t, (libCount.get(t) ?? 0) + 1)
  const itemCount = new Map<string, number>()
  for (const e of items) for (const t of unique(outsideNames(e).titles.map(title))) itemCount.set(t, (itemCount.get(t) ?? 0) + 1)
  const fourth = unambiguous(
    left.flatMap((e) =>
      unique(outsideNames(e).titles.map(title))
        .filter((t) => t.length >= 6 && libCount.get(t) === 1 && itemCount.get(t) === 1)
        .flatMap((t) => free.filter((a) => libraryNames(a).titles.some((x) => title(x) === t)).map((a): [Album, T] => [a, e])),
    ),
  )
  pairs.push(...fourth)
  left = left.filter((e) => !fourth.some(([, x]) => x === e))

  return { pairs, unmatched: left, byTitleOnly: fourth }
}
