import { expect, it } from 'vitest'
import { pathOf } from './hash'

it('splits and decodes the path, without the query', () => {
  expect(pathOf('')).toEqual([])
  expect(pathOf('#/albums?genre=shoegaze')).toEqual(['albums'])
  expect(pathOf('#/join/a%20b%2Fc')).toEqual(['join', 'a b/c'])
})
it('keeps a part it cannot decode, instead of throwing', () => {
  expect(pathOf('#/album/%')).toEqual(['album', '%'])
  expect(pathOf('#/album/%E0%A4%A')).toEqual(['album', '%E0%A4%A'])
})
