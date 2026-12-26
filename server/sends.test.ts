import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addSend, answer, emptySendFile, forgetSends, KEPT, putAway, rekeySends, sendsOf, WAITING } from './sends.ts'

const at = '2026-12-26T01:00:00.000Z'
const people = ['ann', 'bob', 'cat']
const album = { to: 'bob', albumId: 'al1', artist: 'Slowdive', name: 'Souvlaki', year: 1993 }

test('each side sees its own, by the name of the other; nobody else sees it', () => {
  const f = emptySendFile()
  addSend(f, { ...album, to: 'Bob', note: '  side b  ', song: { id: 's4', title: 'Alison' } }, 'ann', people, at)
  const [got] = sendsOf(f, 'bob')
  assert.deepEqual([got!.who, got!.mine, got!.note, got!.song?.title], ['ann', false, 'side b', 'Alison'])
  assert.deepEqual(sendsOf(f, 'ann').map((s) => [s.who, s.mine]), [['bob', true]])
  assert.deepEqual(sendsOf(f, 'cat'), [])
  assert.throws(() => answer(f, got!.id, 'cat', { heard: true }, at), /no longer here/)
  assert.throws(() => putAway(f, got!.id, 'cat'), /no longer here/)
  assert.throws(() => answer(f, got!.id, 'ann', { heard: true }, at), /only who got it/)
})

test('refused: strangers, yourself, bad fields, the same twice, and too many waiting', () => {
  const f = emptySendFile()
  assert.throws(() => addSend(f, { ...album, to: 'zed' }, 'ann', people, at), /nobody here/)
  assert.throws(() => addSend(f, { ...album, to: 'ann' }, 'ann', people, at), /that is you/)
  assert.throws(() => addSend(f, { ...album, albumId: '../x' }, 'ann', people, at), /invalid album id/)
  assert.throws(() => addSend(f, { ...album, song: { id: 's1' } }, 'ann', people, at), /song must be/)
  assert.throws(() => addSend(f, { ...album, song: null }, 'ann', people, at), /song must be/)
  assert.throws(() => addSend(f, { ...album, note: 'x'.repeat(281) }, 'ann', people, at), /note must be/)
  addSend(f, album, 'ann', people, at)
  assert.throws(() => addSend(f, album, 'ann', people, at), /already has this one/)
  addSend(f, { ...album, song: { id: 's1', title: 'Alison' } }, 'ann', people, at) // a song of it is another thing
  addSend(f, album, 'cat', people, at) // and so is the same from someone else
  for (let i = 2; i < WAITING; i++) addSend(f, { ...album, albumId: `x${i}` }, 'ann', people, at)
  assert.throws(() => addSend(f, { ...album, albumId: 'more' }, 'ann', people, at), /to hear first/)
})

test('heard once, answered, and an answer brings it back to a sender who put it away', () => {
  const f = emptySendFile()
  const { id } = addSend(f, album, 'ann', people, at)
  answer(f, id, 'bob', { heard: true }, at)
  answer(f, id, 'bob', { heard: true }, '2027-01-01T00:00:00.000Z')
  assert.equal(sendsOf(f, 'ann')[0]!.heard, at)
  putAway(f, id, 'ann')
  assert.deepEqual(sendsOf(f, 'ann'), [])
  answer(f, id, 'bob', { reply: ' this one ' }, at)
  assert.equal(sendsOf(f, 'ann')[0]!.reply, 'this one')
  assert.throws(() => answer(f, id, 'bob', {}, at), /expected/)
  putAway(f, id, 'bob')
  assert.equal(sendsOf(f, 'ann').length, 1)
  putAway(f, id, 'ann')
  assert.equal(f.sends.length, 0)
})

test('a sender can take an unheard one back; one put away unheard is not told on', () => {
  const f = emptySendFile()
  putAway(f, addSend(f, album, 'ann', people, at).id, 'ann')
  assert.equal(f.sends.length, 0)
  putAway(f, addSend(f, album, 'ann', people, at).id, 'bob')
  assert.deepEqual(sendsOf(f, 'bob'), [])
  const [mine] = sendsOf(f, 'ann')
  assert.equal(mine!.heard, undefined)
  assert.equal('away' in mine!, false)
})

test('the oldest make room, and a removed account takes its own along', () => {
  const f = emptySendFile()
  for (let i = 0; i < KEPT + 5; i++) answer(f, addSend(f, { ...album, albumId: `a${i}` }, 'ann', people, at).id, 'bob', { heard: true }, at)
  addSend(f, { ...album, to: 'cat' }, 'bob', people, at)
  assert.equal(sendsOf(f, 'bob').filter((s) => !s.mine).length, KEPT)
  assert.equal(sendsOf(f, 'bob').at(-1)!.albumId, 'a5')
  forgetSends(f, 'ann')
  assert.deepEqual(f.sends.map((s) => s.from), ['bob'])
})

test('what was sent follows an album to its new id', () => {
  const f = emptySendFile()
  addSend(f, album, 'ann', people, at)
  rekeySends(f, [{ from: 'al1', to: 'new1' }, { from: 'al1x', to: 5 }, null])
  assert.equal(f.sends[0]!.albumId, 'new1')
  rekeySends(f, [{ from: 'new1', to: '../x' }])
  assert.equal(f.sends[0]!.albumId, 'new1')
})
