import { lchOf, lchToRgb } from './theme'
import { clamp } from './spring'

// The album grid's hover light: pure geometry and colour, no DOM.
// components/gridLight.ts draws it. Coordinates are CSS px relative to the grid wrapper.

type RGB = [number, number, number]
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** (1 - (d/R)²)^pow: 1 at the centre, exactly 0 from R on, with zero slope there. */
export function falloff(d: number, R: number, pow = 2) {
  if (d >= R) return 0
  const t = d / R
  return (1 - t * t) ** pow
}

/** The falloff sampled as stops for a canvas radial gradient of radius R. */
export const falloffStops = (pow: number, n = 12) => Array.from({ length: n + 1 }, (_, i) => [i / n, falloff(i / n, 1, pow)] as const)

/** The fill's strength at `t` of the radius: solid out to `1 - feather`, then a smooth edge to 0. */
export function plateau(t: number, feather: number) {
  const u = clamp((t - 1 + feather) / feather, 0, 1)
  return 1 - u * u * (3 - 2 * u)
}

/** The plateau sampled as stops for a canvas radial gradient. */
export function plateauStops(feather: number, n = 8) {
  const out: Array<readonly [number, number]> = [[0, 1]]
  for (let i = 0; i <= n; i++) {
    const t = 1 - feather + (feather * i) / n
    out.push([t, plateau(t, feather)])
  }
  return out
}

export interface Geometry {
  ox: number
  oy: number
  cardW: number
  cardH: number
  pitchX: number
  pitchY: number
  colGap: number
  rowGap: number
  cols: number
  rows: number
  count: number
  /** The cover, relative to its card. */
  art: Rect
  /** The text block, relative to its card. */
  text: Rect
}

/**
 * The grid from a few measured rects: the first card, the one beside it and the one below it
 * (null when there is none). Every card has the same size.
 */
export function makeGeometry(m: { first: Rect; second: Rect | null; below: Rect | null; art: Rect; text: Rect; colGap: number; rowGap: number; cols: number; count: number }): Geometry {
  const { first, colGap, rowGap, cols, count } = m
  return {
    ox: first.x,
    oy: first.y,
    cardW: first.w,
    cardH: first.h,
    pitchX: m.second && cols > 1 ? m.second.x - first.x : first.w + colGap,
    pitchY: m.below && count > cols ? m.below.y - first.y : first.h + rowGap,
    colGap,
    rowGap,
    cols,
    rows: Math.ceil(count / cols),
    count,
    art: m.art,
    text: m.text,
  }
}

const at = (g: Geometry, i: number) => ({ x: g.ox + (i % g.cols) * g.pitchX, y: g.oy + Math.floor(i / g.cols) * g.pitchY })

/** A card grown by half the gaps on every side: the cells tile the plane. */
export function cellRect(g: Geometry, i: number): Rect {
  const p = at(g, i)
  return { x: p.x - g.colGap / 2, y: p.y - g.rowGap / 2, w: g.pitchX, h: g.pitchY }
}

export function textRect(g: Geometry, i: number): Rect {
  const p = at(g, i)
  return { x: p.x + g.text.x, y: p.y + g.text.y, w: g.text.w, h: g.text.h }
}

export function artRect(g: Geometry, i: number): Rect {
  const p = at(g, i)
  return { x: p.x + g.art.x, y: p.y + g.art.y, w: g.art.w, h: g.art.h }
}

/** Every cell's extent, half-gaps included: where the pointer lights the grid. */
export const cellsBounds = (g: Geometry): Rect => ({ x: g.ox - g.colGap / 2, y: g.oy - g.rowGap / 2, w: g.cols * g.pitchX, h: g.rows * g.pitchY })

/** The card whose cell holds the point, or -1. */
export function cellAt(g: Geometry, x: number, y: number) {
  const c = Math.floor((x - g.ox + g.colGap / 2) / g.pitchX)
  const r = Math.floor((y - g.oy + g.rowGap / 2) / g.pitchY)
  const i = r * g.cols + c
  return c < 0 || c >= g.cols || r < 0 || i >= g.count ? -1 : i
}

/** The cards whose cells meet the circle, found from the grid's arithmetic rather than a scan. */
export function cellsNear(g: Geometry, x: number, y: number, R: number) {
  const b = cellsBounds(g)
  const c0 = Math.max(0, Math.floor((x - R - b.x) / g.pitchX))
  const c1 = Math.min(g.cols - 1, Math.floor((x + R - b.x) / g.pitchX))
  const r0 = Math.max(0, Math.floor((y - R - b.y) / g.pitchY))
  const r1 = Math.min(g.rows - 1, Math.floor((y + R - b.y) / g.pitchY))
  const out: number[] = []
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      const i = r * g.cols + c
      if (i >= g.count) continue
      const cx = b.x + c * g.pitchX
      const cy = b.y + r * g.pitchY
      const dx = x - clamp(x, cx, cx + g.pitchX)
      const dy = y - clamp(y, cy, cy + g.pitchY)
      if (dx * dx + dy * dy < R * R) out.push(i)
    }
  return out
}

export interface Lattice {
  ax: number
  ay: number
  px: number
  py: number
}

/**
 * The dot lattice, quantized to the grid: a whole number of dots per cell, about `pitch` apart,
 * starting half a step in from the cells' corner. So every column lane holds the same dots and
 * every row lane too, and a lane's middle falls between two dots.
 */
export function latticeOf(g: Geometry, pitch: number): Lattice {
  const px = g.pitchX / Math.max(1, Math.round(g.pitchX / pitch))
  const py = g.pitchY / Math.max(1, Math.round(g.pitchY / pitch))
  return { ax: g.ox - g.colGap / 2 + px / 2, ay: g.oy - g.rowGap / 2 + py / 2, px, py }
}

/**
 * Visits the lattice dots in [x0, x1) × [y0, y1). Dots sit at fixed wrapper coordinates,
 * whatever the window: the light reveals them, it never moves them.
 */
export function forEachDot(x0: number, y0: number, x1: number, y1: number, l: Lattice, cb: (x: number, y: number) => void) {
  for (let ky = Math.ceil((y0 - l.ay) / l.py); ky < Math.ceil((y1 - l.ay) / l.py); ky++)
    for (let kx = Math.ceil((x0 - l.ax) / l.px); kx < Math.ceil((x1 - l.ax) / l.px); kx++) cb(l.ax + kx * l.px, l.ay + ky * l.py)
}

/**
 * An album's accent as a bright phosphor, for the faint dots over its cover through `screen`
 * (covers look the same on any page). A near-grey accent stays grey rather than taking an invented hue.
 */
export function sheenColor(accent: string): RGB {
  const c = lchOf(accent)
  return lchToRgb({ L: Math.max(c.L, 0.72), C: c.C < 0.03 ? 0 : Math.max(c.C, 0.1), h: c.h })
}

export const rgba = ([r, g, b]: RGB, a: number) => `rgba(${r},${g},${b},${a})`
