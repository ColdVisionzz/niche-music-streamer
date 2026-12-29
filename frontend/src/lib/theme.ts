// The app's colours follow the cover of the playing track: the colour
// covering the most area becomes the background at its own lightness and chroma, the most vivid
// other colour the accent, and every other token is moved in OKLCH lightness until it meets its
// WCAG contrast rule. When a background leaves too little room for three text tiers, they
// collapse into one and the hierarchy is carried by weight and size.

import { fade, skipUnseen } from './fade'

export interface Theme {
  bg: string
  surface: string
  surface2: string
  text: string
  muted: string
  faint: string
  lineStrong: string
  accent: string
  /** Hairline rules in the accent hue: 3:1 against bg. */
  accentLine: string
  /** A subtle accent tint for selected and hovered rows; every text tier keeps 4.5:1 on it. */
  accentSurface: string
  onAccent: string
  danger: string
}

type RGB = [number, number, number] // 0-255
type Lab = [number, number, number]
export interface LCH {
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
  // Clamped, so the last step is exactly black or white, the only colours that clear 4.5:1 on a worst-case background.
  for (let i = 0; ; i++) {
    const L = Math.min(1, Math.max(0, base.L + dir * 0.005 * i))
    const rgb = lchToRgb({ ...base, L })
    if (minContrast(rgb, against) >= target) return rgb
    if (L === (dir > 0 ? 1 : 0)) return null
  }
}

// --- clustering ---

const dist = (p: Lab, q: Lab) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
const mean = (g: Lab[]) => [0, 1, 2].map((d) => g.reduce((s, p) => s + p[d]!, 0) / g.length) as Lab

/** k-means in OKLab with farthest-point seeding (deterministic), then near-duplicate clusters merged. */
function clusters(px: Lab[], k = 6): Lab[][] {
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
    groups.forEach((g, i) => g.length && (centers[i] = mean(g)))
  }
  const out = groups.filter((g) => g.length)
  // A gradient can be split in two; join clusters that are nearly the same colour.
  for (let merged = true; merged; ) {
    merged = false
    outer: for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++)
        if (dist(mean(out[i]!), mean(out[j]!)) < 0.08) {
          out[i] = [...out[i]!, ...out.splice(j, 1)[0]!]
          merged = true
          break outer
        }
  }
  return out.sort((a, b) => b.length - a.length)
}

/**
 * The colour that stands for a cluster. A mean of noisy pixels has less chroma than the pixels
 * themselves, so: the median lightness, the chroma-weighted mean hue, and the 80th percentile of chroma.
 */
function represent(g: Lab[]): LCH {
  const at = (xs: number[], q: number) => xs.sort((a, b) => a - b)[Math.floor(q * (xs.length - 1))]!
  const a = g.reduce((s, p) => s + p[1], 0)
  const b = g.reduce((s, p) => s + p[2], 0)
  return {
    L: at(g.map((p) => p[0]), 0.5),
    C: at(g.map((p) => Math.hypot(p[1], p[2])), 0.8),
    h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360,
  }
}

export interface Swatch {
  lch: LCH
  /** Share of the opaque pixels, 0-1. */
  share: number
}

/** The cover's colours, largest area first. */
export function palette(rgba: ArrayLike<number>): Swatch[] {
  const px: Lab[] = []
  for (let i = 0; i + 3 < rgba.length; i += 4) if (rgba[i + 3]! >= 128) px.push(rgbToLab([rgba[i]!, rgba[i + 1]!, rgba[i + 2]!]))
  return px.length ? clusters(px).map((g) => ({ lch: represent(g), share: g.length / px.length })) : []
}

// --- the theme ---

/** Above this chroma a large area vibrates; only extreme neon is held back. */
const MAX_BG_CHROMA = 0.3
/** Below this a colour counts as neutral and has no hue worth using. */
const NEUTRAL = 0.03
/** Text contrast below which muted and faint can't stay apart from text: the tiers collapse into one. */
const COLLAPSE_BELOW = 7.5

