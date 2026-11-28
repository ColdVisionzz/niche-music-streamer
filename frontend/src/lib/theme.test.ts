import { describe, expect, it } from 'vitest'
import { checkTheme, contrast, lchOf, themeFromPixels, type Theme } from './theme'

type RGB = [number, number, number]
const SIZE = 32 * 32

/** A 32×32 RGBA image: `parts` colours, each covering a share of the pixels, in order. */
function image(parts: Array<[RGB, number]>): Uint8ClampedArray {
  const px = new Uint8ClampedArray(SIZE * 4)
  let i = 0
  for (const [rgb, share] of parts)
    for (let n = Math.round(share * SIZE); n > 0 && i < SIZE; n--, i++) px.set([...rgb, 255], i * 4)
  for (; i < SIZE; i++) px.set([...parts.at(-1)![0], 255], i * 4)
  return px
}

function seeded(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

const hueNear = (h: number, target: number, tol: number) => Math.abs(((h - target + 540) % 360) - 180) <= tol

function expectValid(t: Theme | null): asserts t is Theme {
  expect(t).not.toBeNull()
  expect(checkTheme(t!)).toEqual([])
}

describe('contrast', () => {
  it('matches the WCAG reference values', () => {
    expect(contrast([255, 255, 255], [0, 0, 0])).toBeCloseTo(21, 5)
    expect(contrast([119, 119, 119], [255, 255, 255])).toBeCloseTo(4.48, 2)
  })
})

describe('themeFromPixels: synthetic covers', () => {
  it('all white: a light page with dark text', () => {
    const t = themeFromPixels(image([[[255, 255, 255], 1]]))
    expectValid(t)
    expect(lchOf(t.bg).L).toBeGreaterThan(0.9)
    expect(lchOf(t.text).L).toBeLessThan(0.4)
  })

  it('all black: a dark page with light text', () => {
    const t = themeFromPixels(image([[[0, 0, 0], 1]]))
    expectValid(t)
    expect(lchOf(t.bg).L).toBeLessThan(0.2)
    expect(lchOf(t.text).L).toBeGreaterThan(0.8)
  })

  it('mid grey (#777) is moved out of the mid band', () => {
    const t = themeFromPixels(image([[[0x77, 0x77, 0x77], 1]]))
    expectValid(t)
    const L = lchOf(t.bg).L
    expect(L <= 0.38 || L >= 0.78).toBe(true)
  })

  it('saturated yellow, pure blue: background keeps the hue, with limited chroma', () => {
    const yellow = themeFromPixels(image([[[255, 255, 0], 1]]))
    expectValid(yellow)
    expect(hueNear(lchOf(yellow.bg).h, 110, 20)).toBe(true)
    const blue = themeFromPixels(image([[[0, 0, 255], 1]]))
    expectValid(blue)
    expect(hueNear(lchOf(blue.bg).h, 264, 15)).toBe(true)
    expect(lchOf(blue.bg).C).toBeLessThanOrEqual(0.13)
  })

  it('a mostly blue cover gives a blue background', () => {
    const t = themeFromPixels(image([[[30, 60, 200], 0.7], [[240, 240, 240], 0.2], [[200, 30, 30], 0.1]]))
    expectValid(t)
    expect(hueNear(lchOf(t.bg).h, 264, 20)).toBe(true)
  })

  it('red next to green: both work as background or accent', () => {
    expectValid(themeFromPixels(image([[[220, 20, 20], 0.55], [[20, 200, 40], 0.45]])))
  })

  it('mostly white with a small red logo: white background, red accent', () => {
    const t = themeFromPixels(image([[[250, 250, 250], 0.92], [[220, 20, 30], 0.08]]))
    expectValid(t)
    expect(lchOf(t.bg).L).toBeGreaterThan(0.9)
    expect(hueNear(lchOf(t.accent).h, 27, 20)).toBe(true)
  })

  it('a speck under 3% of the area is not the accent', () => {
    const t = themeFromPixels(image([[[250, 250, 250], 0.99], [[220, 20, 30], 0.01]]))
    expectValid(t)
    expect(hueNear(lchOf(t.accent).h, 27, 30)).toBe(false)
  })

  it('a two-colour 50/50 split', () => {
    expectValid(themeFromPixels(image([[[20, 20, 120], 0.5], [[250, 200, 40], 0.5]])))
  })

  it('random noise', () => {
    const r = seeded(7)
    const px = new Uint8ClampedArray(SIZE * 4).map((_, i) => (i % 4 === 3 ? 255 : Math.floor(r() * 256)))
    expectValid(themeFromPixels(px))
  })

  it('a fully transparent image gives no theme', () => {
    expect(themeFromPixels(new Uint8ClampedArray(SIZE * 4))).toBeNull()
  })
})

describe('text tiers', () => {
  it('text, muted and faint stay apart, on dark, light and mid backgrounds', () => {
    for (const rgb of [[0, 0, 0], [255, 255, 255], [188, 184, 200], [0, 79, 15], [10, 62, 125]] as RGB[]) {
      const t = themeFromPixels(image([[rgb, 1]]))!
      const c = (x: string) => contrast(...([t.bg, x].map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))) as [RGB, RGB]))
      expect(c(t.text) - c(t.muted), `muted vs text on ${rgb}`).toBeGreaterThan(1)
      expect(c(t.muted) - c(t.faint), `faint vs muted on ${rgb}`).toBeGreaterThan(0.5)
    }
  })
})

describe('themeFromPixels: 500 random palettes', () => {
  it('every rule holds for every theme it returns, and it nearly always returns one', () => {
    const r = seeded(42)
    let none = 0
    for (let k = 0; k < 500; k++) {
      const n = 1 + Math.floor(r() * 4)
      const shares = Array.from({ length: n }, () => r() + 0.05)
      const sum = shares.reduce((a, b) => a + b)
      const parts = shares.map((s): [RGB, number] => [[0, 0, 0].map(() => Math.floor(r() * 256)) as RGB, s / sum])
      const t = themeFromPixels(image(parts))
      if (!t) none++
      else expect(checkTheme(t), JSON.stringify(parts)).toEqual([])
    }
    expect(none).toBeLessThan(10)
  })
})
