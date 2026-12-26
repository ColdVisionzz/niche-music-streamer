import { describe, expect, it } from 'vitest'
import { makeLoop, parseLoop, parseSpeed, wraps } from './loop'

describe('loop', () => {
  it('parses two times', () => {
    expect(parseLoop('1:10 1:40')).toEqual([70, 100])
    expect(parseLoop('70-1:40.5')).toEqual([70, 100.5])
    expect(parseLoop('0:05 to 0:09')).toEqual([5, 9])
    expect(parseLoop('off')).toBe('off')
    expect(parseLoop('1:10')).toBeNull()
    expect(parseLoop('')).toBeNull()
  })
  it('stays clear of the song’s end, and has some length', () => {
    expect(makeLoop('s', 170, 200, 180)).toEqual({ songId: 's', a: 170, b: 179.5 })
    expect(makeLoop('s', 20, 10, 180)).toMatch(/at least/)
    expect(makeLoop('s', 179, 200, 180)).toMatch(/at least/)
  })
  it('goes back at its end, but lets go of a listener who went past it', () => {
    const l = { songId: 's', a: 10, b: 20 }
    expect([19.9, 20, 21, 25].map((t) => wraps(l, t))).toEqual([false, true, true, false])
    expect(wraps({ ...l, b: null }, 20)).toBe(false)
  })
})

describe('speed', () => {
  it('parses a factor or a percentage, with tape', () => {
    expect(parseSpeed('1.25')).toEqual({ rate: 1.25, tape: false })
    expect(parseSpeed('80% tape')).toEqual({ rate: 0.8, tape: true })
    expect(parseSpeed('.9x')).toEqual({ rate: 0.9, tape: false })
    expect(parseSpeed('normal')).toEqual({ rate: 1, tape: false })
    expect(parseSpeed('3')).toBeNull()
    expect(parseSpeed('fast')).toBeNull()
  })
})