const mix = (p: RGB, q: RGB, t: number) => p.map((x, i) => Math.round(x + (q[i]! - x) * t)) as RGB

/** A theme for these RGBA pixels, or null when there are none (use the default). */
export function themeFromPixels(rgba: ArrayLike<number>): Theme | null {
  const swatches = palette(rgba)
  if (!swatches.length) return null
  const main = swatches[0]!
  // Accent: the most vivid other colour, by chroma and (more gently) area. Never a hue that isn't in the cover.
  const score = (s: Swatch) => s.lch.C * Math.sqrt(s.share)
  const pick = swatches
    .slice(1)
    .filter((s) => s.share >= 0.01 && s.lch.C >= NEUTRAL && dist(toLab(s.lch), toLab(main.lch)) >= 0.1)
    .sort((x, y) => score(y) - score(x))[0]?.lch
  return themeFromColors(main.lch, pick)
}

/**
 * A theme from a background and an accent colour, each moved only as far as the contrast rules
 * need. Without an accent, the background's own hue at high chroma; a neutral one gets the text colour.
 */
export function themeFromColors(main: LCH, pick?: LCH): Theme | null {
  // Background: the largest area at its own lightness and chroma (gamut-mapped by lchToRgb).
  const b = { ...main, C: Math.min(main.C, MAX_BG_CHROMA) }
  const bg = lchToRgb(b)

  // Light or dark text, whichever contrasts more with the background. Either reaches 4.58:1.
  const light = contrast([255, 255, 255], bg) >= contrast([0, 0, 0], bg)
  const dir = light ? 1 : -1
  // Surfaces step toward the text colour, unless that would leave the text short of 4.5:1;
  // then away from it, which only adds contrast.
  const extreme: RGB = light ? [255, 255, 255] : [0, 0, 0]
  const sdir = contrast(extreme, lchToRgb({ ...b, L: b.L + dir * 0.07 })) >= 4.6 ? dir : -dir
  const surface = lchToRgb({ ...b, L: b.L + sdir * 0.035 })
  const surface2 = lchToRgb({ ...b, L: b.L + sdir * 0.07 })
  const grounds = [bg, surface, surface2]
  const tint = { C: Math.min(b.C, 0.02), h: b.h }

  const text = reach({ ...tint, L: light ? 0.96 : 0.2 }, grounds, 4.5, dir)
  if (!text) return null
  // Muted and faint sit at fixed fractions of the way from 4.5:1 to the text's own contrast,
  // so the three tiers stay apart (on the default theme: ~8 and ~5.5). Without the room for
  // that, all three are the text colour.
  const textC = minContrast(text, grounds)
  const tier = (share: number, floor: number) => (textC < COLLAPSE_BELOW ? null : reach({ ...tint, L: b.L }, grounds, Math.max(floor, 4.5 + (textC - 4.5) * share), dir))
  const muted = tier(0.3, 4.5) ?? text
  const faint = (muted === text ? null : tier(0.08, 4.6)) ?? text
  const lineStrong = reach({ ...tint, L: b.L }, [bg], 3, dir) ?? text

  const accentBase = pick ?? (b.C >= NEUTRAL ? { L: b.L, C: 0.25, h: b.h } : null)
  // Used as text too (current track, titles), so 4.5:1. lchToRgb keeps as much chroma as the
  // gamut allows at each lightness. Lighter or darker, whichever keeps more of it: on a mid
  // red page a light accent would be nearly white, a dark one stays red.
  const vivid = (target: number, against: RGB[]) =>
    accentBase &&
    [reach(accentBase, against, target, dir), reach(accentBase, against, target, -dir as 1 | -1)]
      .filter((x): x is RGB => !!x)
      .sort((x, y) => toLCH(rgbToLab(y)).C - toLCH(rgbToLab(x)).C)[0]
  const accent = vivid(4.5, grounds) ?? text
  const accentLine = vivid(3, [bg]) ?? lineStrong
  // Pure black or white: one of them always reaches 4.58:1, whatever the accent.
  const onAccent: RGB = contrast([255, 255, 255], accent) >= contrast([0, 0, 0], accent) ? [255, 255, 255] : [0, 0, 0]
  // The strongest accent tint every text tier still reads on.
  const accentSurface = [0.14, 0.1, 0.06, 0.03].map((t) => mix(bg, accent, t)).find((s) => minContrast(s, [text, muted, faint, accent]) >= 4.5) ?? bg
  // Falls back to the text colour; the UI pairs errors with an icon, not colour alone.
  const danger = reach({ L: b.L, C: 0.17, h: 27 }, grounds, 4.5, dir) ?? text

  const theme: Theme = {
    bg: hex(bg),
    surface: hex(surface),
    surface2: hex(surface2),
    text: hex(text),
    muted: hex(muted),
    faint: hex(faint),
    lineStrong: hex(lineStrong),
    accent: hex(accent),
    accentLine: hex(accentLine),
    accentSurface: hex(accentSurface),
    onAccent: hex(onAccent),
    danger: hex(danger),
  }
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
  need('accent-line', c.accentLine, [c.bg], 3)
  for (const tier of ['text', 'muted', 'faint', 'accent'] as const) need(`${tier} on accent-surface`, c[tier], [c.accentSurface], 4.5)
  return broken
}

