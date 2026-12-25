// The equalizer's maths and settings: ten graphic bands, an optional headphone profile in Equalizer
// APO's text format (what AutoEq publishes), and the headroom that keeps a boost from clipping. The
// filters themselves run in player/analyser.ts. Pure but for the store at the end.
import { useSyncExternalStore } from 'react'

export type FilterType = 'peaking' | 'lowshelf' | 'highshelf'
export interface Filter {
  type: FilterType
  /** Hz. */
  freq: number
  /** dB. */
  gain: number
  q: number
}

/** The graphic bands' centres, an octave apart (ISO). */
export const BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const
/** The most a band adds or takes, in dB. */
export const RANGE = 12
/** Wide enough that neighbours meet without ripples; `solve` takes out what they add to each other. */
const BAND_Q = 1

export const PRESETS: Record<string, number[]> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'less bass': [-6, -5, -4, -2, 0, 0, 0, 0, 0, 0],
  warm: [2, 3, 3, 2, 1, 0, -1, -2, -2, -3],
  bright: [-1, -1, 0, 0, 0, 1, 2, 3, 4, 4],
  vocal: [-3, -2, -1, 1, 3, 4, 4, 2, 0, -1],
  loudness: [6, 4, 1, 0, -1, -1, 0, 1, 3, 5],
  // Ears lose the lows and the highs first when it is quiet, and speakers rattle in the small hours.
  'late night': [-5, -3, 0, 2, 3, 3, 2, 1, -1, -3],
  'small speakers': [-8, -3, 4, 3, 1, 0, 1, 2, 2, 1],
}

/** The preset these bands are, if they are one. */
export const presetOf = (bands: number[]) => Object.keys(PRESETS).find((name) => PRESETS[name]!.every((g, i) => g === bands[i]))

export interface Profile {
  name: string
  filters: Filter[]
}

export interface EqSettings {
  on: boolean
  /** dB, one per BANDS. */
  bands: number[]
  profile?: Profile
  /** Turn the music down by as much as the curve lifts, so it can't clip. Off keeps it as loud as it was. */
  headroom: boolean
}

const FLAT: EqSettings = { on: false, bands: PRESETS.flat!, headroom: true }

const bandFilter = (i: number, gain: number): Filter => ({ type: 'peaking', freq: BANDS[i]!, gain, q: BAND_Q })

/**
 * The bands' filters, their gains set so the sum of all ten is what each fader says at its own
 * frequency. As they are, neighbours add up: three faders at +6 would make +9 in the middle.
 */
export function bandFilters(bands: number[]): Filter[] {
  const gains = [...bands]
  // Each pass corrects a band by what is still missing there; it halves the error or better.
  for (let pass = 0; pass < 24 && bands.some(Boolean); pass++)
    for (let i = 0; i < gains.length; i++) {
      const at = gains.reduce((sum, g, j) => sum + responseOf(bandFilter(j, g), BANDS[i]!), 0)
      gains[i] = Math.max(-2 * RANGE, Math.min(2 * RANGE, gains[i]! + bands[i]! - at))
    }
  return gains.map((g, i) => bandFilter(i, g))
}

let solved: { bands: number[]; filters: Filter[] } | undefined
/** Every filter in the chain, the headphones' first. */
export function filtersOf(s: Pick<EqSettings, 'bands' | 'profile'>): Filter[] {
  if (solved?.bands !== s.bands) solved = { bands: s.bands, filters: bandFilters(s.bands) }
  return [...(s.profile?.filters ?? []), ...solved.filters]
}

/** Half of 44.1 kHz: no filter acts past it. */
const NYQUIST = 22050

/**
 * What one filter does at `f` Hz, in dB: the Audio EQ Cookbook's biquads as Web Audio runs them
 * (its shelves ignore Q, with a fixed slope of 1).
 */
export function responseOf({ type, freq, gain, q }: Filter, f: number, rate = 48000): number {
  if (!gain) return 0
  const A = 10 ** (gain / 40)
  const w0 = (2 * Math.PI * freq) / rate
  const [cos, sin] = [Math.cos(w0), Math.sin(w0)]
  let b: [number, number, number]
  let a: [number, number, number]
  if (type === 'peaking') {
    const alpha = sin / (2 * q)
    b = [1 + alpha * A, -2 * cos, 1 - alpha * A]
    a = [1 + alpha / A, -2 * cos, 1 - alpha / A]
  } else {
    const k = 2 * Math.sqrt(A) * ((sin / 2) * Math.SQRT2)
    const s = type === 'lowshelf' ? 1 : -1
    b = [A * (A + 1 - s * (A - 1) * cos + k), s * 2 * A * (A - 1 - s * (A + 1) * cos), A * (A + 1 - s * (A - 1) * cos - k)]
    a = [A + 1 + s * (A - 1) * cos + k, -s * 2 * (A - 1 + s * (A + 1) * cos), A + 1 + s * (A - 1) * cos - k]
  }
  const w = (2 * Math.PI * f) / rate
  const power = ([c0, c1, c2]: [number, number, number]) => (c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w)) ** 2 + (c1 * Math.sin(w) + c2 * Math.sin(2 * w)) ** 2
  return 10 * Math.log10(power(b) / power(a))
}

