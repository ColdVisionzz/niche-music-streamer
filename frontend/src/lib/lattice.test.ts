import { describe, expect, it } from 'vitest'
import { cellAt, cellRect, cellsNear, crossRows, falloff, forEachDot, gapStops, latticeOf, makeGeometry, mixOklab, plateau, sheenColor, textRect } from './lattice'
import { hex, lchOf } from './theme'

// Four columns of 200px cards (a square cover, then text), gaps as in Library.module.css.
const g = makeGeometry({
  first: { x: 0, y: 0, w: 200, h: 272 },
  second: { x: 228, y: 0, w: 200, h: 272 },
  below: { x: 0, y: 316, w: 200, h: 272 },
  art: { x: 0, y: 0, w: 200, h: 200 },
  text: { x: 0, y: 212, w: 200, h: 60 },
  colGap: 28,
  rowGap: 44,
  cols: 4,
  count: 10,
})

describe('lattice', () => {
  it('falloff is 1 at the centre and exactly 0 from the radius on', () => {
    expect(falloff(0, 200)).toBe(1)
    expect(falloff(200, 200)).toBe(0)
    expect(falloff(250, 200, 1.5)).toBe(0)
    expect(falloff(199.9, 200)).toBeLessThan(1e-5)
  })

  it('cells tile the plane', () => {
    const a = cellRect(g, 0)
    const b = cellRect(g, 1)
    const c = cellRect(g, 4)
    expect(a.x + a.w).toBe(b.x)
    expect(a.y + a.h).toBe(c.y)
    expect(cellAt(g, 213, 100)).toBe(0) // left half of the column gap
    expect(cellAt(g, 215, 100)).toBe(1)
    expect(cellAt(g, -20, 100)).toBe(-1)
    expect(cellAt(g, 700, 700)).toBe(-1) // past the last card
  })

  it('lights every album around a gutter crossing, the hovered one alone mid-cover from afar', () => {
    expect(cellsNear(g, 214, 294, 60).sort()).toEqual([0, 1, 4, 5])
    expect(cellsNear(g, 100, 100, 80)).toEqual([0])
  })

  it('dots stay put wherever the window is, with the same dots in every lane', () => {
    const l = latticeOf(g, 9)
    const dots = (x0: number, y0: number, x1: number, y1: number) => {
      const out: string[] = []
      forEachDot(x0, y0, x1, y1, l, (x, y) => out.push(`${x.toFixed(3)},${y.toFixed(3)}`))
      return out
    }
    const inner = dots(300, 300, 340, 340)
    expect(dots(250, 250, 400, 400).filter((d) => inner.includes(d))).toEqual(inner)
    const lane = (c: number) => dots(c * 228 + 200, 0, c * 228 + 228, 1).length
    expect([lane(0), lane(1), lane(2)]).toEqual([lane(0), lane(0), lane(0)])
  })

  it('the sheen is a bright phosphor of the accent, and grey stays grey', () => {
    expect(lchOf(hex(sheenColor('#2a3f8f'))).L).toBeGreaterThanOrEqual(0.71)
    expect(lchOf(hex(sheenColor('#808080'))).C).toBeLessThan(0.01)
  })

  it('the fill is solid to its plateau, then falls smoothly to exactly 0 at the edge', () => {
    expect(plateau(0, 0.22)).toBe(1)
    expect(plateau(0.78, 0.22)).toBe(1)
    expect(plateau(0.89, 0.22)).toBeCloseTo(0.5)
    expect(plateau(1, 0.22)).toBe(0)
    expect(plateau(1.5, 0.22)).toBe(0)
  })

  it("a card's text block sits at the same place in every card", () => {
    expect(textRect(g, 5)).toEqual({ x: 228, y: 528, w: 200, h: 60 })
  })

  it('mixes in OKLab: exact at the ends and even in lightness, where sRGB would bunch toward one end', () => {
    expect(mixOklab([138, 206, 0], [0, 103, 211], 0)).toEqual([138, 206, 0])
    expect(mixOklab([138, 206, 0], [0, 103, 211], 1)).toEqual([0, 103, 211])
    expect(lchOf(hex(mixOklab([0, 0, 0], [255, 255, 255], 0.5))).L).toBeCloseTo(0.5, 2)
    expect(lchOf(hex(mixOklab([138, 206, 0], [0, 103, 211], 0.5))).L).toBeCloseTo((lchOf('#8ace00').L + lchOf('#0067d3').L) / 2, 2)
  })

  it('a gap blends from one cell to the next, or fades into a missing one', () => {
    const lime = { rgb: [138, 206, 0] as [number, number, number], a: 1 }
    const stops = gapStops(lime, null)
    expect(stops.map(([t, rgb, a]) => [t, hex(rgb), a])).toEqual([0, 0.25, 0.5, 0.75, 1].map((t) => [t, '#8ace00', 1 - t]))
    expect(gapStops(lime, { rgb: [0, 103, 211], a: 1 })[2]![1]).toEqual(mixOklab([138, 206, 0], [0, 103, 211], 0.5))
  })

  it('a gap crossing is the four corner colours, blended to match the gaps along its edges', () => {
    const t = (rgb: [number, number, number]) => ({ rgb, a: 1 })
    const [a, b, c] = [t([255, 0, 0]), t([0, 0, 255]), t([0, 255, 0])]
    const rows = crossRows([a, b, c, null], 400)
    const near = (got: Array<[number, number[], number]>, want: Array<[number, number[], number]>) =>
      got.forEach(([at, rgb, alpha], i) => {
        expect(at).toBe(want[i]![0])
        rgb.forEach((v, k) => expect(Math.abs(v - want[i]![1][k]!)).toBeLessThanOrEqual(2))
        expect(alpha).toBeCloseTo(want[i]![2], 1)
      })
    near(rows[0]!, gapStops(a, b)) // the top edge is the gap above's blend
    near(rows[399]!, gapStops(c, null)) // the bottom edge the one below's, fading to nothing
    expect(rows[200]![0]![1]).toEqual(gapStops(a, c)[2]![1]) // halfway down, the left edge is the left gap's
  })
})
