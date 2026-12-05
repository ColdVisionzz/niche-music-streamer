import { describe, expect, it } from 'vitest'
import { blob, REACH, toPath, type BlobInput } from './blob'

function inside(pts: Array<[number, number]>, x: number, y: number) {
  let hit = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!
    const [xj, yj] = pts[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

function seeded(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

// A card: a square cover, 12px, then three lines of text (Library.module.css).
const card = (w: number) => ({ w, h: w + 72, cx: 300, cy: 300 })

describe('blob', () => {
  const rand = seeded(7)
  const cases: BlobInput[] = []
  for (const w of [176, 220, 260, 300])
    for (let n = 0; n < 100; n++) {
      const c = card(w)
      // Pointer anywhere from the card's centre to well past its edge.
      cases.push({ ...c, t: rand() * 1e6, px: c.cx + (rand() - 0.5) * c.w * 2, py: c.cy + (rand() - 0.5) * c.h * 2, vx: 0, vy: 0, pop: 1 })
    }

  it('at rest, always covers the whole card, so its text sits on the album colour', () => {
    for (const b of cases) {
      const pts = blob(b)
      const l = b.cx - b.w / 2
      const t = b.cy - b.h / 2
      for (const [fx, fy] of [[0, 0], [1, 0], [0, 1], [1, 1], [0, 0.85], [1, 0.85], [0.5, 1]] as const)
        expect(inside(pts, l + fx * b.w, t + fy * b.h), `w=${b.w} at ${fx},${fy}`).toBe(true)
    }
  })

  it('never reaches past the gaps, even moving fast', () => {
    for (const b of cases) {
      const pts = blob({ ...b, vx: 30, vy: -20, pop: 1.1 })
      const l = b.cx - b.w / 2
      const t = b.cy - b.h / 2
      for (const [x, y] of pts) {
        expect(y).toBeGreaterThanOrEqual(t - REACH.top - 1e-9)
        expect(y).toBeLessThanOrEqual(t + b.h + REACH.bottom + 1e-9)
        const side = y >= t + b.w ? REACH.text : REACH.side
        expect(x).toBeGreaterThanOrEqual(l - side - 1e-9)
        expect(x).toBeLessThanOrEqual(l + b.w + side + 1e-9)
      }
    }
  })

  it('bulges toward the pointer', () => {
    const c = card(220)
    const right = (px: number) => Math.max(...blob({ ...c, t: 0, px, py: c.cy, vx: 0, vy: 0, pop: 1 }).map(([x]) => x))
    expect(right(c.cx + 200)).toBeGreaterThan(right(c.cx) + 8)
  })

  it('makes a closed path', () => {
    expect(toPath([[0, 0], [1, 2]])).toBe('M0.0 0.0L1.0 2.0Z')
  })
})
