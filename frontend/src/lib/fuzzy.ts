// Instant, typo-tolerant search over the cached library index, shown before the server's
// search3 answers. search3 stays the main source and ranking.
import type { Album, Artist, SearchResult, Song } from '../api/subsonic'
import { peopleOf, type People } from './people'

export interface Match {
  score: number
  /** Indices into the original text, for highlighting. */
  indices: number[]
}

const MIN_PER_CHAR = 3.5

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c)

/** Fold each character on its own (lowercase, no accents), keeping a map back to the original index. */
function fold(text: string) {
  let s = ''
  const at: number[] = []
  ;[...text].reduce((i, ch) => {
    const f = ch.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    for (const c of f) {
      s += c
      at.push(i)
    }
    return i + ch.length
  }, 0)
  return { s, at }
}

function score(text: string, folded: string, positions: number[]): number {
  let sc = 0
  positions.forEach((p, k) => {
    sc += 1
    if (!isWordChar(folded[p - 1])) sc += 8 // start of a word
    if (k > 0 && positions[k - 1] === p - 1) sc += 5 // consecutive
    else if (k > 0) sc -= Math.min(3, (p - positions[k - 1]! - 1) * 0.2) // gap
  })
  if (positions[0] === 0) sc += 4
  return sc - text.length * 0.01 // shorter texts win ties
}

/**
 * Subsequence match of `query` in `text`, ignoring case and accents. Bonuses for word starts
 * and consecutive characters; a contiguous hit at a word start is tried first.
 * no edit-distance typos (swapped letters), only skipped ones.
 */
export function fuzzy(query: string, text: string): Match | null {
  const q = fold(query.trim()).s.replace(/\s+/g, ' ')
  if (!q) return null
  const t = fold(text)
  const candidates: number[][] = []

  // Contiguous occurrences, preferring one at a word start.
  for (let i = t.s.indexOf(q); i !== -1; i = t.s.indexOf(q, i + 1)) {
    candidates.push(Array.from(q, (_, k) => i + k))
    if (!isWordChar(t.s[i - 1])) break
  }
  // Greedy subsequence (spaces in the query are free).
  const greedy: number[] = []
  let from = 0
  for (const c of q) {
    if (c === ' ') continue
    const p = t.s.indexOf(c, from)
    if (p === -1) {
      greedy.length = 0
      break
    }
    greedy.push(p)
    from = p + 1
  }
  if (greedy.length) candidates.push(greedy)
  if (!candidates.length) return null

  const best = candidates.map((pos) => ({ pos: pos.filter((p) => t.s[p] !== ' '), sc: score(text, t.s, pos) })).sort((a, b) => b.sc - a.sc)[0]!
  // Letters scattered across unrelated words are noise: each query character must earn some
  // word-start or run bonus on average.
  if (best.sc < MIN_PER_CHAR * q.replace(/ /g, '').length) return null
  return { score: best.sc, indices: [...new Set(best.pos.map((p) => t.at[p]!))] }
}

export type Hit =
  | { kind: 'artist'; id: string; title: string; sub?: string }
  | { kind: 'album'; id: string; title: string; sub: string; album: Album }
  | { kind: 'song'; id: string; title: string; sub: string; song: Song }

/** The artists of some albums, by id. `people` knows the whole library, where these may be a part of it. */
export function artistsOf(albums: Album[], people: People): Map<string, string> {
  const out = new Map<string, string>()
  for (const a of albums) for (const p of people.ofAlbum(a)) if (!out.has(p.id)) out.set(p.id, p.name)
  return out
}

/** The server's artists as the pages have them: "A & B" gives those of the two the query names, or both. */
export function splitArtists(artists: Artist[], query: string, people: People): Artist[] {
  return artists.flatMap((a) => {
    const all = people.ofArtist(a)
    const named = all.filter((p) => fuzzy(query, p.name))
    return (named.length ? named : all).map((p) => ({ ...a, ...p }))
  })
}

