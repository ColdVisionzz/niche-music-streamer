import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeAuth } from './auth.ts'

const creds = new URLSearchParams({ u: 'me', t: 'tok', s: 'salt', v: '1.16.1', c: 'niche' })

function fakeNavidrome(status: 'ok' | 'failed' | 'down') {
  const calls: string[] = []
  const fetchFn = (async (url: string) => {
    calls.push(url)
    if (status === 'down') throw new TypeError('fetch failed')
    return new Response(JSON.stringify({ 'subsonic-response': { status } }))
  }) as typeof fetch
  return { calls, fetchFn }
}

test('valid credentials pass and are cached for 5 minutes', async () => {
  let now = 0
  const nd = fakeNavidrome('ok')
  const check = makeAuth('http://nd', nd.fetchFn, () => now)
  assert.equal(await check(creds), 'ok')
  assert.equal(await check(creds), 'ok')
  assert.equal(nd.calls.length, 1)
  assert.match(nd.calls[0]!, /^http:\/\/nd\/rest\/ping\.view\?u=me&t=tok&s=salt&/)
  now = 5 * 60_000 + 1
  assert.equal(await check(creds), 'ok')
  assert.equal(nd.calls.length, 2)
})

test('rejected credentials are denied and never cached', async () => {
  const nd = fakeNavidrome('failed')
  const check = makeAuth('http://nd', nd.fetchFn)
  assert.equal(await check(creds), 'denied')
  assert.equal(await check(creds), 'denied')
  assert.equal(nd.calls.length, 2)
})

test('missing credentials are denied without asking Navidrome', async () => {
  const nd = fakeNavidrome('ok')
  const check = makeAuth('http://nd', nd.fetchFn)
  assert.equal(await check(new URLSearchParams({ u: 'me', t: 'tok' })), 'denied')
  assert.equal(nd.calls.length, 0)
})

test('Navidrome down is reported as unavailable, not as bad credentials', async () => {
  const check = makeAuth('http://nd', fakeNavidrome('down').fetchFn)
  assert.equal(await check(creds), 'unavailable')
})
