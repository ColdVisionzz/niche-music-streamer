import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bytes, parseSize, percentile, perMinute, Ring, routeOf, routeStats, userStats } from './perf.ts'

test('Ring keeps the newest items, oldest first, across wrap-around', () => {
  const r = new Ring<number>(3)
  assert.deepEqual(r.values(), [])
  r.push(1)
  r.push(2)
  assert.deepEqual(r.values(), [1, 2])
  r.push(3)
  r.push(4)
  r.push(5)
  assert.deepEqual(r.values(), [3, 4, 5])
  assert.equal(r.size, 3)
  for (let i = 6; i <= 10; i++) r.push(i)
  assert.deepEqual(r.values(), [8, 9, 10])
})

test('percentile by nearest rank', () => {
  assert.equal(percentile([], 50), null)
  assert.equal(percentile([7], 99), 7)
  const v = Array.from({ length: 100 }, (_, i) => 100 - i) // 100..1, unsorted
  assert.equal(percentile(v, 50), 50)
  assert.equal(percentile(v, 95), 95)
  assert.equal(percentile(v, 99), 99)
  assert.equal(percentile(v, 100), 100)
  assert.equal(percentile([1, 2, 3, 4], 50), 2)
})

test('routes drop their ids; stats per route with errors', () => {
  assert.equal(routeOf('PUT', '/niche/ratings/71K3ypbJ2ySf9zpPKUd2OB'), 'PUT /niche/ratings/:id')
  assert.equal(routeOf('GET', '/niche/ratings'), 'GET /niche/ratings')
  assert.equal(routeOf('DELETE', '/niche/picks/71K3ypbJ2ySf9zpPKUd2OB'), 'DELETE /niche/picks/:id')
  assert.equal(routeOf('PUT', '/niche/wishlist/0b1c/vote'), 'PUT /niche/wishlist/:id/vote')
  assert.equal(routeOf('PUT', '/niche/sends/0b1c-2'), 'PUT /niche/sends/:id')
  assert.equal(routeOf('PUT', '/niche/admin/wishlist/0b1c'), 'PUT /niche/admin/wishlist/:id')
  const recs = [
    { at: 1, route: 'GET /a', status: 200, ms: 10 },
    { at: 2, route: 'GET /a', status: 404, ms: 30 },
    { at: 3, route: 'GET /b', status: 500, ms: 5 },
  ]
  assert.deepEqual(routeStats(recs), [
    { route: 'GET /a', count: 2, p50: 10, p95: 30, errors4xx: 1, errors5xx: 0 },
    { route: 'GET /b', count: 1, p50: 5, p95: 5, errors4xx: 0, errors5xx: 1 },
  ])
  assert.equal(perMinute([{ at: 1000, route: '', status: 200, ms: 1 }, { at: 61_500, route: '', status: 200, ms: 1 }], 62_000), 1)
})

test('sizes', () => {
  assert.equal(parseSize('1GB'), 1e9)
  assert.equal(parseSize('100MB'), 1e8)
  assert.equal(parseSize('512 KiB'), 512 * 1024)
  assert.equal(parseSize('lots'), null)
  assert.equal(bytes(812_000_000), '812 MB')
  assert.equal(bytes(1_500_000_000), '1.5 GB')
  assert.equal(bytes(12), '12 B')
})

test('userStats: requests per user in the last hour, busiest first, without anonymous ones', () => {
  const now = 10_000_000
  const r = (at: number, user?: string) => ({ at, route: 'GET /niche/health', status: 200, ms: 1, user })
  const records = [r(now - 4_000_000, 'old'), r(now - 5000, 'a'), r(now - 4000, 'b'), r(now - 3000, 'b'), r(now - 2000), r(now - 1000, 'a'), r(now - 500, 'b')]
  assert.deepEqual(userStats(records, now), [
    { user: 'b', requests: 3, lastAt: now - 500 },
    { user: 'a', requests: 2, lastAt: now - 1000 },
  ])
  assert.deepEqual(userStats([], now), [])
})