/** Albums and artists from the library index that match, best first. */
export function searchLocal(albums: Album[], query: string, counts = { artist: 5, album: 8 }, people = peopleOf(albums)): Hit[] {
  const artists = artistsOf(albums, people)
  const rank = <T>(items: T[], text: (t: T) => string, n: number) =>
    items
      .map((item) => ({ item, m: fuzzy(query, text(item)) }))
      .filter((x) => x.m)
      .sort((a, b) => b.m!.score - a.m!.score)
      .slice(0, n)
      .map((x) => x.item)
  return [
    ...rank([...artists], ([, name]) => name, counts.artist).map(([id, name]): Hit => ({ kind: 'artist', id, title: name })),
    ...rank(albums, (a) => `${a.name} ${a.artist}`, counts.album).map((a): Hit => ({ kind: 'album', id: a.id, title: a.name, sub: a.artist, album: a })),
  ]
}

/** The server's results in its order, then local matches it didn't return; grouped by kind, no duplicates. */
export function mergeHits(local: Hit[], server: SearchResult | null): Hit[] {
  if (!server) return local
  const fromServer: Hit[] = [
    ...server.artist.map((a): Hit => ({ kind: 'artist', id: a.id, title: a.name })),
    ...server.album.map((a): Hit => ({ kind: 'album', id: a.id, title: a.name, sub: a.artist, album: a })),
    ...server.song.map((s): Hit => ({ kind: 'song', id: s.id, title: s.title, sub: `${s.artist} · ${s.album}`, song: s })),
  ]
  const seen = new Set<string>()
  const order = { artist: 0, album: 1, song: 2 }
  return [...fromServer, ...local]
    .filter((h) => {
      const k = `${h.kind}:${h.id}`
      return !seen.has(k) && !!seen.add(k)
    })
    .map((h, i) => ({ h, i }))
    .sort((a, b) => order[a.h.kind] - order[b.h.kind] || a.i - b.i)
    .map(({ h }) => h)
}

/** How well `query` names `title`: whole, its start, a word's start, inside it, scattered; 0 when not at all. */
function nameMatch(query: string, title: string): number {
  const q = fold(query.trim()).s.replace(/\s+/g, ' ')
  const t = fold(title).s
  if (!q) return 0
  if (t === q) return 5
  if (t.startsWith(q)) return 4
  let at = t.indexOf(q)
  if (at === -1) return fuzzy(q, title) ? 1 : 0
  for (; at !== -1; at = t.indexOf(q, at + 1)) if (!isWordChar(t[at - 1])) return 3
  return 2
}

/**
 * The one hit the query most likely means, across kinds: ranked by how well the query
 * matches its name alone, then artist before album before song, then the most played, then
 * the given order. An album found only through its artist's name doesn't count.
 */
export function topResult(hits: Hit[], query: string): Hit | undefined {
  const order = { artist: 0, album: 1, song: 2 }
  const plays = (h: Hit) => (h.kind === 'song' ? h.song.playCount ?? 0 : 0)
  return hits
    .map((h, i) => ({ h, i, m: nameMatch(query, h.title) }))
    .filter((x) => x.m)
    .sort((a, b) => b.m - a.m || order[a.h.kind] - order[b.h.kind] || plays(b.h) - plays(a.h) || a.i - b.i)[0]?.h
}

/**
 * Keyboard movement in the search overlay. `kinds` is the kind of each hit, grouped as
 * mergeHits returns them, after the top result if there is one. It, artists and albums are rows: ← and → move within the row, and
 * ↑ and ↓ jump to the next section. Songs are a list: ↑ and ↓ step through it and leave it
 * at its ends. Movement wraps around. Undefined means the key isn't handled here.
 */
export function searchMove(kinds: (Hit['kind'] | 'top')[], active: number, key: string): number | undefined {
  const kind = kinds[active]
  if (!kind) return undefined
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (kind === 'song') return undefined
    const next = active + (key === 'ArrowRight' ? 1 : -1)
    return kinds[next] === kind ? next : active
  }
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return undefined
  const down = key === 'ArrowDown'
  if (kind === 'song' && kinds[active + (down ? 1 : -1)] === 'song') return active + (down ? 1 : -1)
  const starts = kinds.flatMap((k, i) => (i === 0 || k !== kinds[i - 1] ? [i] : []))
  const here = starts.filter((i) => i <= active).length - 1
  const target = starts[(here + (down ? 1 : -1) + starts.length) % starts.length]!
  // Moving up into the song list lands on its last song.
  return !down && kinds[target] === 'song' ? kinds.length - 1 : target
}
