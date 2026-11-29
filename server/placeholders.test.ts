import assert from 'node:assert/strict'
import { test } from 'node:test'
import { coverIds, emptyPlaceholders, fetchPlaceholder, merge } from './placeholders.ts'

const reply = (body: Uint8Array | string, type: string, status = 200) => (async () => new Response(body, { status, headers: { 'content-type': type } })) as unknown as typeof fetch

test('coverIds accepts cover ids and rejects anything else', () => {
  assert.deepEqual(coverIds({ ids: ['al-abc_0123456789abcdef', 'ar-x'] }), ['al-abc_0123456789abcdef', 'ar-x'])
  for (const bad of [null, {}, { ids: 'x' }, { ids: ['__proto__'] }, { ids: ['a/b'] }, { ids: [1] }]) assert.throws(() => coverIds(bad), /expected/)
})

test('fetchPlaceholder: a small image becomes a data URI; errors, non-images and big files become empty', async () => {
  assert.equal(await fetchPlaceholder('u', reply(new Uint8Array([1, 2, 3]), 'image/webp')), 'data:image/webp;base64,AQID')
  assert.equal(await fetchPlaceholder('u', reply('{}', 'application/json')), '')
  assert.equal(await fetchPlaceholder('u', reply('x', 'image/webp', 404)), '')
  assert.equal(await fetchPlaceholder('u', reply('x', 'image/x"); background: red')), '')
  assert.equal(await fetchPlaceholder('u', reply(new Uint8Array(5000), 'image/webp')), '')
})

test('merge drops covers the library no longer has and adds the new ones', () => {
  const file = emptyPlaceholders()
  file.covers = { old: 'data:a', kept: 'data:b' }
  merge(file, ['kept', 'new'], { new: 'data:c' })
  assert.deepEqual(file.covers, { kept: 'data:b', new: 'data:c' })
})