/** `n` frequencies from 20 Hz to 20 kHz, evenly spaced to the ear. */
export const sweep = (n: number) => Array.from({ length: n }, (_, i) => 20 * 1000 ** (i / (n - 1)))
const PROBE = sweep(160)

/** The whole chain's response over `freqs`, in dB. */
export const curve = (filters: Filter[], freqs: number[] = PROBE) => freqs.map((f) => filters.reduce((sum, x) => sum + responseOf(x, f), 0))

/** How far to turn down before the filters, in dB (0 or less), so the loudest boost peaks where it did. */
export const headroom = (filters: Filter[]) => Math.min(0, -Math.max(...curve(filters)))

/** The gain before the filters, in dB: none while the equalizer is off, or when it may not turn the music down. */
export const preamp = (s: EqSettings, filters = filtersOf(s)) => (s.on && s.headroom ? headroom(filters) : 0)

const TYPES: Record<string, FilterType> = { PK: 'peaking', PEQ: 'peaking', LS: 'lowshelf', LSC: 'lowshelf', LSQ: 'lowshelf', HS: 'highshelf', HSC: 'highshelf', HSQ: 'highshelf' }
const MAX_FILTERS = 24

/**
 * An Equalizer APO file: lines like "Filter 1: ON PK Fc 105 Hz Gain 5.5 dB Q 0.7". Filters that
 * are off are left out; the file's own preamp too, as `headroom` works one out for the whole
 * chain. A string is what's wrong with it.
 */
export function parseProfile(text: string, name = 'headphones'): Profile | string {
  const filters: Filter[] = []
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*Filter\s*\d*\s*:\s*ON\s+([A-Z]+)\s+(?:[\d.]+\s*dB\s+)?Fc\s+([\d.,]+)\s*Hz\s+Gain\s+([-+]?[\d.,]+)\s*dB(?:\s+Q\s+([\d.,]+))?/i.exec(line)
    if (!m) continue
    const type = TYPES[m[1]!.toUpperCase()]
    // Decimal commas: APO writes them on some systems.
    const [freq, gain, q] = [m[2], m[3], m[4] ?? '0.71'].map((x) => Number(x!.replace(',', '.'))) as [number, number, number]
    if (!type) return `this profile uses a filter the equalizer doesn't have (${m[1]})`
    if (!(freq >= 10 && freq < NYQUIST) || !(Math.abs(gain) <= 30) || !(q > 0 && q <= 30)) return `can't read the line "${line.trim()}"`
    filters.push({ type, freq, gain, q })
  }
  if (!filters.length) return /GraphicEQ/i.test(text) ? 'that is the GraphicEQ file: take the ParametricEQ one' : 'no filters found: paste the text of a ParametricEQ file'
  if (filters.length > MAX_FILTERS) return `that is ${filters.length} filters; the most is ${MAX_FILTERS}`
  return { name: name.trim().slice(0, 60) || 'headphones', filters }
}

/** Settings from storage; anything unreadable is flat and off. */
export function parseSettings(raw: string | null): EqSettings {
  try {
    const s = JSON.parse(raw ?? 'null') as Partial<EqSettings> | null
    if (!Array.isArray(s?.bands) || s.bands.length !== BANDS.length || !s.bands.every((g) => typeof g === 'number' && Math.abs(g) <= RANGE)) return FLAT
    const ok = (f: Filter) => ['peaking', 'lowshelf', 'highshelf'].includes(f?.type) && [f.freq, f.gain, f.q].every(Number.isFinite) && f.freq > 0 && f.freq < NYQUIST && f.q > 0
    const profile = s.profile && typeof s.profile.name === 'string' && Array.isArray(s.profile.filters) && s.profile.filters.length <= MAX_FILTERS && s.profile.filters.every(ok) ? s.profile : undefined
    // Settings from before there was a choice have no `headroom`: it was always on.
    return { on: s.on === true, bands: s.bands, headroom: s.headroom !== false, ...(profile && { profile }) }
  } catch {
    return FLAT
  }
}

// The settings: this device's (its speakers or headphones), so in localStorage and not on the server.
const KEY = 'niche.eq'
let settings = parseSettings(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY))
const subscribers = new Set<() => void>()
export const subscribeEq = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
export const getEq = () => settings
export const useEq = () => useSyncExternalStore(subscribeEq, getEq)
export function setEq(change: Partial<EqSettings>) {
  settings = { ...settings, ...change }
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    /* storage unavailable: kept until the reload */
  }
  subscribers.forEach((cb) => cb())
}
