import { expect, test } from 'vitest'
import { keyScroll, room } from './modal'

test('a list at its end has no room left, within a pixel', () => {
  expect(room(0, 100, -1)).toBe(false)
  expect(room(0, 100, 1)).toBe(true)
  expect(room(99.5, 100, 1)).toBe(false)
  expect(room(99.5, 100, -1)).toBe(true)
  expect(room(0, 0, 1)).toBe(false)
})

test('the keys that scroll, and which way', () => {
  expect(keyScroll('PageDown', false)).toEqual({ dx: 0, dy: 1 })
  expect(keyScroll(' ', true)).toEqual({ dx: 0, dy: -1 })
  expect(keyScroll('ArrowLeft', false)).toEqual({ dx: -1, dy: 0 })
  expect(keyScroll('a', false)).toEqual({ dx: 0, dy: 0 })
})