/**
 * How closely a theme's background follows the cover's largest colour: the OKLab distance, and
 * the background's share of the cluster's chroma (null for a neutral cluster). For the debug view.
 */
export function backgroundFit(main: LCH, theme: Theme): { dE: number; chroma: number | null } {
  const bg = toLCH(rgbToLab(parseHex(theme.bg)))
  return { dE: dist(toLab(bg), toLab(main)), chroma: main.C >= NEUTRAL ? bg.C / Math.min(main.C, MAX_BG_CHROMA) : null }
}

/**
 * Colours for the series of a stacked chart: steps of the accent hue in OKLCH
 * lightness. Each is at least 3:1 against `bg`, and neighbours (in order) are at least 0.08
 * apart in OKLab. When one hue can't fit `n` steps, the hues spread around the accent's, up to 6.
 * A neutral accent stays grey while one hue suffices; more hues need some chroma. Past three
 * series spread over as many hues as pass (up to 6): five steps of one green read as one colour.
 */
export function seriesColors(accent: string, bg: string, n: number): string[] {
  const back = parseHex(bg)
  const dir = contrast([255, 255, 255], back) >= contrast([0, 0, 0], back) ? 1 : -1
  const base = lchOf(accent)
  let best: RGB[] = []
  let most = 0
  // Up to three series try one hue first; more try the most hues first.
  const tries = [1, 2, 3, 4, 5, 6]
  for (const hues of n <= 3 ? tries : tries.filter((h) => h <= n).reverse()) {
    const C = hues === 1 ? base.C : Math.max(base.C, 0.12)
    // The lightness band that clears 3:1, from the background's side to near white or black.
    const edge = reach({ L: lchOf(bg).L, C, h: base.h }, [back], 3, dir)
    const near = edge ? toLCH(rgbToLab(edge)).L : base.L
    // Not too close to black or white, where the gamut leaves too little chroma to tell hues apart.
    const [lo, hi] = dir > 0 ? [near, 0.92] : [0.3, near]
    const levels = Math.ceil(n / hues)
    const out: RGB[] = []
    for (let i = 0; i < n; i++) {
      const level = Math.floor(i / hues)
      const t = levels === 1 ? 0.5 : level / (levels - 1)
      const c = { L: dir > 0 ? hi - (hi - lo) * t : lo + (hi - lo) * t, C, h: (base.h + (i % hues) * (360 / hues)) % 360 }
      const rgb = lchToRgb(c)
      out.push(contrast(rgb, back) >= 3 ? rgb : (reach(c, [back], 3, dir) ?? rgb))
    }
    const ok = out.every((c, i) => contrast(c, back) >= 3 && (i === 0 || dist(rgbToLab(c), rgbToLab(out[i - 1]!)) >= 0.08))
    if (ok || hues > most) [best, most] = [out, hues] // none passes: the most hues
    if (ok) break
  }
  return best.map(hex)
}

