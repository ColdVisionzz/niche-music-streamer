import { describe, expect, it } from 'vitest'
import { decide, HOLD } from './useLongPress'

describe('decide', () => {
  it('waits, then fires once held long enough', () => {
    expect(decide(100, 0, 0)).toBe('wait')
    expect(decide(HOLD, 3, -4)).toBe('fire')
  })

  it('lets go of a finger that moved past 10 px, however long it held', () => {
    expect(decide(100, 8, 6)).toBe('wait') // exactly 10 px
    expect(decide(100, 0, 11)).toBe('cancel')
    expect(decide(HOLD * 2, -9, 9)).toBe('cancel')
  })
})
