import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAccounts, newAccount } from './accounts.ts'

/** A fake Navidrome: one admin "boss" with password "secret", and the calls it saw. */
function fake(users = [{ id: 'id-boss', userName: 'boss' }, { id: 'id-ann', userName: 'Ann' }]) {
  const calls: Array<{ method: string; path: string; auth: string | null; body: unknown }> = []
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const path = url.replace('http://nd', '')
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    const auth = new Headers(init.headers).get('x-nd-authorization')
    calls.push({ method: init.method ?? 'GET', path, auth, body })
    const json = (status: number, v: unknown) => new Response(JSON.stringify(v), { status })
    if (path === '/auth/login') return body.username === 'boss' && body.password === 'secret' ? json(200, { token: 'jwt' }) : json(401, { error: 'Invalid username or password' })
    if (auth !== 'Bearer jwt') return json(401, {})
    if (path === '/api/user' && init.method === 'GET') return json(200, users)
    if (path === '/api/user' && init.method === 'POST') return users.some((u) => u.userName.toLowerCase() === body.userName.toLowerCase()) ? json(400, { errors: { userName: 'ra.validation.unique' } }) : json(200, { id: 'new' })
    if (path.startsWith('/api/user/') && init.method === 'DELETE') return json(200, {})
    return json(404, {})
  }) as typeof fetch
  return { calls, accounts: createAccounts('http://nd', fetchFn) }
}

test('newAccount refuses odd names and short passwords', () => {
  assert.deepEqual(newAccount({ user: ' ann ', password: '12345678' }), { user: 'ann', password: '12345678' })
  for (const bad of [null, {}, { user: '../x', password: '12345678' }, { user: 'ann', password: 'short' }, { user: 'a'.repeat(65), password: '12345678' }])
    assert.throws(() => newAccount(bad), /username|password/)
})

test('create signs in as the admin, then posts a regular account with that token', async () => {
  const { calls, accounts } = fake()
  assert.deepEqual(await accounts.create('boss', 'secret', { user: 'bob', password: 'hunter22' }), { user: 'bob' })
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ['POST /auth/login', 'POST /api/user'])
  assert.deepEqual(calls[1]!.body, { userName: 'bob', name: 'bob', password: 'hunter22', isAdmin: false })
  assert.equal(calls[1]!.auth, 'Bearer jwt')
})

test('a wrong admin password is a 400 and goes no further', async () => {
  const { calls, accounts } = fake()
  await assert.rejects(accounts.create('boss', 'nope', { user: 'bob', password: 'hunter22' }), { status: 400, message: /password is wrong/ })
  await assert.rejects(accounts.remove('boss', 'nope', 'ann'), { status: 400 })
  assert.equal(calls.filter((c) => c.path.startsWith('/api')).length, 0)
})

test('a taken username is a 409', async () => {
  await assert.rejects(fake().accounts.create('boss', 'secret', { user: 'ANN', password: 'hunter22' }), { status: 409 })
})

test('remove finds the id without regard to case, and never removes the caller', async () => {
  const { calls, accounts } = fake()
  assert.deepEqual(await accounts.remove('boss', 'secret', 'ann'), { user: 'Ann' })
  assert.equal(calls.at(-1)!.path, '/api/user/id-ann')
  assert.equal(calls.at(-1)!.method, 'DELETE')
  await assert.rejects(accounts.remove('boss', 'secret', 'BOSS'), { status: 400, message: /own account/ })
  await assert.rejects(accounts.remove('boss', 'secret', 'ghost'), { status: 400, message: /does not exist/ })
})