/** OKLCH of a hex colour, for tests and checks. */
export const lchOf = (h: string) => toLCH(rgbToLab(parseHex(h)))

// --- browser side ---

const cache = new Map<string, Theme | null>()

/** The cover as 64×64 RGBA. Nearest-neighbour, so clusters see real cover pixels, not blends of neighbours. */
export async function coverPixels(url: string): Promise<Uint8ClampedArray | null> {
  const img = new Image()
  img.src = url
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, 0, 0, 64, 64)
  return ctx.getImageData(0, 0, 64, 64).data
}

/** Reads a cover (same origin, so the canvas is not tainted) and builds its theme. Cached per URL. */
export async function themeFromCover(url: string): Promise<Theme | null> {
  if (cache.has(url)) return cache.get(url)!
  const px = await coverPixels(url)
  const theme = px && themeFromPixels(px)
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
  accentLine: '--accent-line',
  accentSurface: '--accent-surface',
  onAccent: '--on-accent',
  danger: '--danger',
}

/** A theme as custom properties, `{'--bg': '#…', …}`: inline on the body, or on one element. */
export function themeVars(theme: Theme): Record<string, string> {
  return Object.fromEntries((Object.keys(VARS) as Array<keyof Theme>).map((key) => [VARS[key], theme[key]]))
}

// --- terminal palettes ---

const fromHex = (bg: string, accent: string) => themeFromColors(lchOf(bg), lchOf(accent))!

/**
 * The idle themes, for when nothing plays (or always, with follow-cover off). Phosphor is the
 * stylesheet's default as is; the others go through the cover builder, so they meet the same rules.
 */
export const PALETTES = {
  phosphor: {
    bg: '#0b0b0a',
    surface: '#141413',
    surface2: '#1b1b19',
    text: '#e8e6df',
    muted: '#a3a097',
    faint: '#8a877e',
    lineStrong: '#64625c',
    accent: '#7fd88f',
    accentLine: '#45724d',
    accentSurface: '#172017',
    onAccent: '#0b0b0a',
    danger: '#f08a75',
  },
  amber: fromHex('#0d0a05', '#ffb000'),
  ice: fromHex('#070b11', '#7fd4ff'),
  paper: fromHex('#f3efe4', '#b4471c'),
  mono: fromHex('#0b0b0b', '#ffffff'),
} satisfies Record<string, Theme>
export type PaletteName = keyof typeof PALETTES

function store(key: string, value?: string): string | null {
  try {
    if (value === undefined) return localStorage.getItem(key)
    localStorage.setItem(key, value)
  } catch {
    /* storage unavailable */
  }
  return null
}

export interface PaletteState {
  palette: PaletteName
  /** Off pins the palette while a track plays too. */
  followCover: boolean
}
const saved = store('niche.palette')
// Replaced, never mutated: it doubles as the useSyncExternalStore snapshot.
let idle: PaletteState = { palette: saved && Object.hasOwn(PALETTES, saved) ? (saved as PaletteName) : 'phosphor', followCover: store('niche.pinPalette') !== '1' }
/** The playing cover's theme, kept while the palette is pinned so unpinning brings it straight back. */
let cover: Theme | null = null
const listeners = new Set<() => void>()
export const paletteState = () => idle
export const subscribePalette = (cb: () => void) => (listeners.add(cb), () => void listeners.delete(cb))

