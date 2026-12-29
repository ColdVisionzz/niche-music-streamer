import { describe, expect, it } from 'vitest'
import { backgroundFit, blend, checkTheme, contrast, lchOf, palette, PALETTES, parseHex, seriesColors, themeFromPixels, themeVars, type Theme } from './theme'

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

  it('mid grey (#777) keeps its own lightness; the text tiers collapse into one', () => {
    const t = themeFromPixels(image([[[0x77, 0x77, 0x77], 1]]))
    expectValid(t)
    expect(Math.abs(lchOf(t.bg).L - lchOf('#777777').L)).toBeLessThan(0.01)
    expect(t.muted).toBe(t.text)
    expect(t.faint).toBe(t.text)
  })

  it('saturated yellow, pure blue: background keeps the hue and the chroma', () => {
    const yellow = themeFromPixels(image([[[255, 255, 0], 1]]))
    expectValid(yellow)
    expect(hueNear(lchOf(yellow.bg).h, 110, 20)).toBe(true)
    expect(lchOf(yellow.bg).C).toBeGreaterThan(0.85 * lchOf('#ffff00').C)
    const blue = themeFromPixels(image([[[0, 0, 255], 1]]))
    expectValid(blue)
    expect(hueNear(lchOf(blue.bg).h, 264, 15)).toBe(true)
    expect(lchOf(blue.bg).C).toBeGreaterThan(0.85 * lchOf('#0000ff').C) // only neon above C 0.3 is held back
  })

  it('a vivid blue cover gives a vivid blue page at the cover’s lightness', () => {
    const t = themeFromPixels(image([[[20, 80, 230], 0.8], [[240, 240, 240], 0.2]]))
    expectValid(t)
    const cover = lchOf('#1450e6')
    expect(Math.abs(lchOf(t.bg).L - cover.L)).toBeLessThan(0.02)
    expect(lchOf(t.bg).C).toBeGreaterThan(0.9 * cover.C)
    const fit = backgroundFit(palette(image([[[20, 80, 230], 0.8], [[240, 240, 240], 0.2]]))[0]!.lch, t)
    expect(fit.dE).toBeLessThan(0.05)
    expect(fit.chroma).toBeGreaterThan(0.85)
  })

  it('a black-and-white cover gives a neutral theme with no invented colour', () => {
    const t = themeFromPixels(image([[[10, 10, 10], 0.6], [[245, 245, 245], 0.4]]))
    expectValid(t)
    for (const token of [t.bg, t.text, t.accent, t.accentLine, t.accentSurface]) expect(lchOf(token).C).toBeLessThan(0.03)
  })

  it('a one-colour cover gets a tonal accent in its own hue', () => {
    const t = themeFromPixels(image([[[200, 40, 60], 1]]))
    expectValid(t)
    const red = lchOf('#c8283c').h
    // At 4.5:1 on a mid red the accent text is nearly white, but still a red white; the 3:1 rules keep more colour.
    expect(hueNear(lchOf(t.accent).h, red, 25)).toBe(true)
    expect(hueNear(lchOf(t.accentLine).h, red, 15)).toBe(true)
    expect(lchOf(t.accentLine).C).toBeGreaterThan(0.05)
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

  it('a small vivid detail (2% of the area) is the accent; a speck under 1% is not', () => {
    const logo = themeFromPixels(image([[[250, 250, 250], 0.98], [[220, 20, 30], 0.02]]))
    expectValid(logo)
    expect(hueNear(lchOf(logo.accent).h, 27, 20)).toBe(true)
    const speck = themeFromPixels(image([[[250, 250, 250], 0.995], [[220, 20, 30], 0.005]]))
    expectValid(speck)
    expect(hueNear(lchOf(speck.accent).h, 27, 30)).toBe(false)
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
  const c = (t: Theme, x: string) => contrast(...([t.bg, x].map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))) as [RGB, RGB]))

  it('text, muted and faint stay apart where there is room, and collapse into one where there is not', () => {
    for (const rgb of [[0, 0, 0], [255, 255, 255], [188, 184, 200], [0, 79, 15], [10, 62, 125], [119, 119, 119], [200, 120, 40]] as RGB[]) {
      const t = themeFromPixels(image([[rgb, 1]]))
      expectValid(t)
      if (t.muted === t.text) {
        expect(t.faint, `collapsed on ${rgb}`).toBe(t.text)
        continue
      }
      expect(c(t, t.text) - c(t, t.muted), `muted vs text on ${rgb}`).toBeGreaterThan(1)
      expect(c(t, t.muted) - c(t, t.faint), `faint vs muted on ${rgb}`).toBeGreaterThan(0.5)
    }
  })

  it('black and white covers have room for all three tiers', () => {
    for (const rgb of [[0, 0, 0], [255, 255, 255]] as RGB[]) expect(themeFromPixels(image([[rgb, 1]]))!.muted).not.toBe(themeFromPixels(image([[rgb, 1]]))!.text)
  })

  it('no background is rejected for its secondary tokens: every grey from black to white gets a theme', () => {
    for (let v = 0; v <= 255; v += 5) expectValid(themeFromPixels(image([[[v, v, v], 1]])))
  })
})

