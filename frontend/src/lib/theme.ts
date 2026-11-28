// The app's colours follow the cover of the playing track: the colour covering
// the most area becomes the background, the strongest other colour the accent, and every
// token is then moved in OKLCH lightness until it meets its WCAG contrast rule.

export interface Theme {
  bg: string
  surface: string
  surface2: string
  text: string
  muted: string
  faint: string
  lineStrong: string
  accent: string
  onAccent: string
  danger: string
}

type RGB = [number, number, number] // 0-255
type Lab = [number, number, number]
interface LCH {
  L: number
  C: number
  h: number // degrees
}

// --- colour spaces (OKLab: https://bottosson.github.io/posts/oklab/) ---

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

export function rgbToLab([r8, g8, b8]: RGB): Lab {
  const [r, g, b] = [r8, g8, b8].map((c) => toLinear(c / 255)) as RGB
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/** Linear sRGB, unclamped (out of gamut when any channel leaves 0-1). */
function labToLinear([L, a, b]: Lab): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

const toLCH = ([L, a, b]: Lab): LCH => ({ L, C: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 })
const toLab = ({ L, C, h }: LCH): Lab => [L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180)]
const inGamut = (c: RGB) => c.every((x) => x >= -1e-4 && x <= 1 + 1e-4)

/** sRGB (0-255, rounded: what is actually rendered). Out-of-gamut colours lose chroma, keeping L and hue. */
export function lchToRgb(c: LCH): RGB {
  const L = Math.min(1, Math.max(0, c.L))
  let lo = 0
  let hi = c.C
  if (!inGamut(labToLinear(toLab({ ...c, L })))) {
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2
      if (inGamut(labToLinear(toLab({ L, C: mid, h: c.h })))) lo = mid
      else hi = mid
    }
  } else lo = c.C
  return labToLinear(toLab({ L, C: lo, h: c.h })).map((x) => Math.round(toGamma(Math.min(1, Math.max(0, x))) * 255)) as RGB
}

export const hex = (c: RGB) => '#' + c.map((x) => x.toString(16).padStart(2, '0')).join('')
export const parseHex = (s: string): RGB => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as RGB

// --- WCAG 2.x contrast ---

const luminance = (c: RGB) => {
  const [r, g, b] = c.map((x) => toLinear(x / 255)) as RGB
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number]
  return (x + 0.05) / (y + 0.05)
}
const minContrast = (c: RGB, against: RGB[]) => Math.min(...against.map((x) => contrast(c, x)))

/**
 * Move `base` in lightness, from its own L toward `dir` (+1 lighter, -1 darker), and return the
 * first colour whose contrast against every colour in `against` reaches `target`.
 * a linear scan in 0.005 steps (at most 200), which is plenty for a few tokens.
 */
function reach(base: LCH, against: RGB[], target: number, dir: 1 | -1): RGB | null {
  for (let L = base.L; L >= 0 && L <= 1; L += dir * 0.005) {
    const rgb = lchToRgb({ ...base, L })
    if (minContrast(rgb, against) >= target) return rgb
  }
  return null
}

// --- clustering ---

const dist = (p: Lab, q: Lab) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])

/** k-means in OKLab with farthest-point seeding (deterministic), then near-duplicate clusters merged. */
function clusters(px: Lab[], k = 6): Array<{ c: Lab; n: number }> {
  const centers: Lab[] = [px[0]!]
  while (centers.length < k) {
    let far = px[0]!
    let best = -1
    for (const p of px) {
      const d = Math.min(...centers.map((c) => dist(p, c)))
      if (d > best) (best = d), (far = p)
    }
    if (best < 0.02) break
    centers.push(far)
  }
  let groups: Lab[][] = []
  for (let iter = 0; iter < 10; iter++) {
    groups = centers.map(() => [])
    for (const p of px) {
      let bi = 0
      centers.forEach((c, i) => dist(p, c) < dist(p, centers[bi]!) && (bi = i))
      groups[bi]!.push(p)
    }
    groups.forEach((g, i) => {
      if (g.length) centers[i] = [0, 1, 2].map((d) => g.reduce((s, p) => s + p[d]!, 0) / g.length) as Lab
    })
  }
  let out = centers.map((c, i) => ({ c, n: groups[i]!.length })).filter((x) => x.n > 0)
  // A gradient can be split in two; join clusters that are nearly the same colour.
  for (let merged = true; merged; ) {
    merged = false
    outer: for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++)
        if (dist(out[i]!.c, out[j]!.c) < 0.08) {
          const [a, b] = [out[i]!, out[j]!]
          const n = a.n + b.n
          out[i] = { c: [0, 1, 2].map((d) => (a.c[d]! * a.n + b.c[d]! * b.n) / n) as Lab, n }
          out.splice(j, 1)
          merged = true
          break outer
        }
  }
  return out.sort((a, b) => b.n - a.n)
}

// --- the theme ---

const BAND: [number, number] = [0.38, 0.78] // background L that leaves no room for muted text
const MAX_BG_CHROMA = 0.12

