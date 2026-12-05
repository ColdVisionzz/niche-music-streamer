import { describe, expect, it } from 'vitest'
import type { AdminStatus } from '../api/niche'
import { browserPerf, formatReport, hostProblems, percentile } from './perf'

describe('percentile', () => {
  it('nearest rank', () => {
    expect(percentile([], 50)).toBeNull()
    expect(percentile([5], 95)).toBe(5)
    const v = Array.from({ length: 100 }, (_, i) => 100 - i)
    expect(percentile(v, 50)).toBe(50)
    expect(percentile(v, 95)).toBe(95)
    expect(percentile([1, 2, 3, 4], 50)).toBe(2)
  })
})

describe('browserPerf and formatReport', () => {
  const auth = 'u=me&t=0123456789abcdef&s=salty&v=1.16.1&c=niche'
  const p = browserPerf(
    [
      { name: 'play: request → playing', duration: 300 },
      { name: 'play: request → playing', duration: 100 },
      { name: 'play: ended → next playing (gap)', duration: 12 },
    ],
    [
      { name: `http://host/rest/getCoverArt?${auth}&id=1`, duration: 40, transferSize: 0 },
      { name: `http://host/rest/getCoverArt?${auth}&id=2`, duration: 80, transferSize: 5000 },
      { name: `http://host/rest/stream?${auth}&id=3`, duration: 9000, transferSize: 1 },
      { name: `http://host/rest/getAlbum?${auth}`, duration: 20, transferSize: 1 },
      { name: `http://host/niche/ratings?${auth}`, duration: 7, transferSize: 1 },
    ],
  )
  it('sorts resources by path, leaving streams out of /rest', () => {
    expect(p.clickToPlay).toEqual({ median: 100, latest: 100, count: 2 })
    expect(p.covers).toEqual({ p50: 40, p95: 80, count: 2, cached: 1, network: 1 })
    expect(p.rest.count).toBe(1)
    expect(p.niche.p50).toBe(7)
  })
  it('the report has the numbers and no URL or credential', () => {
    const text = formatReport(p, { build: 'abc123', 'user agent': 'Firefox' })
    expect(text).toContain('click to play: median 100 ms, latest 100 ms (2)')
    expect(text).toContain('covers: p50 40 ms, p95 80 ms (2; 1 cached, 1 network)')
    for (const bad of ['t=', 's=', '0123456789abcdef', 'salty', 'http']) expect(text).not.toContain(bad)
  })
  it('lists the users when given', () => {
    expect(formatReport(p, {})).not.toContain('users')
    const text = formatReport(p, {}, [{ user: 'me', requests: 12, lastSeen: '2026-11-30T18:00:00.000Z' }])
    expect(text).toContain('users (requests in the last hour, last online):\nme: 12, 2026-11-30T18:00:00.000Z')
  })
})

describe('hostProblems', () => {
  const GB = 1e9
  const healthy: AdminStatus['host'] = {
    load: [0.5, 0.4, 0.3],
    cpus: 2,
    uptime: 1000,
    cpu: { busy: 20, iowait: 1, steal: 0 },
    io: { read: 0, write: 0 },
    memory: { total: 2 * GB, available: 1 * GB, swapTotal: 1 * GB, swapFree: 1 * GB },
    temps: [],
    disk: { ok: true, value: { free: 20 * GB, total: 40 * GB } },
  }

  it('is empty for a healthy host, including one with no sensors or no swap', () => {
    expect(hostProblems(healthy)).toEqual([])
    expect(hostProblems({ ...healthy, memory: { ...healthy.memory, swapTotal: 0, swapFree: 0 }, cpu: null })).toEqual([])
  })

  it('names each problem', () => {
    const sick: AdminStatus['host'] = {
      ...healthy,
      load: [5, 1, 1],
      cpu: { busy: 90, iowait: 25, steal: 12 },
      memory: { total: 2 * GB, available: 0.1 * GB, swapTotal: 1 * GB, swapFree: 0.2 * GB },
      temps: [{ name: 'cpu', celsius: 91 }],
      disk: { ok: true, value: { free: 2 * GB, total: 40 * GB } },
    }
    expect(hostProblems(sick)).toEqual(['disk 95% full', 'memory 95% used', 'swap 80% used', '91 °C', 'CPU steal 12%', 'iowait 25%', 'load 5.0 on 2 CPUs'])
  })
})
