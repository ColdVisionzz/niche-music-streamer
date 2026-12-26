import assert from 'node:assert/strict'
import { test } from 'node:test'
import { askBlend, blendsOf, digest, emptyBlendFile, endBlend, forgetBlends, needBlend, TOP } from './blends.ts'

const at = '2026-12-26T01:00:00.000Z'
const people = ['ann', 'bob', 'cat']

test('nothing is shared until both said yes, and either ends it', () => {
  const f = emptyBlendFile()
  askBlend(f, { with: 'Bob' }, 'ann', people, at)
  askBlend(f, { with: 'bob' }, 'ann', people, at) // asking twice is not agreeing
  assert.deepEqual([blendsOf(f, 'ann'), blendsOf(f, 'bob'), blendsOf(f, 'cat')], [[{ who: 'bob', state: 'asked', at }], [{ who: 'ann', state: 'asks', at }], []])
  assert.throws(() => needBlend(f, 'ann', 'bob'), /no blend/)
  askBlend(f, { with: 'ann' }, 'bob', people, at)
  assert.equal(blendsOf(f, 'ann')[0]!.state, 'on')
  needBlend(f, 'ann', 'bob')
  needBlend(f, 'bob', 'Ann')
  assert.throws(() => needBlend(f, 'cat', 'bob'), /no blend/)
  endBlend(f, 'bob', 'ann')
  assert.throws(() => needBlend(f, 'ann', 'bob'), /no blend/)
  assert.deepEqual(blendsOf(f, 'ann'), [])
})

test('refused: strangers, yourself, no name; a removed account takes its blends along', () => {
  const f = emptyBlendFile()
  for (const x of [{ with: 'zed' }, { with: 'ann' }, {}, null]) assert.throws(() => askBlend(f, x, 'ann', people, at))
  askBlend(f, { with: 'bob' }, 'ann', people, at)
  askBlend(f, { with: 'cat' }, 'bob', people, at)
  forgetBlends(f, 'ann')
  assert.deepEqual(f.pairs.map((p) => p.with), ['cat'])
})

test('the digest counts the last half year, or everything when that is little, and says no times', () => {
  const now = 2e9
  const row = (track: string, uts: number) => ({ uts, artist: 'A', album: 'B', track })
  const old = row('old', now - 400 * 86400)
  assert.deepEqual(digest([row('x', now - 5), row('x', now - 9), old], now), [['A', 'B', 'x', 2], ['A', 'B', 'old', 1]])
  const many = Array.from({ length: TOP + 50 }, (_, i) => row(`t${i}`, now - i))
  const d = digest([...many, old], now)
  assert.equal(d.length, TOP)
  assert.equal(d.some(([, , t]) => t === 'old'), false)
})
