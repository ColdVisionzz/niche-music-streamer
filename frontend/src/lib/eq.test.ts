import { describe, expect, it } from 'vitest'
import { BANDS, bandFilters, curve, filtersOf, headroom, parseProfile, parseSettings, preamp, PRESETS, presetOf, responseOf } from './eq'

describe('responseOf', () => {
  it('gives a peak its whole gain at the centre and none far away', () => {
    const f = { type: 'peaking', freq: 1000, gain: 6, q: 1.41 } as const
    expect(responseOf(f, 1000)).toBeCloseTo(6, 5)
    expect(responseOf(f, 60)).toBeCloseTo(0, 1)
    expect(responseOf({ ...f, gain: -6 }, 1000)).toBeCloseTo(-6, 5)
  })
  it('gives a shelf its gain past the corner, half of it at the corner', () => {
    const low = { type: 'lowshelf', freq: 200, gain: 8, q: 1 } as const
    expect(responseOf(low, 20)).toBeCloseTo(8, 1)
    expect(responseOf(low, 200)).toBeCloseTo(4, 1)
    expect(responseOf(low, 8000)).toBeCloseTo(0, 1)
    const high = { type: 'highshelf', freq: 4000, gain: -8, q: 1 } as const
    expect(responseOf(high, 20000)).toBeCloseTo(-8, 0)
    expect(responseOf(high, 4000)).toBeCloseTo(-4, 1)
    expect(responseOf(high, 100)).toBeCloseTo(0, 1)
  })
})

describe('headroom', () => {
  it('takes off exactly the loudest boost, so nothing passes full scale', () => {
    for (const bands of Object.values(PRESETS)) {
      const filters = filtersOf({ bands })
      expect(Math.max(...curve(filters)) + headroom(filters)).toBeLessThanOrEqual(1e-9)
    }
  })
  it('leaves a flat or a cutting curve alone', () => {
    expect(headroom(filtersOf({ bands: PRESETS.flat! }))).toBeCloseTo(0)
    expect(headroom([{ type: 'peaking', freq: 500, gain: -6, q: 1 }])).toBeCloseTo(0)
  })
  it('counts filters that add up', () => {
    const f = { type: 'peaking', gain: 6, q: 1 } as const
    expect(headroom([{ ...f, freq: 500 }, { ...f, freq: 1000 }])).toBeLessThan(-6.5)
  })
})

describe('preamp', () => {
  const eq = { on: true, bands: PRESETS.bass!, headroom: true }
  it('makes room for the boosts only while the equalizer is on and may turn down', () => {
    expect(preamp(eq)).toBeLessThan(-5)
    expect(preamp({ ...eq, headroom: false })).toBe(0)
    expect(preamp({ ...eq, on: false })).toBe(0)
  })
})

describe('bandFilters', () => {
  it('makes the curve pass through every fader', () => {
    const steep = [12, 12, 12, -12, -12, 0, 6, 6, -3, 12]
    for (const bands of [...Object.values(PRESETS), steep]) curve(bandFilters(bands), [...BANDS]).forEach((g, i) => expect(Math.abs(g - bands[i]!)).toBeLessThan(0.1))
  })
})

describe('parseProfile', () => {
  const file = `Preamp: -6.2 dB
Filter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70
Filter 2: ON PK Fc 2300 Hz Gain -3.1 dB Q 1.52
Filter 3: OFF PK Fc 100 Hz Gain 9 dB Q 1
Filter 4: ON HSC Fc 10000 Hz Gain -2,5 dB Q 0,70`
  it('reads an AutoEq ParametricEQ file, filters that are on only', () => {
    expect(parseProfile(file, 'HD 600')).toEqual({
      name: 'HD 600',
      filters: [
        { type: 'lowshelf', freq: 105, gain: 5.5, q: 0.7 },
        { type: 'peaking', freq: 2300, gain: -3.1, q: 1.52 },
        { type: 'highshelf', freq: 10000, gain: -2.5, q: 0.7 },
      ],
    })
  })
  it('says what is wrong with anything else', () => {
    expect(parseProfile('hello')).toMatch(/no filters found/)
    expect(parseProfile('GraphicEQ: 20 -1; 21 -1')).toMatch(/ParametricEQ/)
    expect(parseProfile('Filter 1: ON NO Fc 50 Hz Gain 1 dB Q 1')).toMatch(/\(NO\)/)
    expect(parseProfile('Filter 1: ON PK Fc 90000 Hz Gain 1 dB Q 1')).toMatch(/can't read/)
  })
})

describe('settings', () => {
  it('reads what it wrote, and is flat and off for anything else', () => {
    const s = { on: true, bands: PRESETS.warm!, headroom: false, profile: parseProfile('Filter 1: ON PK Fc 90 Hz Gain 1 dB Q 1') }
    expect(parseSettings(JSON.stringify(s))).toEqual(s)
    for (const raw of [null, '{', '{"on":true}', '{"on":true,"bands":[1,2]}', '{"on":true,"bands":[99,0,0,0,0,0,0,0,0,0]}']) expect(parseSettings(raw)).toEqual({ on: false, bands: PRESETS.flat, headroom: true })
  })
  it('keeps turning down for settings saved before that was a choice', () => {
    const old = { on: true, bands: PRESETS.bass }
    expect(parseSettings(JSON.stringify(old)).headroom).toBe(true)
    expect(parseSettings(JSON.stringify({ ...old, headroom: false })).headroom).toBe(false)
  })
  it('knows a preset by its bands', () => {
    expect(presetOf([...PRESETS.vocal!])).toBe('vocal')
    expect(presetOf(BANDS.map(() => 1))).toBeUndefined()
  })
})
