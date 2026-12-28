// A map of the library's artists as a graph: each is linked to the few they are closest to
// (lib/taste.ts), by songs together, by how you play them, else by a scene in common. Linked ones
// pull together and everyone pushes the rest away, so what belongs together gathers with room
// around it. Deterministic: the same library and history give the same map on every device. Pure;
// drawn by views/MapView.tsx.
import type { LibraryArtist } from './library'
import { keyOf } from './people'
import type { Bond, Taste } from './taste'

export interface MapArtist {
  id: string
  name: string
  x: number
  y: number
  /** The scenes they are in, the most theirs first. */
  scenes: string[]
  albums: number
}
/** What ties two artists most: songs they are on together, being played together, or only a scene. */
export type Tie = 'songs' | 'plays' | 'style'
export interface Link {
  /** Places in `artists`. */
  a: number
  b: number
  tie: Tie
  /** 0 to 1. */
  w: number
}
export interface Place {
  name: string
  x: number
  y: number
  /** Artists whose first scene it is. */
  size: number
}
export interface Atlas {
  artists: MapArtist[]
  links: Link[]
  places: Place[]
  /** Everything is within these of 0,0, a map wider than it is high. */
  width: number
  height: number
}

/** A scene is named on the map from this many artists. */
const MIN = 3

interface Point {
  x: number
  y: number
}

/** Each one's links, at most: all of them would be a hairball. Somebody everyone is close to still ends up with many. */
const MOST: Record<Tie, number> = { songs: 4, plays: 2, style: 1 }
const LEAST: Record<Tie, number> = { songs: 0.3, plays: 0.12, style: 0.08 }

/** The links worth drawing. `list` is in the map's order. */
function linksOf(list: Array<{ key: string; albums: number }>, taste: Pick<Taste, 'around'>): Link[] {
  const at = new Map(list.map((a, i) => [a.key, i]))
  const out = new Map<number, Link>()
  /** Who is linked to somebody of a scene of theirs. */
  const settled = new Array<boolean>(list.length).fill(false)
  const around = list.map((a) => taste.around(a.key).flatMap(({ key, bond }) => (at.has(key) ? [{ j: at.get(key)!, bond }] : [])))
  const pick = (tie: Tie, of: (b: Bond) => number) =>
    around.forEach((all, i) => {
      // A scene in common ties those nothing else ties to it.
      if (tie === 'style' && settled[i]) return
      const best = all
        .filter((n) => of(n.bond) >= LEAST[tie])
        // Between equals the one with the most records here, so a scene gathers around somebody.
        .sort((x, y) => of(y.bond) - of(x.bond) || list[y.j]!.albums - list[x.j]!.albums || x.j - y.j)
        .slice(0, MOST[tie])
      for (const { j, bond } of best) {
        const k = Math.min(i, j) * list.length + Math.max(i, j)
        if (out.has(k)) continue
        out.set(k, { a: Math.min(i, j), b: Math.max(i, j), tie, w: Math.min(1, of(bond)) })
        if (bond.style >= LEAST.style) settled[i] = settled[j] = true
      }
    })
  pick('songs', (b) => b.songs)
  // Of those you play together, rather ones that are also alike.
  pick('plays', (b) => b.plays * (1 + 2 * b.style))
  pick('style', (b) => b.style)
  return [...out.values()].sort((x, y) => x.a - y.a || x.b - y.b)
}

/** How far apart two linked artists settle, where 1 is as close as any two may be. */
const LENGTH = 2.6
const PUSH = 9
const STEPS = 260
/** A map of thousands is seen from far off: it does with half the steps, and is there in half the time. */
const stepsFor = (n: number) => (n > 1000 ? STEPS / 2 : STEPS)

