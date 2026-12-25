import assert from 'node:assert/strict'
import { test } from 'node:test'
import { needsAdmin } from './auth.ts'
import { AHEAD, createRooms, TTL } from './rooms.ts'

const state = (over = {}) => ({ song: 's1', position: 10, playing: true, next: ['s2', 's3'], ...over })
function setup() {
  const clock = { t: 1_000_000 }
  return { clock, rooms: createRooms(() => clock.t) }
}

test('a guest hears where the host is now, not where they were when they reported', () => {
  const { clock, rooms } = setup()
  rooms.report('ann', state())
  clock.t += 2500
  const r = rooms.follow('Ann', 'bob')
  assert.deepEqual([r.song, r.position, r.playing, r.next, r.age], ['s1', 12.5, true, ['s2', 's3'], 2.5])
  assert.deepEqual(rooms.report('ann', state({ playing: false, position: 20 })).guests, ['bob'])
  clock.t += 5000
  assert.equal(rooms.follow('ann', 'bob').position, 20)
})

test("a guest's song waits until the host has queued it", () => {
  const { rooms } = setup()
  rooms.report('ann', state())
  assert.throws(() => rooms.add('ann', 'bob', { ids: ['x1'] }), /join the room first/)
  rooms.follow('ann', 'bob')
  rooms.add('ann', 'bob', { ids: ['x1'] })
  rooms.add('ann', 'bob', { ids: ['x2'] })
  assert.deepEqual(rooms.report('ann', state()).added.map((a) => [a.n, a.id, a.by]), [[1, 'x1', 'bob'], [2, 'x2', 'bob']])
  assert.deepEqual(rooms.report('ann', state({ ack: 1 })).added.map((a) => a.id), ['x2'])
  assert.deepEqual(rooms.report('ann', state({ ack: 2 })).added, [])
  for (let i = 0; i < AHEAD; i++) rooms.add('ann', 'bob', { ids: ['x'] })
  assert.throws(() => rooms.add('ann', 'bob', { ids: ['x'] }), /too many/)
})

test('rooms and guests that stop answering go, and closing ends it at once', () => {
  const { clock, rooms } = setup()
  rooms.report('ann', state())
  rooms.follow('ann', 'bob')
  clock.t += TTL - 1
  rooms.report('ann', state())
  clock.t += 2
  assert.deepEqual(rooms.list()[0]!.guests, [])
  clock.t += TTL
  assert.deepEqual(rooms.list(), [])
  assert.throws(() => rooms.follow('ann', 'bob'), /closed/)
  rooms.report('ann', state())
  rooms.close('ann')
  assert.throws(() => rooms.follow('ann', 'bob'), /closed/)
})

test('a room made again after a silence still passes on what guests add', () => {
  const { clock, rooms } = setup()
  rooms.report('ann', state())
  clock.t += TTL + 1
  rooms.report('ann', state({ ack: 5 }))
  rooms.follow('ann', 'bob')
  rooms.add('ann', 'bob', { ids: ['x1', 'x2'] })
  assert.deepEqual(rooms.report('ann', state({ ack: 5 })).added.map((a) => a.id), ['x1', 'x2'])
  assert.throws(() => rooms.add('ann', 'bob', { ids: ['ok', '../no'] }), /song id/)
  assert.deepEqual(rooms.report('ann', state({ ack: 7 })).added, [])
})

test('leaving, following yourself, and hosting while a guest', () => {
  const { rooms } = setup()
  rooms.report('ann', state())
  assert.throws(() => rooms.follow('ann', 'ann'), /your own/)
  rooms.follow('ann', 'bob')
  rooms.leave('ann', 'bob')
  assert.deepEqual(rooms.list()[0]!.guests, [])
  rooms.follow('ann', 'bob')
  rooms.report('bob', state())
  assert.deepEqual(rooms.list().find((r) => r.host === 'ann')!.guests, [])
})

test('a report is checked', () => {
  const { rooms } = setup()
  for (const bad of [null, state({ song: '../x' }), state({ position: -1 }), state({ position: 'x' }), state({ next: 'x' }), state({ next: [1] })]) assert.throws(() => rooms.report('ann', bad))
  rooms.report('ann', state({ next: Array(200).fill('x') }))
  assert.equal(rooms.list()[0]!.next.length, AHEAD)
})

test('any signed-in user may host, follow and add; nothing near those paths is opened with them', () => {
  for (const [m, p] of [['PUT', '/niche/room'], ['DELETE', '/niche/room'], ['DELETE', '/niche/room/guest'], ['POST', '/niche/room/songs']]) assert.equal(needsAdmin(m!, p!), false)
  assert.equal(needsAdmin('POST', '/niche/room'), true)
  assert.equal(needsAdmin('PUT', '/niche/rooms'), true)
})