/** A theme for these RGBA pixels, or null when no theme passes every rule (use the default). */
export function themeFromPixels(rgba: ArrayLike<number>): Theme | null {
  const px: Lab[] = []
  for (let i = 0; i + 3 < rgba.length; i += 4) if (rgba[i + 3]! >= 128) px.push(rgbToLab([rgba[i]!, rgba[i + 1]!, rgba[i + 2]!]))
  if (!px.length) return null
  const groups = clusters(px)
  const main = groups[0]!

  // Background: the largest area, moved out of the mid-lightness band, chroma limited.
  const b = toLCH(main.c)
  if (b.L > BAND[0] && b.L < BAND[1]) b.L = b.L < (BAND[0] + BAND[1]) / 2 ? BAND[0] - 0.01 : BAND[1] + 0.01
  b.C = Math.min(b.C, MAX_BG_CHROMA)
  const bg = lchToRgb(b)

  // Light or dark text, whichever contrasts more with the background.
  const light = contrast([255, 255, 255], bg) >= contrast([0, 0, 0], bg)
  const dir = light ? 1 : -1
  const surface = lchToRgb({ ...b, L: b.L + dir * 0.035 })
  const surface2 = lchToRgb({ ...b, L: b.L + dir * 0.07 })
  const grounds = [bg, surface, surface2]
  const tint = { C: Math.min(b.C, 0.02), h: b.h }

  const text = reach({ ...tint, L: light ? 0.96 : 0.2 }, grounds, 4.5, dir)
  if (!text) return null
  // Muted and faint sit at fixed fractions of the way from 4.5:1 to the text's own contrast,
  // so the three tiers stay apart on any background (on the default theme: ~8 and ~5.5).
  const textC = minContrast(text, grounds)
  const muted = reach({ ...tint, L: b.L }, grounds, 4.5 + (textC - 4.5) * 0.3, dir)
  const faint = reach({ ...tint, L: b.L }, grounds, Math.max(4.6, 4.5 + (textC - 4.5) * 0.08), dir)
  const lineStrong = reach({ ...tint, L: b.L }, [bg], 3, dir)

  // Accent: the most saturated other colour that is clearly different and not a speck.
  const candidates = groups.slice(1).filter((g) => g.n / px.length >= 0.03 && dist(g.c, main.c) > 0.15)
  const pick = candidates.map((g) => toLCH(g.c)).sort((x, y) => y.C - x.C)[0]
  const accentBase = pick ?? (b.C > 0.03 ? { L: b.L, C: 0.12, h: (b.h + 180) % 360 } : null)
  // Used as text too (current track, links), so 4.5:1. If no lightness works, the text colour.
  const accent = (accentBase && reach(accentBase, grounds, 4.5, dir)) ?? text
  const onAccent = [lchToRgb({ L: 0.15, C: 0, h: 0 }), lchToRgb({ L: 0.99, C: 0, h: 0 })].sort((x, y) => contrast(y, accent) - contrast(x, accent))[0]!
  const danger = reach({ L: b.L, C: 0.17, h: 27 }, grounds, 4.5, dir)

  if (!muted || !faint || !lineStrong || !danger) return null
  const theme: Theme = { bg: hex(bg), surface: hex(surface), surface2: hex(surface2), text: hex(text), muted: hex(muted), faint: hex(faint), lineStrong: hex(lineStrong), accent: hex(accent), onAccent: hex(onAccent), danger: hex(danger) }
  // Last resort: check every rule again on what will actually be rendered.
  const broken = checkTheme(theme)
  if (broken.length) {
    if (import.meta.env?.DEV) console.warn('cover theme rejected:', broken)
    return null
  }
  return theme
}

/** Every readability rule the theme must meet. Returns the broken ones (empty when all hold). */
export function checkTheme(t: Theme): string[] {
  const c = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, parseHex(v)])) as Record<keyof Theme, RGB>
  const broken: string[] = []
  const need = (name: string, fg: RGB, bgs: RGB[], ratio: number) => minContrast(fg, bgs) >= ratio || broken.push(`${name} < ${ratio}:1`)
  const grounds = [c.bg, c.surface, c.surface2]
  need('text', c.text, grounds, 4.5)
  need('muted', c.muted, grounds, 4.5)
  need('faint', c.faint, grounds, 4.5)
  need('accent (as text)', c.accent, grounds, 4.5)
  need('line-strong', c.lineStrong, [c.bg], 3)
  need('on-accent', c.onAccent, [c.accent], 4.5)
  need('danger', c.danger, [c.bg], 3)
  const b = toLCH(rgbToLab(c.bg))
  if (b.L > BAND[0] + 0.005 && b.L < BAND[1] - 0.005) broken.push(`bg L ${b.L.toFixed(3)} inside the mid band`)
  if (b.C > MAX_BG_CHROMA + 0.01) broken.push(`bg chroma ${b.C.toFixed(3)}`)
  return broken
}

/** OKLCH of a hex colour, for tests and checks. */
export const lchOf = (h: string) => toLCH(rgbToLab(parseHex(h)))

// --- browser side ---

const cache = new Map<string, Theme | null>()

/** Reads a cover (same origin, so the canvas is not tainted) and builds its theme. Cached per URL. */
export async function themeFromCover(url: string): Promise<Theme | null> {
  if (cache.has(url)) return cache.get(url)!
  const img = new Image()
  img.src = url
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 32
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, 32, 32)
  const theme = themeFromPixels(ctx.getImageData(0, 0, 32, 32).data)
  cache.set(url, theme)
  return theme
}

const VARS: Record<keyof Theme, string> = {
  bg: '--bg',
  surface: '--surface',
  surface2: '--surface-2',
  text: '--text',
  muted: '--muted',
  faint: '--faint',
  lineStrong: '--line-strong',
  accent: '--accent',
  onAccent: '--on-accent',
  danger: '--danger',
}

/** Apply a theme as custom properties on :root; null restores the stylesheet's default theme. */
export function applyTheme(theme: Theme | null) {
  const root = document.documentElement.style
  for (const [key, name] of Object.entries(VARS) as Array<[keyof Theme, string]>) {
    if (theme) root.setProperty(name, theme[key])
    else root.removeProperty(name)
  }
  // Native scrollbars and form controls follow a light page too.
  if (theme && lchOf(theme.bg).L > 0.6) root.setProperty('color-scheme', 'light')
  else root.removeProperty('color-scheme')
}