describe('themeFromPixels: 500 random palettes', () => {
  // About 4 s on a fast laptop and over 6 s on a small VPS, past Vitest's 5 s default.
  it('every rule holds for every theme, it always returns one, and the accent is a hue from the cover', () => {
    const r = seeded(42)
    let none = 0
    for (let k = 0; k < 500; k++) {
      const n = 1 + Math.floor(r() * 4)
      const shares = Array.from({ length: n }, () => r() + 0.05)
      const sum = shares.reduce((a, b) => a + b)
      const parts = shares.map((s): [RGB, number] => [[0, 0, 0].map(() => Math.floor(r() * 256)) as RGB, s / sum])
      const t = themeFromPixels(image(parts))
      if (!t) {
        none++
        continue
      }
      expect(checkTheme(t), JSON.stringify(parts)).toEqual([])
      // Rounding to 8 bits blurs the hue of greyish colours, so only clearly coloured accents are checked.
      const a = lchOf(t.accent)
      const hues = parts.map(([rgb]) => lchOf('#' + rgb.map((x) => x.toString(16).padStart(2, '0')).join(''))).filter((x) => x.C >= 0.03)
      if (a.C >= 0.06) expect(hues.some((x) => hueNear(a.h, x.h, 20)), `accent ${t.accent} from ${JSON.stringify(parts)}`).toBe(true)
    }
    expect(none).toBe(0)
  }, 30_000)
})

describe('seriesColors', () => {
  const lab = (h: string) => {
    const c = lchOf(h)
    return [c.L, c.C * Math.cos((c.h * Math.PI) / 180), c.C * Math.sin((c.h * Math.PI) / 180)]
  }
  const dE = (a: string, b: string) => Math.hypot(...lab(a).map((v, i) => v - lab(b)[i]!))
  const cases = [
    ['dark', '#7fd88f', '#0b0b0a'],
    ['light', '#8a3b12', '#f4efe6'],
    ['vivid', '#ffd23f', '#1d3fbf'],
    ['neutral', '#e8e6df', '#111111'],
  ] as const
  for (const [name, accent, bg] of cases)
    for (const n of [5, 10])
      it(`${name}, ${n} series: 3:1 on the background and neighbours apart`, () => {
        const colors = seriesColors(accent, bg, n)
        expect(colors).toHaveLength(n)
        for (const [i, c] of colors.entries()) {
          expect(contrast(parseHex(c), parseHex(bg))).toBeGreaterThanOrEqual(3)
          if (i) expect(dE(c, colors[i - 1]!)).toBeGreaterThanOrEqual(0.08)
        }
      })
  it('keeps the accent hue while one hue suffices', () => {
    const colors = seriesColors('#7fd88f', '#0b0b0a', 3)
    for (const c of colors) expect(Math.abs(lchOf(c).h - lchOf('#7fd88f').h)).toBeLessThan(12)
  })
  it('gives each of five series a hue of its own, the first the accent’s', () => {
    const hues = seriesColors('#7fd88f', '#0b0b0a', 5).map((c) => lchOf(c).h)
    expect(hueNear(hues[0]!, lchOf('#7fd88f').h, 12)).toBe(true)
    for (const [i, h] of hues.entries()) for (const g of hues.slice(i + 1)) expect(hueNear(h, g, 40)).toBe(false)
  })
})

describe('themeVars', () => {
  it('maps every theme key to its custom property', () => {
    const theme = themeFromPixels(image([[[40, 60, 160], 1]]))!
    const vars = themeVars(theme)
    expect(Object.keys(vars)).toHaveLength(Object.keys(theme).length)
    expect(vars['--bg']).toBe(theme.bg)
    expect(vars['--surface-2']).toBe(theme.surface2)
    expect(vars['--on-accent']).toBe(theme.onAccent)
  })
})

describe('terminal palettes', () => {
  for (const [name, t] of Object.entries(PALETTES)) it(`${name} passes the cover themes' contrast rules`, () => expectValid(t))
  it('paper is a light page; the rest are dark', () => {
    expect(lchOf(PALETTES.paper.bg).L).toBeGreaterThan(0.9)
    for (const name of ['phosphor', 'amber', 'ice', 'mono'] as const) expect(lchOf(PALETTES[name].bg).L).toBeLessThan(0.25)
  })
  it('amber and ice keep their hue in the accent', () => {
    expect(hueNear(lchOf(PALETTES.amber.accent).h, lchOf('#ffb000').h, 10)).toBe(true)
    expect(hueNear(lchOf(PALETTES.ice.accent).h, lchOf('#7fd4ff').h, 10)).toBe(true)
  })
})

describe('blend', () => {
  const { phosphor, paper } = PALETTES
  it('starts and ends on the themes themselves', () => {
    expect(blend(phosphor, paper, 0)).toEqual(phosphor)
    expect(blend(phosphor, paper, 1)).toEqual(paper)
  })
  it('moves every colour in even steps of lightness, none ahead of the others', () => {
    for (const at of [0.25, 0.5, 0.75]) {
      const mid = blend(phosphor, paper, at)
      for (const key of Object.keys(mid) as Array<keyof Theme>) {
        const [a, b] = [lchOf(phosphor[key]).L, lchOf(paper[key]).L]
        expect(lchOf(mid[key]).L).toBeCloseTo(a + (b - a) * at, 1)
      }
    }
  })
})
