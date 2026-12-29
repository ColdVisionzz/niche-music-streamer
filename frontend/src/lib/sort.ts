import type { Album, Song } from '../api/subsonic'
import { isRatable } from './ratings'

/** The album sort modes, in the order the sort control shows them. */
export const ALBUM_SORTS = ['picks', 'artist', 'played', 'rating', 'unlistened', 'random', 'year', 'newest', 'title'] as const
export type AlbumSort = (typeof ALBUM_SORTS)[number]

// Values saved by earlier versions, which used the Subsonic list types as keys.
const OLD_SORTS: Record<string, AlbumSort> = { alphabeticalByArtist: 'artist', frequent: 'played', alphabeticalByName: 'title' }

/** The sort mode for a saved value; anything unknown is album artist. */
export function parseSort(saved: string | null): AlbumSort {
  return ALBUM_SORTS.find((key) => key === saved) ?? OLD_SORTS[saved ?? ''] ?? 'artist'
}

/** A saved order, "year" or, the other way round, "year!". */
export const splitOrder = (saved: string | null) => ({ key: saved && saved.replace(/!$/, ''), reverse: !!saved?.endsWith('!') })

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/**
 * Release date as YYYY-MM-DD: the original release, then this edition's release, then the year.
 * Missing month or day count as 01. Empty when the album has no date at all.
 */
export function releaseKey(a: Album): string {
  const d = [a.originalReleaseDate, a.releaseDate].find((x) => x?.year) ?? (a.year ? { year: a.year } : undefined)
  if (!d?.year) return ''
  const p = (n = 1) => String(n).padStart(2, '0')
  return `${String(d.year).padStart(4, '0')}-${p(d.month)}-${p(d.day)}`
}

// Albums without a date go last within their artist. Plain comparison: the keys are ISO dates.
const byDate = (a: Album, b: Album) => {
  const x = releaseKey(a) || '9999'
  const y = releaseKey(b) || '9999'
  return x < y ? -1 : x > y ? 1 : 0
}
const byTitle = (a: Album, b: Album) => collator.compare(a.name, b.name)

/**
 * Artists sort by their displayed name, ignoring case, accents and a leading "The", so
 * "kuru" and "Kuru" (two artists in Navidrome) and "Björk"/"Bjork" share one place. The
 * owner chose this over sort tags, which are on few albums and disagree within
 * artists. Compilations sort under "Various Artists", their album artist.
 */
const artistName = (a: Album) => a.artist.replace(/^the\s+/i, '')
const byArtist = (a: Album, b: Album) => collator.compare(artistName(a), artistName(b)) || byDate(a, b) || byTitle(a, b)

/**
 * A sorted copy of `albums`. `random` reshuffles on every call. `played` uses `plays` (album id -> count)
 * when given, else Navidrome's playCount. `rating` and `unlistened` use `ratings` (album id -> stars);
 * a missing or 0 rating is unrated. `unlistened` keeps only the unrated albums, in album-artist order.
 * Singles can't be rated (isRatable): `rating` puts them last, after the unrated albums, and
 * `unlistened` leaves them out, since they could never leave it. `year` is release date, latest
 * first; undated albums go last. `picks` keeps only the albums in `picked` (album id -> ISO time
 * picked), latest pick first. `reverse` turns the order round, but not what has no place in it:
 * the undated and the unrated stay last, and an artist's albums stay in the order they came out.
 */
