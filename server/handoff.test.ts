import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emptyHandoffFile, forgetHandoff, handoffOf, report, store } from './handoff.ts'

const at = '2026-12-26T01:00:00.000Z'
const now = Date.parse(at) + 5000
const says = (device: string, over: object = {}) => report({ device: `device-${device}`, name: device, songs: ['s1', 's2'], index: 1, position: 61.23, playing: true, ...over }, at)

test('the last device to play is the one to pick up from', () => {
  const f = emptyHandoffFile()
  assert.deepEqual(handoffOf(f, 'ann', now), {})
  assert.deepEqual(store(f, 'ann', says('laptop')), {})
  store(f, 'ann', says('phone', { index: 0 }))
  const { last } = handoffOf(f, 'ann', now)
  assert.deepEqual([last!.name, last!.index, last!.position, last!.age], ['phone', 0, 61.2, 5])
  assert.deepEqual(handoffOf(f, 'bob', now), {})
  forgetHandoff(f, 'ann')
  assert.deepEqual(handoffOf(f, 'ann', now), {})
})

test('picked up elsewhere: the first device is told once, then counts again', () => {
  const f = emptyHandoffFile()
  store(f, 'ann', says('laptop'))
  store(f, 'ann', says('phone', { take: true }))
  store(f, 'ann', says('phone')) // its next reports don't forget whom to tell
  assert.deepEqual(store(f, 'ann', says('laptop')), { moved: 'phone', to: 'device-phone' })
  assert.equal(handoffOf(f, 'ann', now).last!.name, 'phone')
  assert.deepEqual(store(f, 'ann', says('laptop')), {})
  assert.equal(handoffOf(f, 'ann', now).last!.name, 'laptop')
})

test('a device closed before it heard is not stopped when someone plays on it later', () => {
  const f = emptyHandoffFile()
  store(f, 'ann', says('laptop'))
  store(f, 'ann', says('phone', { take: true }))
  assert.deepEqual(store(f, 'ann', says('laptop', { started: true })), {})
  assert.equal(handoffOf(f, 'ann', now).last!.name, 'laptop')
  assert.deepEqual(store(f, 'ann', says('phone')), {})
})

test('without a pick-up two devices leave each other alone', () => {
  const f = emptyHandoffFile()
  store(f, 'ann', says('laptop'))
  store(f, 'ann', says('phone'))
  assert.deepEqual(store(f, 'ann', says('laptop')), {})
})

test('refused: bad ids, an index outside, too much', () => {
  assert.throws(() => says('x'.repeat(80)), /invalid device/)
  assert.throws(() => says('laptop', { songs: ['../x'] }), /songs must be/)
  assert.throws(() => says('laptop', { songs: [] }), /songs must be/)
  assert.throws(() => says('laptop', { songs: Array(501).fill('s') }), /songs must be/)
  assert.throws(() => says('laptop', { index: 2 }), /index must/)
  assert.throws(() => says('laptop', { position: NaN }), /position must/)
  assert.throws(() => says('laptop', { name: ' ' }), /name must/)
  assert.throws(() => report(null, at), /invalid device/)
})
