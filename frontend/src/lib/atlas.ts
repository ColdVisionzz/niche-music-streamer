// A map of the library's artists: styles are its places, those that share artists near each other,
// and every artist stands among the styles of its albums. Deterministic, so the map is the same on
// every visit and device. Pure; drawn by views/MapView.tsx.
import type { LibraryArtist } from './library'
import { artistKey, seededRng, stylesOf } from './radio'

export interface MapArtist {
  id: string
  name: string
  x: number
  y: number
  /** Its styles, what tells it apart first. */
  styles: string[]
  albums: number
}
export interface Place {
  name: string
  x: number
  y: number
  /** Artists whose first style it is. */
  size: number
}
export interface Atlas {
  artists: MapArtist[]
  places: Place[]
  /** Everything is within these of 0,0, a map wider than it is high. */
  width: number
  height: number
}

const PLACES = 60
/** A style is a place from this many artists. */
const MIN = 3
/** Tags that name no style. */
const NOISE = new Set(['other', 'unknown', 'misc', 'miscellaneous', 'various', 'genre', 'music', 'none'])
const STYLES = 5

const hash = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

interface Point {
  x: number
  y: number
}

/** The styles' own map: pulled together by the artists they share, pushed apart otherwise. */
function placeStyles(names: string[], carriers: Map<string, Set<string>>): Map<string, Point> {
  const n = names.length
  const at = names.map((_, i): Point => {
    // A spiral to start from, the most carried in the middle.
    const r = Math.sqrt(i + 0.5)
    return { x: r * Math.cos(i * 2.39996), y: r * Math.sin(i * 2.39996) }
  })
  const near = names.map((a, i) =>
    names.map((b, j) => {
      if (i === j) return 0
      const [x, y] = [carriers.get(a)!, carriers.get(b)!]
      let both = 0
      for (const id of x) if (y.has(id)) both++
      return both / Math.sqrt(x.size * y.size)
    }),
  )
  const steps = 300
  for (let step = 0; step < steps; step++) {
    const heat = 0.3 * (1 - step / steps)
    const push = at.map((): Point => ({ x: 0, y: 0 }))
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const dx = at[i]!.x - at[j]!.x
        const dy = at[i]!.y - at[j]!.y
        const d = Math.max(0.05, Math.hypot(dx, dy))
        const f = 1.2 / d - near[i]![j]! * d * 1.5
        push[i]!.x += (dx / d) * f
        push[i]!.y += (dy / d) * f
        push[j]!.x -= (dx / d) * f
        push[j]!.y -= (dy / d) * f
      }
    for (let i = 0; i < n; i++) {
      // And a little to the middle, so strangers don't drift off.
      const fx = push[i]!.x - at[i]!.x * 0.25
      const fy = push[i]!.y - at[i]!.y * 0.25
      const f = Math.max(0.001, Math.hypot(fx, fy))
      at[i]!.x += (fx / f) * Math.min(f, 1) * heat
      at[i]!.y += (fy / f) * Math.min(f, 1) * heat
    }
  }
  return new Map(names.map((s, i) => [s, at[i]!]))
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

/** `near`: how close two artists are by how they are played (coPlayAffinity), for those without a tag to go by. */
export function atlas(library: Iterable<LibraryArtist>, near: (a: string, b: string) => number = () => 0): Atlas {
  const list = [...library].sort((a, b) => (a.id < b.id ? -1 : 1))
  if (!list.length) return { artists: [], places: [], width: 1, height: 1 }
  const tags = list.map((a) => {
    const n = new Map<string, number>()
    for (const al of a.albums) for (const s of stylesOf(al)) if (!NOISE.has(s)) n.set(s, (n.get(s) ?? 0) + 1 / a.albums.length)
    return n
  })
  const carriers = new Map<string, Set<string>>()
  list.forEach((a, i) => {
    for (const s of tags[i]!.keys()) {
      const c = carriers.get(s)
      if (c) c.add(a.id)
      else carriers.set(s, new Set([a.id]))
    }
  })
  const names = [...carriers.keys()]
    .filter((s) => carriers.get(s)!.size >= MIN)
    .sort((a, b) => carriers.get(b)!.size - carriers.get(a)!.size || (a < b ? -1 : 1))
    .slice(0, PLACES)
  const styleAt = placeStyles(names, carriers)
  // "shoegaze" says more than "rock", which half of them carry.
  const worth = (s: string) => Math.log(1 + list.length / carriers.get(s)!.size)
  // Room for everyone at a distance of 1, with some to spare.
  const reach = Math.max(1, ...[...styleAt.values()].map((p) => Math.hypot(p.x, p.y)))
  const scale = (Math.sqrt(list.length) * 1.1) / reach

  const styles = tags.map((t) => [...t].sort((a, b) => b[1] * worth(b[0]) - a[1] * worth(a[0]) || (a[0] < b[0] ? -1 : 1)).map(([s]) => s))
  const placed = new Map<number, Point>()
  tags.forEach((t, i) => {
    let x = 0
    let y = 0
    let sum = 0
    for (const [s, n] of t) {
      const p = styleAt.get(s)
      if (!p) continue
      const w = (n * worth(s)) ** 2
      x += p.x * w
      y += p.y * w
      sum += w
    }
    if (sum) placed.set(i, { x: (x / sum) * scale, y: (y / sum) * scale })
  })
  const known = [...placed.keys()]
  const keys = list.map((a) => artistKey(a.name))
  const home = list.map((a, i): Point => {
    const rng = seededRng(hash(a.id))
    const [angle, r] = [rng() * 2 * Math.PI, Math.sqrt(rng())]
    let p = placed.get(i)
    if (!p) {
      const mates = known.map((j) => ({ j, w: near(keys[i]!, keys[j]!) })).filter((m) => m.w > 0.05).sort((x, y) => y.w - x.w).slice(0, 3)
      const sum = mates.reduce((n, m) => n + m.w, 0)
      if (sum) p = { x: mates.reduce((n, m) => n + placed.get(m.j)!.x * m.w, 0) / sum, y: mates.reduce((n, m) => n + placed.get(m.j)!.y * m.w, 0) / sum }
    }
    // Nothing to go by: the outskirts, or all over when nobody has a tag.
    if (!p) {
      const out = known.length ? scale * reach * (1.15 + 0.2 * r) : Math.sqrt(list.length) * r
      return { x: Math.cos(angle) * out, y: Math.sin(angle) * out }
    }
    return { x: p.x + Math.cos(angle) * r * 1.5, y: p.y + Math.sin(angle) * r * 1.5 }
  })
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

  const artists = list.map((a, i): MapArtist => ({ id: a.id, name: a.name, ...points[i]!, styles: styles[i]!.slice(0, STYLES), albums: a.albums.length }))
  const places = names.flatMap((name): Place[] => {
    const here = artists.filter((_, i) => styles[i]!.find((s) => styleAt.has(s)) === name)
    if (here.length < MIN) return []
    return [{ name, size: here.length, x: here.reduce((n, a) => n + a.x, 0) / here.length, y: here.reduce((n, a) => n + a.y, 0) / here.length }]
  })
  return { artists, places, width, height }
}

/** The same map standing up, for a screen that is higher than wide. */
export const upright = (m: Atlas): Atlas => {
  const turn = <T extends Point>(p: T): T => ({ ...p, x: p.y, y: p.x })
  return { artists: m.artists.map(turn), places: m.places.map(turn), width: m.height, height: m.width }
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