/** A square of the plane with those in it as one body, split in four: far ones push as one (Barnes and Hut). */
interface Cell {
  x: number
  y: number
  n: number
  size: number
  /** The one in it, when it is alone. */
  one: number
  kids?: Array<Cell | undefined>
}
function cellsOf(at: Point[]): Cell {
  let r = 1
  for (const p of at) r = Math.max(r, Math.abs(p.x), Math.abs(p.y))
  const root: Cell = { x: 0, y: 0, n: 0, size: 2 * r, one: -1 }
  const put = (c: Cell, i: number, cx: number, cy: number, depth: number) => {
    const p = at[i]!
    const was = c.one
    c.x = (c.x * c.n + p.x) / (c.n + 1)
    c.y = (c.y * c.n + p.y) / (c.n + 1)
    c.n++
    if (c.n === 1) return void (c.one = i)
    if (depth > 24) return // on one spot
    c.one = -1
    c.kids ??= []
    for (const j of was >= 0 ? [was, i] : [i]) {
      const q = at[j]!
      const k = (q.x > cx ? 1 : 0) + (q.y > cy ? 2 : 0)
      const kid = (c.kids[k] ??= { x: 0, y: 0, n: 0, size: c.size / 2, one: -1 })
      put(kid, j, cx + (k & 1 ? 1 : -1) * (c.size / 4), cy + (k & 2 ? 1 : -1) * (c.size / 4), depth + 1)
    }
  }
  at.forEach((_, i) => put(root, i, 0, 0, 0))
  return root
}

/** Where everyone comes to rest. `group`: the scene each is mostly in, which holds together a little. */
function settle(n: number, links: Link[], group: Array<string | undefined>): Point[] {
  const groups = [...new Set(group)]
  const seen = new Map<string | undefined, number>()
  const reach = Math.sqrt(n) * 1.6
  const at = group.map((g): Point => {
    // Each scene starts on a spot of its own on a spiral, its artists on a small one around it.
    const [i, k] = [groups.indexOf(g), seen.get(g) ?? 0]
    seen.set(g, k + 1)
    const r = reach * Math.sqrt((i + 0.5) / groups.length)
    return { x: r * Math.cos(i * 2.39996) + Math.sqrt(k) * Math.cos(k * 2.39996), y: r * Math.sin(i * 2.39996) + Math.sqrt(k) * Math.sin(k * 2.39996) }
  })
  const v = at.map((): Point => ({ x: 0, y: 0 }))
  const degree = new Array<number>(n).fill(0)
  for (const l of links) degree[l.a]!++, degree[l.b]!++
  const steps = stepsFor(n)
  for (let step = 0; step < steps; step++) {
    const heat = 0.001 ** (step / steps)
    for (const l of links) {
      const [p, q] = [at[l.a]!, at[l.b]!]
      const [dx, dy] = [q.x - p.x, q.y - p.y]
      const d = Math.hypot(dx, dy) || 0.01
      // Looser at a busy one, or its links would pull all of theirs into a knot; the less busy end moves.
      const f = ((d - LENGTH) / d) * heat * ((l.tie === 'songs' ? 1 : l.tie === 'plays' ? 0.7 : 0.5) / Math.min(degree[l.a]!, degree[l.b]!))
      const share = degree[l.a]! / (degree[l.a]! + degree[l.b]!)
      v[l.a]!.x += dx * f * (1 - share)
      v[l.a]!.y += dy * f * (1 - share)
      v[l.b]!.x -= dx * f * share
      v[l.b]!.y -= dy * f * share
    }
    const root = cellsOf(at)
    const push = (c: Cell, i: number) => {
      const [dx, dy] = [at[i]!.x - c.x, at[i]!.y - c.y]
      const d2 = dx * dx + dy * dy
      if (c.kids && c.size * c.size > 0.8 * d2) {
        for (const kid of c.kids) if (kid) push(kid, i)
        return
      }
      if (c.one === i) return
      const f = (PUSH * c.n * heat) / Math.max(1, d2) / 4
      v[i]!.x += dx * f
      v[i]!.y += dy * f
    }
    const middle = new Map<string, { x: number; y: number; n: number }>()
    group.forEach((g, i) => {
      if (!g) return
      const m = middle.get(g) ?? { x: 0, y: 0, n: 0 }
      middle.set(g, m)
      m.x += at[i]!.x
      m.y += at[i]!.y
      m.n++
    })
    for (let i = 0; i < n; i++) {
      push(root, i)
      const m = middle.get(group[i]!)
      if (m && m.n > 1) {
        v[i]!.x += (m.x / m.n - at[i]!.x) * 0.2 * heat
        v[i]!.y += (m.y / m.n - at[i]!.y) * 0.2 * heat
      }
      // To the middle, more so up and down: a screen is wide.
      v[i]!.x -= at[i]!.x * 0.045 * heat
      v[i]!.y -= at[i]!.y * 0.085 * heat
    }
    for (let i = 0; i < n; i++) {
      v[i]!.x *= 0.6
      v[i]!.y *= 0.6
      at[i]!.x += v[i]!.x
      at[i]!.y += v[i]!.y
    }
  }
  return at
}