/** Picks the idle palette or pins it; remembered on this device. */
export function setPalette(next: Partial<PaletteState>) {
  idle = { ...idle, ...next }
  store('niche.palette', idle.palette)
  store('niche.pinPalette', idle.followCover ? '0' : '1')
  listeners.forEach((cb) => cb())
  render()
}

/** The player's theme for the playing cover; null when nothing plays, and the idle palette shows. */
export function applyTheme(theme: Theme | null) {
  cover = theme
  render()
}

/** The colours between two themes, `at` 0 to 1 of the way, in OKLab: even steps to the eye. */
export function blend(from: Theme, to: Theme, at: number): Theme {
  return Object.fromEntries((Object.keys(VARS) as Array<keyof Theme>).map((key) => [key, mixHex(from[key], to[key], at)])) as unknown as Theme
}
export function mixHex(from: string, to: string, at: number): string {
  if (at <= 0 || from === to) return from
  if (at >= 1) return to
  const [p, q] = [rgbToLab(parseHex(from)), rgbToLab(parseHex(to))]
  return hex(labToLinear(p.map((x, i) => x + (q[i]! - x) * at) as Lab).map((x) => Math.round(toGamma(Math.min(1, Math.max(0, x))) * 255)) as RGB)
}

/** The first paint: the stored palette at once, not from the stylesheet's default. */
export function paintIdle() {
  target = PALETTES[idle.palette]
  paint(target)
}

/** What the page is on its way to, and the colours it has right now. */
let target: Theme = PALETTES.phosphor
let shown: Theme = target
const targets = new Set<(theme: Theme) => void>()
/** The theme the page has, or fades to. */
export const themeTarget = () => target
/** Called with every new theme as its fade begins: for colours worked out from it, not taken as they are. */
export const onTheme = (cb: (theme: Theme) => void) => (targets.add(cb), () => void targets.delete(cb))
const steps = new Set<(at: number) => void>()
/** Called in every frame of a fade, with how far along it is. */
export const onFade = (cb: (at: number) => void) => (steps.add(cb), () => void steps.delete(cb))

function render() {
  const next = (idle.followCover && cover) || PALETTES[idle.palette]
  if (next === target) return
  target = next
  const from = shown
  if (!document.hidden) {
    skipUnseen(new Map((['bg', 'onAccent', 'danger', 'accent', 'faint', 'muted', 'text'] as const).map((key) => [`rgb(${parseHex(from[key]).join(', ')})`, VARS[key].slice(2)])))
    const root = document.documentElement.style
    for (const [name, value] of Object.entries(themeVars(next))) root.setProperty('--next' + name.slice(1), value)
  }
  targets.forEach((cb) => cb(next))
  fade((at) => {
    paint(blend(from, next, at))
    steps.forEach((cb) => cb(at))
  })
}

/** Firefox takes the page's scrollbar from the root; the others from the body (global.css). */
const ownScrollbar = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches && !CSS.supports('selector(::-webkit-scrollbar)')

function paint(theme: Theme) {
  shown = theme
  const root = document.documentElement.style
  // On the body, not the root: Chromium restyles every element when a variable of the root's changes, whatever
  // stands between (skipUnseen). The root itself needs only its background.
  for (const [name, value] of Object.entries(themeVars(theme))) document.body.style.setProperty(name, value)
  root.backgroundColor = theme.bg
  if (ownScrollbar) root.scrollbarColor = `${theme.lineStrong} transparent`
  // Collapsed tiers: muted and faint are the text colour, so CSS carries the hierarchy by size.
  if (theme.muted === theme.text) document.documentElement.dataset.tiers = 'collapsed'
  else delete document.documentElement.dataset.tiers
  // Native scrollbars and form controls follow a light page too.
  if (lchOf(theme.bg).L > 0.6) root.setProperty('color-scheme', 'light')
  else root.removeProperty('color-scheme')
}
