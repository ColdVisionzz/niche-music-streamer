import { describe, expect, it } from 'vitest'
import { claims, lockAxis, release, rubberband } from './useSwipe'

const both = { x: true, down: true }
const any = () => true

describe('lockAxis', () => {
  it('waits out the slop, then takes the larger move', () => {
    expect(lockAxis(5, -3, both)).toBe(null)
    expect(lockAxis(-12, 4, both)).toBe('x')
    expect(lockAxis(3, 14, both)).toBe('y')
  })

  it('leaves the page every drag it does not handle', () => {
    expect(lockAxis(2, -14, both)).toBe('none') // up is a scroll
    expect(lockAxis(2, 14, { x: true, down: false })).toBe('none') // not at the top
    expect(lockAxis(14, 2, { x: false, down: true })).toBe('none')
  })
})

describe('claims', () => {
  it('cancels the scroll once the drag is ours, never once it is the page’s', () => {
    expect(claims('x', 0, -40, false)).toBe(true)
    expect(claims('y', 0, 40, true)).toBe(true)
    expect(claims('none', 0, 40, true)).toBe(false)
  })

  it('before the axis is known, only where a swipe down could start and the finger is not going up', () => {
    expect(claims(null, 1, 3, true)).toBe(true)
    expect(claims(null, 1, -3, true)).toBe(false)
    expect(claims(null, 1, 3, false)).toBe(false)
  })
})

describe('release', () => {
  it('goes through past 30% of the size, else springs back', () => {
    expect(release(-120, 0, 390, any)).toBe(-1)
    expect(release(100, 0, 390, any)).toBe(0)
    expect(release(0, 2, 390, any)).toBe(0)
  })

  it('a flick goes through short of the line, and a flick back cancels past it', () => {
    expect(release(-40, -0.8, 390, any)).toBe(-1)
    expect(release(-200, 0.8, 390, any)).toBe(0)
  })

  it('never goes where there is nothing', () => {
    expect(release(-300, -2, 390, (dir) => dir > 0)).toBe(0)
    expect(release(300, 2, 390, (dir) => dir > 0)).toBe(1)
  })
})

describe('rubberband', () => {
  it('follows less the further it goes, and never as far as the size', () => {
    expect(Math.abs(rubberband(-40, 390))).toBeLessThan(40)
    expect(rubberband(-40, 390)).toBeLessThan(0)
    expect(rubberband(10000, 390)).toBeLessThan(390)
  })
})
