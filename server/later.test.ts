import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dropLater, emptyLaterFile, forgetLater, putAt, putLater, rekeyLater, SHELF_MAX, shelfOf } from './later.ts'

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

test('one already there keeps its date; one put back can bring its own', () => {
  const f = emptyLaterFile()
  putLater(f, 'ann', 'a1', lp)
  assert.equal(putLater(f, 'ann', 'a1', { ...lp, at: '2027-01-01T00:00:00.000Z' }).at, lp.at)
  // The admin's rekey was first: the follow-up finds it under its new id.
  assert.equal(putLater(f, 'ann', 'a1', { ...lp, at: '2027-01-01T00:00:00.000Z' }, 'a0').at, lp.at)
  const now = Date.parse('2026-12-26T02:00:00.000Z')
  assert.equal(putAt(lp.at, now), lp.at)
  for (const bad of [undefined, 5, 'x', '2999-01-01']) assert.equal(putAt(bad, now), '2026-12-26T02:00:00.000Z')
})

test('full at some point, but one on it can be put there again', () => {
  const f = emptyLaterFile()
  for (let i = 0; i < SHELF_MAX; i++) putLater(f, 'ann', 'a' + i, lp)
  putLater(f, 'ann', 'a3', lp)
  assert.throws(() => putLater(f, 'ann', 'more', lp), /full/)
})
