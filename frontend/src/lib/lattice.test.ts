import { describe, expect, it } from 'vitest'
import { cellAt, cellFill, cellRect, cellsNear, falloff, forEachDot, inkColor, latticeOf, makeGeometry } from './lattice'
import { contrast, hex, lchOf, parseHex } from './theme'

// Four columns of 200px cards (a square cover, then text), gaps as in Library.module.css.
const g = makeGeometry({
  first: { x: 0, y: 0, w: 200, h: 272 },
  second: { x: 228, y: 0, w: 200, h: 272 },
  below: { x: 0, y: 316, w: 200, h: 272 },
  art: { x: 0, y: 0, w: 200, h: 200 },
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

  it('ink is bright on a dark page, deep on a light one, and grey stays grey', () => {
    expect(lchOf(hex(inkColor('#2a3f8f', false))).L).toBeGreaterThanOrEqual(0.71)
    expect(lchOf(hex(inkColor('#7fd88f', true))).L).toBeLessThan(0.5)
    expect(lchOf(hex(inkColor('#808080', false))).C).toBeLessThan(0.01)
  })

  it('a cell fill takes the album hue and every page text colour keeps 4.5:1 on it', () => {
    const pages = [
      { bg: '#0b0b0a', texts: ['#e8e6df', '#a3a097', '#8a877e', '#7fd88f'] },
      { bg: '#f1efe8', texts: ['#1a1a18', '#55534d', '#2f6b3a'] },
    ]
    for (const { bg, texts } of pages)
      for (const accent of ['#ff3b5c', '#4fc3f7', '#7fd88f', '#c77dff', '#f5f5f0']) {
        const fill = cellFill(accent, parseHex(bg), texts.map(parseHex))
        for (const t of texts) expect(contrast(parseHex(t), fill)).toBeGreaterThanOrEqual(4.5)
      }
    expect(lchOf(hex(cellFill('#4fc3f7', parseHex('#0b0b0a'), [parseHex('#8a877e')]))).C).toBeGreaterThan(0.04)
  })
})
