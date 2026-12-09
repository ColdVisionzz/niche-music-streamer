// User Timing marks for the performance baseline. They cost next to nothing,
// so they are always on. See them in the DevTools Performance panel, or run nichePerf() in
// the console for a table of every measure with its median.

import type { AdminStatus } from '../api/niche'

export function mark(name: string) {
  performance.mark(name)
}

/** Measures from the latest `start` mark to now. Does nothing if `start` was never marked. */
export function measure(name: string, start: string) {
  try {
    performance.measure(name, start)
  } catch {
    /* start mark missing */
  }
}

function report() {
  const byName = new Map<string, number[]>()
  for (const m of performance.getEntriesByType('measure')) byName.set(m.name, [...(byName.get(m.name) ?? []), m.duration])
  const rows = [...byName].map(([name, ds]) => {
    const sorted = [...ds].sort((a, b) => a - b)
    return { name, count: ds.length, median: Math.round(sorted[Math.floor((sorted.length - 1) / 2)]!), last: Math.round(ds.at(-1)!) }
  })
  console.table(rows)
}
if (typeof window !== 'undefined') {
  ;(window as unknown as { nichePerf: () => void }).nichePerf = report
  // The default buffer of 250 resource entries fills with covers in seconds; the admin tab reads them.
  performance.setResourceTimingBufferSize?.(3000)
}

/** Start time of the latest `name` mark, or -1. */
export function lastMark(name: string) {
  return performance.getEntriesByName(name, 'mark').at(-1)?.startTime ?? -1
}

// --- the admin perf tab's browser section ---

/** The p-th percentile (0-100) by nearest rank, or null for no values. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!
}

export interface BrowserPerf {
  clickToPlay: { median: number | null; latest: number | null; count: number }
  gap: { median: number | null; latest: number | null; count: number }
  covers: { p50: number | null; p95: number | null; count: number; cached: number; network: number }
  rest: { p50: number | null; p95: number | null; count: number }
  niche: { p50: number | null; p95: number | null; count: number }
}

type Resource = Pick<PerformanceResourceTiming, 'name' | 'duration' | 'transferSize'>

/** Summarises the app's measures and resource timings. Only paths are looked at, never query strings. */
export function browserPerf(measures: Array<Pick<PerformanceEntry, 'name' | 'duration'>>, resources: Resource[]): BrowserPerf {
  const durations = (name: string) => measures.filter((m) => m.name === name).map((m) => m.duration)
  const summary = (ds: number[]) => ({ median: percentile(ds, 50), latest: ds.at(-1) ?? null, count: ds.length })
  const path = (url: string) => {
    try {
      return new URL(url, 'http://x').pathname
    } catch {
      return ''
    }
  }
  const covers = resources.filter((r) => path(r.name).startsWith('/rest/getCoverArt'))
  const rest = resources.filter((r) => path(r.name).startsWith('/rest/') && !/^\/rest\/(getCoverArt|stream)/.test(path(r.name)))
  const niche = resources.filter((r) => path(r.name).startsWith('/niche/'))
  const spread = (rs: Resource[]) => ({ p50: percentile(rs.map((r) => r.duration), 50), p95: percentile(rs.map((r) => r.duration), 95), count: rs.length })
  return {
    clickToPlay: summary(durations('play: request → playing')),
    gap: summary(durations('play: ended → next playing (gap)')),
    // transferSize 0: served from the service worker's cache or the browser cache, not the network.
    covers: { ...spread(covers), cached: covers.filter((r) => r.transferSize === 0).length, network: covers.filter((r) => r.transferSize > 0).length },
    rest: spread(rest),
    niche: spread(niche),
  }
}

/**
 * What looks wrong with the host, worst first; empty when healthy. Thresholds are the usual
 * rules of thumb for a small VPS: steal means the provider oversells the CPU, iowait a slow disk.
 */
export function hostProblems(host: AdminStatus['host']): string[] {
  const out: string[] = []
  const { memory: m, cpu, disk } = host
  const pct = (x: number) => `${Math.round(x)}%`
  if (disk.ok && disk.value.free / disk.value.total < 0.1) out.push(`disk ${pct(100 - (100 * disk.value.free) / disk.value.total)} full`)
  if (m.total && 1 - m.available / m.total >= 0.9) out.push(`memory ${pct(100 * (1 - m.available / m.total))} used`)
  if (m.swapTotal && 1 - m.swapFree / m.swapTotal >= 0.5) out.push(`swap ${pct(100 * (1 - m.swapFree / m.swapTotal))} used`)
  const hottest = Math.max(-Infinity, ...host.temps.map((t) => t.celsius))
  if (hottest >= 85) out.push(`${Math.round(hottest)} °C`)
  if (cpu && cpu.steal >= 10) out.push(`CPU steal ${pct(cpu.steal)}`)
  if (cpu && cpu.iowait >= 20) out.push(`iowait ${pct(cpu.iowait)}`)
  if (host.load[0]! > 2 * host.cpus) out.push(`load ${host.load[0]!.toFixed(1)} on ${host.cpus} CPUs`)
  return out
}

const msText = (v: number | null) => (v === null ? '–' : `${Math.round(v)} ms`)

/** A plain-text report for bug reports. Numbers and labels only: no URLs, no credentials. */
export function formatReport(p: BrowserPerf, info: Record<string, string>, users: AdminStatus['users'] = []): string {
  const lines = [
    'niche music streamer · perf report',
    ...Object.entries(info).map(([k, v]) => `${k}: ${v}`),
    '',
    `click to play: median ${msText(p.clickToPlay.median)}, latest ${msText(p.clickToPlay.latest)} (${p.clickToPlay.count})`,
    `track gap: median ${msText(p.gap.median)}, latest ${msText(p.gap.latest)} (${p.gap.count})`,
    `covers: p50 ${msText(p.covers.p50)}, p95 ${msText(p.covers.p95)} (${p.covers.count}; ${p.covers.cached} cached, ${p.covers.network} network)`,
    `/rest: p50 ${msText(p.rest.p50)}, p95 ${msText(p.rest.p95)} (${p.rest.count})`,
    `/niche: p50 ${msText(p.niche.p50)}, p95 ${msText(p.niche.p95)} (${p.niche.count})`,
    ...(users.length ? ['', 'users (requests in the last hour, last online):', ...users.map((u) => `${u.user}: ${u.requests}, ${u.lastSeen}`)] : []),
  ]
  // Belt and braces: drop anything that looks like a URL or a query string.
  return lines.map((l) => l.replace(/https?:\/\/\S+/g, '<url>').replace(/\?\S*=\S*/g, '')).join('\n')
}
