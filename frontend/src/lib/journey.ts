// A journey: from one song to another artist through your own library, each step a small one. The
// artists are a graph, two of them as far apart as their songs together, your sessions, styles and years say, and the
// way through is the one with no big leaps. Pure, so the keeper (components/Journey.tsx) and the
// tests share it.
import type { Album, Song } from '../api/subsonic'
import { trackKeys } from './normalise'
import { artistKey, rarityOf, stylesOf } from './radio'

export interface JourneyInput {
  from: Song
  /** Where it ends: an artist, by one of their songs, or this very song. */
  to: { artist: string; song?: Song }
  songs: Song[]
  albums: Map<string, Album>
  /** How close two artists are, by artistKey, 0 to 1 (taste's `near`). */
  affinity: (a: string, b: string) => number
  /** What of: songs together or being played together. */
  bond?: (a: string, b: string) => { songs: number; plays: number }
  playsOf: (song: Song) => number
  /** What to take off a song's score (lib/skips.ts); 0 for most. */
  penalty?: (id: string, artist: string) => number
  rng: () => number
}

export interface Step {
  song: Song
  /** What ties it to the step before. */
  why: string
}

/** Artists on the way, both ends counted: fewer is a jump, more a detour. */
const LEAST = 7
const MOST = 14
/** Two artists with nothing to tie them. */
const APART = 0.98

interface Node {
  key: string
  name: string
  songs: Song[]
  styles: Map<string, number>
  /** The length of `styles` as a vector. */
  norm: number
  year?: number
}

function nodesOf({ songs, albums }: JourneyInput): Map<string, Node> {
  const rare = rarityOf(albums)
  const out = new Map<string, Node>()
  const years = new Map<string, number[]>()
  const seen = new Set<string>()
  for (const s of songs) {
    const key = artistKey(s.artist)
    if (!key || /^various( artists)?$/.test(key)) continue
    let n = out.get(key)
    if (!n) out.set(key, (n = { key, name: s.artist, songs: [], styles: new Map(), norm: 0 }))
    n.songs.push(s)
    const at = `${key}\0${s.albumId}`
    if (seen.has(at)) continue
    seen.add(at)
    const album = albums.get(s.albumId)
    for (const k of stylesOf(album)) n.styles.set(k, (n.styles.get(k) ?? 0) + rare(k))
    const y = album?.year ?? s.year
    if (y) years.set(key, [...(years.get(key) ?? []), y])
  }
  for (const n of out.values()) {
    // Two who are both only "rock" are not alike: a wide style (rarityOf) stays the little it is.
    n.norm = Math.max(0.3, Math.hypot(...n.styles.values()))
    const y = years.get(n.key)?.sort((a, b) => a - b)
    n.year = y?.[Math.floor(y.length / 2)]
  }
  return out
}

/** The style two artists share most of, and how alike they are in all of them (cosine, 0 to 1). */
function styles(a: Node, b: Node): { alike: number; shared?: string } {
  let dot = 0
  let best = 0
  let shared: string | undefined
  for (const [k, w] of a.styles) {
    const p = w * (b.styles.get(k) ?? 0)
    dot += p
    if (p > best) [best, shared] = [p, k]
  }
  return { alike: dot / (a.norm * b.norm), shared }
}

/** How far apart two artists are, 0 to 1. */
function distance(a: Node, b: Node, affinity: JourneyInput['affinity']): number {
  const near = a.year && b.year ? Math.max(0, 1 - Math.abs(a.year - b.year) / 20) : 0
  return (1 - Math.min(0.9, 1.5 * affinity(a.key, b.key))) * (1 - 0.8 * styles(a, b).alike) * (1 - 0.25 * near)
}

/** The artists from `a` to `b` with no big leaps: Dijkstra over squared distances, so two small steps beat a large one. */
function route(nodes: Node[], a: Node, b: Node, far: (x: Node, y: Node) => number): Node[] {
  const cost = new Map<Node, number>([[a, 0]])
  const back = new Map<Node, Node>()
  const left = new Set(nodes)
  for (;;) {
    let at: Node | undefined
    for (const n of left) if (cost.has(n) && (!at || cost.get(n)! < cost.get(at)!)) at = n
    if (!at || at === b) break
    left.delete(at)
    for (const n of left) {
      // A step costs something in itself, or the way would wander through every near copy.
      const c = cost.get(at)! + far(at, n) ** 2 + 0.02
      if (c < (cost.get(n) ?? Infinity)) (cost.set(n, c), back.set(n, at))
    }
  }
  const path = [b]
  while (path[0] !== a) path.unshift(back.get(path[0]!)!)
  return path
}

