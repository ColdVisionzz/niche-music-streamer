import { describe, expect, it } from 'vitest'
import { takeNext } from './library'

describe('takeNext', () => {
  it('takes covers in display order first, then the rest, each once', () => {
    const todo = new Set(['a', 'b', 'c', 'd'])
    const got = [takeNext(['c', 'x', 'a'], todo), takeNext(['c', 'x', 'a'], todo), takeNext([], todo), takeNext([], todo), takeNext([], todo)]
    expect(got.slice(0, 2)).toEqual(['c', 'a'])
    expect(new Set(got.slice(2, 4))).toEqual(new Set(['b', 'd']))
    expect(got[4]).toBeUndefined()
  })
})