export function sortAlbums(albums: Album[], sort: AlbumSort, plays?: Map<string, number>, ratings?: Map<string, number>, picked?: Map<string, string>, reverse = false): Album[] {
  const count = (a: Album) => (plays ? (plays.get(a.id) ?? 0) : (a.playCount ?? 0))
  const stars = (a: Album) => (isRatable(a) ? (ratings?.get(a.id) ?? 0) : -1)
  if (sort === 'random') return shuffled(albums)
  const way = reverse ? -1 : 1
  const among = sort === 'picks' ? albums.filter((a) => picked?.has(a.id)) : sort === 'unlistened' ? albums.filter((a) => stars(a) === 0) : [...albums]
  const name = (a: Album, b: Album) => collator.compare(artistName(a), artistName(b))
  const inArtist = (a: Album, b: Album) => byDate(a, b) || byTitle(a, b)
  type Compare = (a: Album, b: Album) => number
  /** What it goes by, what settles a tie, and how far back an album without a place goes. */
  const orders: Record<Exclude<AlbumSort, 'random'>, [Compare, Compare, ((a: Album) => number)?]> = {
    artist: [name, inArtist],
    unlistened: [name, inArtist],
    picks: [(a, b) => picked!.get(b.id)!.localeCompare(picked!.get(a.id)!), byArtist],
    played: [(a, b) => count(b) - count(a), byArtist],
    rating: [(a, b) => stars(b) - stars(a), byArtist, (a) => (stars(a) > 0 ? 0 : 1 - stars(a))],
    year: [(a, b) => releaseKey(b).localeCompare(releaseKey(a)), byArtist, (a) => (releaseKey(a) ? 0 : 1)],
    newest: [(a, b) => (b.created ?? '').localeCompare(a.created ?? ''), () => 0, (a) => (a.created ? 0 : 1)],
    title: [byTitle, byArtist],
  }
  const [by, tie, back] = orders[sort]
  return among.sort((a, b) => (back ? back(a) - back(b) : 0) || way * by(a, b) || tie(a, b))
}

/** The song sort modes, in the order the songs page's control shows them. */
export const SONG_SORTS = ['title', 'added', 'listened', 'scrobbles', 'length', 'liked'] as const
export type SongSort = (typeof SONG_SORTS)[number]

/** The song sort mode for a saved value; anything unknown is title. */
export function parseSongSort(saved: string | null): SongSort {
  return SONG_SORTS.find((key) => key === saved) ?? 'title'
}

const bySongTitle = (a: Song, b: Song) => collator.compare(a.title, b.title) || collator.compare(a.artist, b.artist)

/**
 * A sorted copy of `songs`: title A→Z (then artist), newest added first (undated last), or
 * largest first by listened time (scrobbles × duration), scrobbles or length, or most recently
 * liked first (never liked last). Ties fall back to title. `count` is a song's scrobbles.
 * `reverse` turns the order round; the undated and those never liked stay last.
 */
export function sortSongs(songs: Song[], sort: SongSort, count: (s: Song) => number, reverse = false): Song[] {
  const way = reverse ? -1 : 1
  if (sort === 'title') return [...songs].sort((a, b) => way * collator.compare(a.title, b.title) || collator.compare(a.artist, b.artist))
  if (sort === 'added' || sort === 'liked') {
    // Plain comparison, not localeCompare: the keys are ISO dates.
    const at = (s: Song) => (sort === 'added' ? s.created : s.starred) ?? ''
    return [...songs].sort((a, b) => Number(!at(a)) - Number(!at(b)) || way * (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0) || bySongTitle(a, b))
  }
  const key = { listened: (s: Song) => count(s) * (s.duration || 0), scrobbles: count, length: (s: Song) => s.duration || 0 }[sort]
  const keys = new Map(songs.map((s) => [s, key(s)])) // once per song, not per comparison
  return [...songs].sort((a, b) => way * (keys.get(b)! - keys.get(a)!) || bySongTitle(a, b))
}

const artistOfItem = (x: unknown) => (x as { artist?: string } | null)?.artist
const albumOfItem = (x: unknown) => (x as { albumId?: string } | null)?.albumId

/**
 * Spotify's 2014 shuffle: group by the first key, order each group the same way by the next keys
 * (plain Fisher-Yates after the last), spread each group over [0, 1) at even gaps from a random
 * phase with a little jitter, and merge by position. Items without a key are a group of one.
 */
