import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeAuth, needsAdmin } from './auth.ts'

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

function fakeGetUser(user: { adminRole?: boolean } | null) {
  const calls: string[] = []
  const fetchFn = (async (url: string) => {
    calls.push(url)
    return new Response(JSON.stringify({ 'subsonic-response': user ? { status: 'ok', user } : { status: 'failed', error: { code: 40 } } }))
  }) as typeof fetch
  return { calls, fetchFn }
}

test('admin: an admin passes, and the role is cached for 5 minutes', async () => {
  let now = 0
  const nd = fakeGetUser({ adminRole: true })
  const auth = makeAuth('http://nd', nd.fetchFn, () => now)
  assert.equal(await auth.admin(creds), 'ok')
  assert.equal(await auth.admin(creds), 'ok')
  assert.equal(nd.calls.length, 1)
  assert.match(nd.calls[0]!, /^http:\/\/nd\/rest\/getUser\.view\?u=me&t=tok&s=salt&.*username=me/)
  now = 5 * 60_000 + 1
  await auth.admin(creds)
  assert.equal(nd.calls.length, 2)
})

test('admin: a valid non-admin is forbidden (403), an invalid user denied (401)', async () => {
  assert.equal(await makeAuth('http://nd', fakeGetUser({ adminRole: false }).fetchFn).admin(creds), 'forbidden')
  assert.equal(await makeAuth('http://nd', fakeGetUser({}).fetchFn).admin(creds), 'forbidden')
  const bad = fakeGetUser(null)
  const auth = makeAuth('http://nd', bad.fetchFn)
  assert.equal(await auth.admin(creds), 'denied')
  assert.equal(await auth.admin(creds), 'denied')
  assert.equal(bad.calls.length, 2) // never cached
  assert.equal(await auth.admin(new URLSearchParams({ u: 'me' })), 'denied')
  assert.equal(await makeAuth('http://nd', fakeNavidrome('down').fetchFn).admin(creds), 'unavailable')
})

test('only admins change the shared files; anyone can read and sync', () => {
  for (const [method, path] of [
    ['PUT', '/niche/ratings'],
    ['PUT', '/niche/ratings/abc'],
    ['PUT', '/niche/listened/abc'],
    ['DELETE', '/niche/listened/abc'],
    ['POST', '/niche/rekey'],
    ['POST', '/niche/lastfm/refresh'],
    ['GET', '/niche/admin/status'],
    ['GET', '/niche/admin/history'],
    ['PUT', '/niche/admin/wishlist/abc'],
    ['PUT', '/niche/wishlist/abc'],
    ['PUT', '/niche/wishlist/abc/vote/x'],
  ])
    assert.equal(needsAdmin(method!, path!), true, `${method} ${path}`)
  for (const [method, path] of [
    ['GET', '/niche/ratings'],
    ['GET', '/niche/listened'],
    ['GET', '/niche/plays'],
    ['POST', '/niche/plays'],
    ['POST', '/niche/plays/import'],
    ['DELETE', '/niche/plays/import'],
    ['GET', '/niche/wishlist'],
    ['POST', '/niche/wishlist'],
    ['PUT', '/niche/wishlist/abc/vote'],
    ['DELETE', '/niche/wishlist/abc'],
    ['POST', '/niche/sends'],
    ['PUT', '/niche/sends/abc'],
    ['DELETE', '/niche/sends/abc'],
    ['PUT', '/niche/later/abc'],
    ['DELETE', '/niche/later/abc'],
    ['PUT', '/niche/handoff'],
    ['PUT', '/niche/guess'],
    ['POST', '/niche/notes'],
    ['DELETE', '/niche/notes/abc'],
    ['POST', '/niche/blends'],
    ['DELETE', '/niche/blends'],
    ['GET', '/niche/blend'],
  ])
    assert.equal(needsAdmin(method!, path!), false, `${method} ${path}`)
})

test('a removed account is asked about again at once', async () => {
  const nd = fakeNavidrome('ok')
  const check = makeAuth('http://nd', nd.fetchFn)
  await check(creds)
  check.forget('someone')
  await check(creds)
  assert.equal(nd.calls.length, 1)
  check.forget('ME')
  await check(creds)
  assert.equal(nd.calls.length, 2)
})