/** No two closer than 1, each staying about where it belongs. */
function spread(points: Point[], home: Point[]) {
  for (let round = 0; round < 80; round++) {
    const cells = new Map<number, number[]>()
    const key = (x: number, y: number) => (Math.floor(x) + 4096) * 8192 + Math.floor(y) + 4096
    points.forEach((p, i) => {
      const k = key(p.x, p.y)
      const c = cells.get(k)
      if (c) c.push(i)
      else cells.set(k, [i])
    })
    let moved = 0
    points.forEach((p, i) => {
      for (let cx = -1; cx <= 1; cx++)
        for (let cy = -1; cy <= 1; cy++)
          for (const j of cells.get(key(p.x + cx, p.y + cy)) ?? []) {
            if (j <= i) continue
            const q = points[j]!
            const dx = q.x - p.x
            const dy = q.y - p.y
            const d = Math.hypot(dx, dy)
            if (d >= 1) continue
            // Two on one spot part in a direction of their own.
            const [ux, uy] = d > 1e-6 ? [dx / d, dy / d] : [Math.cos(i + j), Math.sin(i + j)]
            const by = (1 - d) / 2
            p.x -= ux * by
            p.y -= uy * by
            q.x += ux * by
            q.y += uy * by
            moved++
          }
    })
    if (!moved) return
    // Back towards home, less each round, so the last ones only part.
    const pull = 0.04 * (1 - round / 80)
    points.forEach((p, i) => {
      p.x += (home[i]!.x - p.x) * pull
      p.y += (home[i]!.y - p.y) * pull
    })
  }
}

export function atlas(library: Iterable<LibraryArtist>, taste: Pick<Taste, 'around' | 'scenesOf'>): Atlas {
  // One of a name: tags that spell it "Kuru" and "kuru" make two artists of one on the server.
  const byKey = new Map<string, LibraryArtist>()
  const count = new Map<string, number>()
  for (const a of [...library].sort((a, b) => b.albums.length - a.albums.length || (a.id < b.id ? -1 : 1))) {
    const k = keyOf(a.name)
    if (!byKey.has(k)) byKey.set(k, a)
    count.set(k, (count.get(k) ?? 0) + a.albums.length)
  }
  const list = [...byKey].map(([key, a]) => ({ key, a, albums: count.get(key)! })).sort((x, y) => (x.key < y.key ? -1 : 1))
  if (!list.length) return { artists: [], links: [], places: [], width: 1, height: 1 }
  const links = linksOf(list, taste)
  const scenes = list.map((x) => taste.scenesOf(x.key).map(([s]) => s))
  const home = settle(list.length, links, scenes.map((s) => s[0]))
  const points = home.map((p) => ({ ...p }))
  spread(points, home)

  // In the middle of its frame, the long way across.
  const ends = (of: (p: Point) => number) => points.reduce(([lo, hi], p) => [Math.min(lo, of(p)), Math.max(hi, of(p))] as [number, number], [Infinity, -Infinity] as [number, number])
  const [x, y] = [ends((p) => p.x), ends((p) => p.y)]
  const middle = { x: (x[0] + x[1]) / 2, y: (y[0] + y[1]) / 2 }
  let [width, height] = [Math.max(1, (x[1] - x[0]) / 2), Math.max(1, (y[1] - y[0]) / 2)]
  const turn = height > width
  if (turn) [width, height] = [height, width]
  for (const p of points) {
    const [dx, dy] = [p.x - middle.x, p.y - middle.y]
    p.x = turn ? dy : dx
    p.y = turn ? dx : dy
  }

  const artists = list.map(({ a, albums }, i): MapArtist => ({ id: a.id, name: a.name, ...points[i]!, scenes: scenes[i]!, albums }))
  const by = new Map<string, MapArtist[]>()
  for (const a of artists) if (a.scenes[0]) by.set(a.scenes[0], [...(by.get(a.scenes[0]) ?? []), a])
  // The one in the middle: a stray one far off doesn't drag the name away from the rest.
  const median = (l: number[]) => l.sort((a, b) => a - b)[Math.floor(l.length / 2)]!
  const places = [...by].filter(([, l]) => l.length >= MIN).map(([name, l]): Place => ({ name, size: l.length, x: median(l.map((a) => a.x)), y: median(l.map((a) => a.y)) }))
  return { artists, links, places: places.sort((a, b) => b.size - a.size || (a.name < b.name ? -1 : 1)), width, height }
}