function spread<T>(items: T[], keys: ((x: T) => unknown)[], random: () => number): T[] {
  const [key, ...rest] = keys
  if (!key) {
    const a = [...items]
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[a[i], a[j]] = [a[j]!, a[i]!]
    }
    return a
  }
  const groups = new Map<unknown, T[]>()
  for (const x of items) {
    const k = key(x) ?? Symbol()
    const g = groups.get(k)
    if (g) g.push(x)
    else groups.set(k, [x])
  }
  const placed: { x: T; p: number }[] = []
  for (const g of groups.values()) {
    const phase = random()
    // Jitter stays under half a gap, so a group keeps its own order.
    spread(g, rest, random).forEach((x, k) => placed.push({ x, p: (k + phase + (random() - 0.5) / 5) / g.length }))
  }
  return placed.sort((a, b) => a.p - b.p).map((e) => e.x)
}

/**
 * A shuffled copy of `items` that feels random to a person: one artist's tracks, and within
 * them one album's, come back at roughly even gaps, not in clumps (`spread`). A greedy pass then
 * walks that order, stepping past an item that would put one artist twice in a row or one album
 * three times. Where that can't be helped (an artist with more than half the items, an album with
 * more than two thirds) runs are kept to the shortest that fits, ceil(c / (n - c + 1)): the pass
 * counts what is left and takes the biggest group's next item whenever the others would run out.
 * Items without an artist shuffle plainly. `random` is injectable for tests. O(n log n).
 */
export function shuffled<T>(items: T[], random: () => number = Math.random, artistOf: (x: T) => unknown = artistOfItem): T[] {
  type Group = { left: number; cap: number; items: Entry[]; next: number }
  type Entry = { x: T; gs: Group[]; used: boolean }
  const n = items.length
  const keys = [artistOf, albumOfItem]
  // Per key: the longest run allowed when it can be helped (artist 1, album 2), its groups, and its run.
  const levels = [1, 2].map((base) => ({ base, groups: new Map<unknown, Group>(), byLeft: [] as (Set<Group> | undefined)[], top: n, run: 0 }))
  const order = spread(items, keys, random).map((x) => {
    const e: Entry = { x, gs: [], used: false }
    levels.forEach((l, d) => {
      const k = keys[d]!(x) ?? Symbol()
      let g = l.groups.get(k)
      if (!g) l.groups.set(k, (g = { left: 0, cap: 0, items: [], next: 0 }))
      g.left++
      g.items.push(e)
      e.gs.push(g)
    })
    return e
  })
  for (const l of levels) {
    for (const g of l.groups.values()) {
      g.cap = Math.max(l.base, Math.ceil(g.left / (n - g.left + 1)))
      ;(l.byLeft[g.left] ??= new Set()).add(g)
    }
  }

  const out: T[] = []
  let head = 0
  let last: Entry | undefined
  const blocked = (e: Entry) => e.gs.some((g, d) => g === last?.gs[d] && levels[d]!.run >= g.cap)
  for (let remaining = n; remaining > 0; remaining--) {
    let pick: Entry | undefined
    for (const l of levels) {
      while (!l.byLeft[l.top]?.size) l.top--
      // Anything else now and the biggest group's items no longer fit in the gaps left. Artist
      // comes first; an album only forces an item its artist allows. (cap >= base: a cheap test first.)
      if (pick || remaining === l.top || l.top <= l.base * (remaining - l.top)) continue
      const most = l.byLeft[l.top]!.values().next().value!
      if (most.left <= most.cap * (remaining - most.left)) continue
      while (most.items[most.next]!.used) most.next++
      pick = l === levels[0] ? most.items[most.next] : most.items.slice(most.next).find((e) => !e.used && !blocked(e))
    }
    if (!pick) {
      while (order[head]!.used) head++
      // looks at most 200 ahead, so a tail that can't be helped stays linear.
      for (let i = head; i < Math.min(n, head + 200) && !pick; i++) if (!order[i]!.used && !blocked(order[i]!)) pick = order[i]
      pick ??= order[head]!
    }
    pick.used = true
    out.push(pick.x)
    levels.forEach((l, d) => {
      const g = pick.gs[d]!
      l.run = g === last?.gs[d] ? l.run + 1 : 1
      l.byLeft[g.left]!.delete(g)
      ;(l.byLeft[--g.left] ??= new Set()).add(g)
    })
    last = pick
  }
  return out
}
