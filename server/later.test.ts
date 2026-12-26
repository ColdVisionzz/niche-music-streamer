import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dropLater, emptyLaterFile, forgetLater, putLater, rekeyLater, SHELF_MAX, shelfOf } from './later.ts'

const lp = { artist: 'Low', name: 'Secret Name', at: '2026-12-26T01:00:00.000Z' }

test('a shelf each', () => {
  const f = emptyLaterFile()
  assert.deepEqual(shelfOf(f, 'ann').albums, {})
  putLater(f, 'ann', 'a1', lp)
  putLater(f, 'bob', 'b1', lp)
  assert.deepEqual(Object.keys(shelfOf(f, 'ann').albums), ['a1'])
  rekeyLater(f, [{ from: 'a1', to: 'a2' }])
  assert.deepEqual(Object.keys(shelfOf(f, 'ann').albums), ['a2'])
  dropLater(f, 'ann', 'a2')
  dropLater(f, 'nobody', 'a2')
  assert.deepEqual(shelfOf(f, 'ann').albums, {})
  forgetLater(f, 'bob')
  assert.deepEqual(shelfOf(f, 'bob').albums, {})
})

test('an album under a new id keeps its place', () => {
  const f = emptyLaterFile()
  putLater(f, 'ann', 'a1', lp)
  assert.equal(putLater(f, 'ann', 'a2', { ...lp, at: '2027-01-01T00:00:00.000Z' }, 'a1').at, lp.at)
  assert.deepEqual(Object.keys(shelfOf(f, 'ann').albums), ['a2'])
})

test('full at some point, but one on it can be put there again', () => {
  const f = emptyLaterFile()
  for (let i = 0; i < SHELF_MAX; i++) putLater(f, 'ann', 'a' + i, lp)
  putLater(f, 'ann', 'a3', lp)
  assert.throws(() => putLater(f, 'ann', 'more', lp), /full/)
})