/** Who each one is linked to, by place in `artists`. */
export function neighbours(m: Pick<Atlas, 'artists' | 'links'>): Link[][] {
  const out = m.artists.map((): Link[] => [])
  for (const l of m.links) out[l.a]!.push(l), out[l.b]!.push(l)
  for (const l of out) l.sort((a, b) => b.w - a.w)
  return out
}

/**
 * The map as something to pull at: whoever is held goes where the pointer is, those they are linked
 * to follow, theirs a little less, and let go it all swings back to its place. `d` is how far each
 * one is from there. One step of a 60th of a second; false once it is at rest.
 */
export function sway(d: Point[], v: Point[], near: Link[][], held: number | undefined): boolean {
  let moving = held !== undefined
  const force = d.map((p, i): Point => {
    if (i === held) return { x: 0, y: 0 }
    let [x, y] = [-0.02 * p.x, -0.02 * p.y]
    for (const l of near[i]!) {
      const q = d[l.a === i ? l.b : l.a]!
      const k = 0.1 / Math.sqrt(near[i]!.length)
      x += (q.x - p.x) * k
      y += (q.y - p.y) * k
    }
    return { x, y }
  })
  d.forEach((p, i) => {
    if (i === held) return
    const w = v[i]!
    w.x = (w.x + force[i]!.x) * 0.82
    w.y = (w.y + force[i]!.y) * 0.82
    p.x += w.x
    p.y += w.y
    if (Math.abs(p.x) + Math.abs(p.y) + Math.abs(w.x) + Math.abs(w.y) > 0.01) moving = true
  })
  return moving
}

/** The same map standing up, for a screen that is higher than wide. */
export const upright = (m: Atlas): Atlas => {
  const turn = <T extends Point>(p: T): T => ({ ...p, x: p.y, y: p.x })
  return { ...m, artists: m.artists.map(turn), places: m.places.map(turn), width: m.height, height: m.width }
}

/** The `n` closest to `from` that pass, itself not among them. */
export function closest(from: Point & { id: string }, all: MapArtist[], n: number, ok: (a: MapArtist) => boolean = () => true): MapArtist[] {
  return all
    .filter((a) => a.id !== from.id && ok(a))
    .map((a) => ({ a, d: Math.hypot(a.x - from.x, a.y - from.y) }))
    .sort((x, y) => x.d - y.d)
    .slice(0, n)
    .map((x) => x.a)
}

/** The next one that way, for the arrow keys: near, and not far off to the side. */
export function towards(from: Point & { id: string }, all: MapArtist[], dx: number, dy: number): MapArtist | undefined {
  let best: { a: MapArtist; d: number } | undefined
  for (const a of all) {
    const along = (a.x - from.x) * dx + (a.y - from.y) * dy
    const off = Math.abs((a.x - from.x) * dy - (a.y - from.y) * dx)
    if (a.id === from.id || along <= 0 || off > along) continue
    const d = along + off * 2
    if (!best || d < best.d) best = { a, d }
  }
  return best?.a
}

/**
 * Somewhere new: an artist not heard yet, near ones that are played a lot. A tenth of the unheard,
 * those with the most plays around them, and one of those by chance.
 */
export function somewhereNew(all: MapArtist[], playsOf: (id: string) => number, random: () => number = Math.random): MapArtist | undefined {
  const heard = all.map((a) => ({ a, plays: playsOf(a.id) })).filter((x) => x.plays > 0)
  const fresh = all.filter((a) => !playsOf(a.id))
  if (!fresh.length) return
  const ranked = fresh
    .map((a) => ({ a, w: heard.reduce((n, h) => n + Math.log2(1 + h.plays) / (1 + (h.a.x - a.x) ** 2 + (h.a.y - a.y) ** 2), 0) }))
    .sort((x, y) => y.w - x.w)
  return ranked[Math.floor(random() * Math.max(Math.min(ranked.length, 8), ranked.length / 10))]!.a
}