/**
 * The songs from the one playing (which is not among them) to the target's, one per artist, or null
 * when nothing leads there: the library has no tags or history to go by, or it's the same artist.
 */
export function journey(input: JourneyInput): Step[] | null {
  const { from, to, affinity, playsOf, penalty = () => 0, rng } = input
  const all = nodesOf(input)
  const a = all.get(artistKey(from.artist))
  // A compilation's album artist is nobody to go to; its song's artist is.
  const b = all.get(artistKey(to.song?.artist ?? to.artist))
  if (!a || !b || a === b) return null
  const nodes = [...all.values()]
  const known = new Map<string, number>()
  const far = (x: Node, y: Node) => {
    const k = x.key < y.key ? `${x.key}\0${y.key}` : `${y.key}\0${x.key}`
    let d = known.get(k)
    if (d === undefined) known.set(k, (d = distance(x, y, affinity)))
    return d
  }
  const path = route(nodes, a, b, far)
  // Two neighbours would be there in one step: the longest leap is split until there is a way to go.
  while (path.length < Math.min(LEAST, nodes.length)) {
    let at = 1
    for (let i = 2; i < path.length; i++) if (far(path[i - 1]!, path[i]!) > far(path[at - 1]!, path[at]!)) at = i
    const [x, y] = [path[at - 1]!, path[at]!]
    let best: { n: Node; d: number } | undefined
    for (const n of nodes) {
      if (path.includes(n)) continue
      const d = Math.max(far(x, n), far(n, y))
      if (!best || d < best.d) best = { n, d }
    }
    // Only a stop that belongs: near both sides, or at least nearer than nothing at all.
    if (!best || best.d > Math.max(0.85, far(x, y))) break
    path.splice(at, 0, best.n)
  }
  if (path.length > MOST) path.splice(1, path.length - 2, ...Array.from({ length: MOST - 2 }, (_, i) => path[1 + Math.round((i * (path.length - 3)) / (MOST - 3))]!))
  if (path.slice(1).every((n, i) => far(path[i]!, n) > APART)) return null

  const titles = new Set([trackKeys(from.artist, from.title).base])
  const start = input.albums.get(from.albumId)?.year ?? from.year
  const end = to.song ? (input.albums.get(to.song.albumId)?.year ?? to.song.year) : b.year
  return path.slice(1).map((n, i) => {
    const prev = path[i]!
    const last = i === path.length - 2
    // The years drift from one end to the other as well.
    const year = start && end ? start + ((end - start) * (i + 1)) / (path.length - 1) : undefined
    const pick =
      (last && to.song) ||
      n.songs
        .map((song) => {
          const album = input.albums.get(song.albumId)
          const y = album?.year ?? song.year
          const fits = stylesOf(album).some((k) => prev.styles.has(k))
          const score = Math.min(2.5, Math.log2(1 + playsOf(song)) / 1.6) + (fits ? 1 : 0) + (year && y ? Math.max(0, 1 - Math.abs(y - year) / 15) : 0) - penalty(song.id, n.key) - (song.duration < 60 ? 2 : 0) + rng()
          return { song, score }
        })
        .filter(({ song }) => !titles.has(trackKeys(song.artist, song.title).base))
        .sort((x, y) => y.score - x.score)[0]?.song ||
      n.songs[0]!
    titles.add(trackKeys(pick.artist, pick.title).base)
    const { alike, shared } = styles(prev, n)
    const together = affinity(prev.key, n.key)
    const tie = input.bond?.(prev.key, n.key)
    const why = 1.5 * together >= 0.8 * alike && together > 0 && (!tie || tie.songs || tie.plays) ? (tie && tie.songs > tie.plays ? `makes songs with ${prev.name}` : `you play them with ${prev.name}`) : shared && alike > 0.15 ? `${shared}, like ${prev.name}` : prev.year && n.year && Math.abs(prev.year - n.year) <= 5 ? `the same years as ${prev.name}` : ''
    return { song: pick, why }
  })
}
