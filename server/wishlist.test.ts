import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addWish, emptyWishFile, OPEN_PER_USER, resolve, view, vote, withdraw } from './wishlist.ts'

const at = '2026-12-05T12:00:00.000Z'

test('a new request is upvoted by its poster; votes change, clear and stay private', () => {
  const f = emptyWishFile()
  const { id } = addWish(f, { artist: 'Slowdive', name: 'Souvlaki', note: '  the 2005 remaster  ' }, 'ann', at)
  assert.equal(f.wishes[0]!.note, 'the 2005 remaster')
  vote(f, id, 'bob', { vote: -1 })
  vote(f, id, 'cat', { vote: 1 })
  vote(f, id, 'cat', { vote: -1 }) // a change, not a second vote
  vote(f, id, 'ann', { vote: 0 })
  const [w] = view(f, 'bob')
  assert.deepEqual([w!.up, w!.down, w!.mine], [0, 2, -1])
  assert.equal('votes' in w!, false)
  assert.throws(() => vote(f, id, 'bob', { vote: 2 }), /vote must be/)
})

test('duplicates, bad bodies, unknown ids and the per-user cap are refused', () => {
  const f = emptyWishFile()
  addWish(f, { artist: 'Slowdive', name: 'Souvlaki' }, 'ann', at)
  assert.throws(() => addWish(f, { artist: ' slowdive', name: 'SOUVLAKI ' }, 'bob', at), /already requested/)
  assert.throws(() => addWish(f, { artist: 'x' }, 'bob', at), /expected/)
  assert.throws(() => addWish(f, { artist: 'x', name: 'y', note: 5 }, 'bob', at), /note/)
  assert.throws(() => vote(f, '__proto__', 'bob', { vote: 1 }), /no such request/)
  for (let i = 1; i < OPEN_PER_USER; i++) addWish(f, { artist: 'a', name: String(i) }, 'ann', at)
  assert.throws(() => addWish(f, { artist: 'a', name: 'one more' }, 'ann', at), /open requests/)
})

test('resolving closes a request to votes and frees its slot; null reopens it', () => {
  const f = emptyWishFile()
  const { id } = addWish(f, { artist: 'Slowdive', name: 'Souvlaki' }, 'ann', at)
  resolve(f, id, 'admin', { outcome: 'added' }, at)
  assert.deepEqual(f.wishes[0]!.resolved, { outcome: 'added', by: 'admin', at })
  assert.throws(() => vote(f, id, 'bob', { vote: 1 }), /closed/)
  addWish(f, { artist: 'Slowdive', name: 'Souvlaki' }, 'bob', at) // asking again is allowed once closed
  resolve(f, id, 'admin', { outcome: null }, at)
  assert.equal(f.wishes[0]!.resolved, undefined)
  assert.throws(() => resolve(f, id, 'admin', { outcome: 'maybe' }, at), /outcome/)
})

test('only the poster withdraws a request, and only while it is open', () => {
  const f = emptyWishFile()
  const { id } = addWish(f, { artist: 'Slowdive', name: 'Souvlaki' }, 'ann', at)
  assert.throws(() => withdraw(f, id, 'bob'), /only who asked/)
  resolve(f, id, 'admin', { outcome: 'added' }, at)
  assert.throws(() => withdraw(f, id, 'ann'), /closed/)
  resolve(f, id, 'admin', { outcome: null }, at)
  withdraw(f, id, 'ann')
  assert.deepEqual(f.wishes, [])
  assert.throws(() => withdraw(f, id, 'ann'), /no such request/)
})
