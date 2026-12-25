// The admin perf tab's data. Sources: this process and `os` (host values,
// since a container sees the host's load and memory), a ring buffer of the requests the logger
// already times, Navidrome's ping and Prometheus endpoint on the internal network, its scan
// status, and file sizes. No Docker socket: it would make the sidecar root-equivalent.
// Every source has a 2 s timeout; a failed one shows as unavailable with a reason.
import { cpus, freemem, loadavg, totalmem, uptime } from 'node:os'
import { readdir, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { createHostMeter, type HostReading } from './host.ts'
import { perMinute, Ring, routeOf, routeStats, userStats, type RequestRecord } from './perf.ts'
import { JsonFile } from './store.ts'

/** Error text without URLs or query strings, the same rule as the request log. */
export const redact = (msg: string) =>
  msg
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\?\S*/g, '?…')
    .replace(/\b(api_key|t|s|u|p)=\S+/gi, '$1=…')

type Source<T> = { ok: true; value: T } | { ok: false; reason: string }

export async function within<T>(ms: number, work: () => Promise<T>): Promise<Source<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const value = await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${ms / 1000} s`)), ms)
      }),
    ])
    return { ok: true, value }
  } catch (err) {
    return { ok: false, reason: redact((err as Error).message || 'failed') }
  } finally {
    clearTimeout(timer)
  }
}

/** The metrics we show, from Prometheus text. Only the ones that exist end up in the result. */
export function parseMetrics(text: string): Record<string, number | string> {
  const out: Record<string, number | string> = {}
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue
    const m = line.match(/^([a-zA-Z_:][\w:]*)(\{[^}]*\})?\s+(\S+)/)
    if (!m) continue
    const [, name, labels = '', raw] = m
    const v = Number(raw)
    if (name === 'navidrome_info') out.version = labels.match(/version="([^"]*)"/)?.[1] ?? ''
    else if (name === 'db_model_totals') {
      const model = labels.match(/model="([^"]*)"/)?.[1]
      if (model) out[`db.${model}`] = v
    } else if (name === 'media_scan_last') out.lastScan = v
    else if (['process_start_time_seconds', 'process_resident_memory_bytes', 'go_goroutines', 'go_memstats_heap_alloc_bytes', 'process_open_fds'].includes(name!)) out[name!] = v
  }
  return out
}

async function dirSize(dir: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0
  let files = 0
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue
    files++
    bytes += (await stat(join(e.parentPath, e.name))).size
  }
  return { bytes, files }
}

export interface Sample {
  at: number
  rss: number
  loopP99: number
  load1: number
  pingMs: number | null
  rpm: number
  /** Host CPU busy %, null on the first sample. */
  cpu: number | null
  /** Host memory in use (total minus available), bytes. */
  memUsed: number | null
  /** Hottest sensor, °C; null when the host reports none (most VPSes). */
  temp: number | null
}

export function createAdmin(opts: {
  navidrome: string
  dataDir: string
  imageCacheDir: string
  imageCacheLimit: number | null
  fetchFn?: typeof fetch
}) {
  const fetchFn = opts.fetchFn ?? fetch
  const RESOLUTION = 20 // ms
  const loop = monitorEventLoopDelay({ resolution: RESOLUTION })
  loop.enable()
  const requests = new Ring<RequestRecord>(5000)
  const samples = new Ring<Sample>(360) // one hour at one sample per 10 s
  const measureHost = createHostMeter()
  let host: HostReading = { at: 0, cpu: null, io: null, memory: null, temps: [] }
  let imageCache: { at: number; value: Awaited<ReturnType<typeof dirSize>> } | undefined

  // When each user was last online: user -> unix ms. Updated in memory on every
  // request, written to seen.json at most once a minute by the sampler, so it survives a restart.
  // Only users the sidecar has seen: it has no user list of its own. Shown to admins, never logged.
  const seenFile = new JsonFile<{ users: Record<string, string> }>(join(opts.dataDir, 'seen.json'), () => ({ users: {} }))
  const lastSeen = new Map<string, number>()
  let seenDirty = false
  let seenSavedAt = 0
  void seenFile.read().then(
    (f) => {
      for (const [user, at] of Object.entries(f.users ?? {})) if (!lastSeen.has(user) && Date.parse(at)) lastSeen.set(user, Date.parse(at))
    },
    (err: Error) => console.error('seen.json: cannot read it:', err.message),
  )
  function saveSeen() {
    if (!seenDirty || Date.now() - seenSavedAt < 60_000) return
    seenDirty = false
    seenSavedAt = Date.now()
    // Merged into the file, so users only on disk (not yet read, or edited by hand) stay.
    void seenFile
      .update((f) => {
        f.users ??= {}
        for (const [user, at] of lastSeen) f.users[user] = new Date(at).toISOString()
      })
      .catch((err: Error) => console.error('seen.json: cannot write it:', err.message))
  }

  /** Called by the request logger. `user` only once auth() has accepted the credentials. */
  function record(method: string, path: string, status: number, ms: number, user?: string) {
    const at = Date.now()
    // A room's guests and host ask all the time: they would drown the rest, and tell nothing.
    if (path !== '/niche/room' || status >= 400) requests.push({ at, route: routeOf(method, path), status, ms, user })
    if (user) {
      lastSeen.set(user, at)
      seenDirty = true
    }
  }

  /** A removed account drops out of last-online, in memory and in seen.json (any case). */
  async function forget(user: string) {
    const same = (u: string) => u.toLowerCase() === user.toLowerCase()
    for (const u of [...lastSeen.keys()]) if (same(u)) lastSeen.delete(u)
    await seenFile.update((f) => {
      for (const u of Object.keys(f.users ?? {})) if (same(u)) delete f.users[u]
    })
  }

  /** Round trip to Navidrome's ping. Without credentials it answers an error, which is enough to time it and read its version. */
  async function ping() {
    const start = performance.now()
    const res = await fetchFn(`${opts.navidrome}/rest/ping.view?f=json&v=1.16.1&c=niche`, { signal: AbortSignal.timeout(2000) })
    const body = (await res.json()) as { 'subsonic-response'?: { serverVersion?: string } }
    return { ms: Math.round(performance.now() - start), version: body['subsonic-response']?.serverVersion ?? null }
  }

  // The histogram records the whole time between its timer's ticks; the delay is what exceeds the resolution.
  const ms = (ns: number) => Math.max(0, Math.round((ns / 1e6 - RESOLUTION) * 100) / 100)

  async function sample() {
    const [p, h] = await Promise.all([within(2000, ping), within(2000, measureHost)])
    if (h.ok) host = h.value
    samples.push({
      at: Date.now(),
      rss: process.memoryUsage.rss(),
      loopP99: ms(loop.percentile(99)),
      load1: loadavg()[0]!,
      pingMs: p.ok ? p.value.ms : null,
      rpm: perMinute(requests.values(), Date.now()),
      cpu: h.ok ? (h.value.cpu?.busy ?? null) : null,
      memUsed: h.ok && h.value.memory ? h.value.memory.total - h.value.memory.available : null,
      temp: h.ok && h.value.temps.length ? Math.max(...h.value.temps.map((t) => t.celsius)) : null,
    })
    loop.reset() // each sample covers its own 10 s
    saveSeen()
  }
  void sample()
  setInterval(() => void sample(), 10_000).unref()

  /** One snapshot of everything. `creds` are the caller's own (already checked as admin), for getScanStatus. */
  async function status(creds: URLSearchParams) {
    const q = new URLSearchParams({ u: creds.get('u') ?? '', t: creds.get('t') ?? '', s: creds.get('s') ?? '', v: '1.16.1', c: 'niche', f: 'json' })
    const now = Date.now()
    const hour = requests.values().filter((r) => r.at > now - 3_600_000)
    const mem = process.memoryUsage()
    const [navidrome, metrics, scan, disk, images, files] = await Promise.all([
      within(2000, ping),
      within(2000, async () => {
        const res = await fetchFn(`${opts.navidrome}/metrics`, { signal: AbortSignal.timeout(2000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}; is ND_PROMETHEUS_ENABLED on?`)
        return parseMetrics(await res.text())
      }),
      within(2000, async () => {
        const res = await fetchFn(`${opts.navidrome}/rest/getScanStatus.view?${q}`, { signal: AbortSignal.timeout(2000) })
        const r = ((await res.json()) as { 'subsonic-response'?: { status?: string; scanStatus?: Record<string, unknown> } })['subsonic-response']
        if (r?.status !== 'ok' || !r.scanStatus) throw new Error('Navidrome refused getScanStatus')
        const { scanning, count, folderCount, lastScan } = r.scanStatus
        return { scanning: scanning === true, count: Number(count) || 0, folderCount: Number(folderCount) || 0, lastScan: typeof lastScan === 'string' ? lastScan : null }
      }),
      within(2000, async () => {
        const st = await statfs(opts.dataDir)
        return { free: st.bavail * st.bsize, total: st.blocks * st.bsize }
      }),
      within(2000, async () => {
        // The walk costs a few hundred stats; once a minute is plenty.
        if (!imageCache || now - imageCache.at > 60_000) imageCache = { at: now, value: await dirSize(opts.imageCacheDir) }
        return { ...imageCache.value, limit: opts.imageCacheLimit }
      }),
      within(2000, async () => {
        const out: Record<string, number> = {}
        for (const e of await readdir(opts.dataDir, { withFileTypes: true })) if (e.isFile() && !e.name.startsWith('.')) out[e.name] = (await stat(join(opts.dataDir, e.name))).size
        return out
      }),
    ])
    return {
      at: new Date(now).toISOString(),
      sidecar: {
        uptime: process.uptime(),
        node: process.version,
        rss: mem.rss,
        heapUsed: mem.heapUsed,
        heapTotal: mem.heapTotal,
        loopP50: ms(loop.percentile(50)),
        loopP99: ms(loop.percentile(99)),
      },
      requests: { perMinute: perMinute(hour, now), total: hour.length, routes: routeStats(hour) },
      users: usersOnline(hour, now),
      // cpu and io are rates over the sampler's last 10 s; memory falls back to `os` without /proc/meminfo.
      host: {
        load: loadavg(),
        cpus: cpus().length,
        uptime: uptime(),
        cpu: host.cpu,
        io: host.io,
        memory: host.memory ?? { total: totalmem(), available: freemem(), swapTotal: 0, swapFree: 0 },
        temps: host.temps,
        disk,
      },
      navidrome,
      metrics,
      scan,
      storage: { images, files },
    }
  }

  /** This hour's users, busiest first, then everyone seen before with 0 requests, latest first. */
  function usersOnline(hour: RequestRecord[], now: number) {
    // Requests stay in the ring for an hour; a removed account (forget) is gone from lastSeen at once.
    const active = userStats(hour, now).filter((a) => lastSeen.has(a.user))
    const iso = (user: string, fallback: number) => new Date(lastSeen.get(user) ?? fallback).toISOString()
    const earlier = [...lastSeen].filter(([user]) => !active.some((a) => a.user === user)).sort((a, b) => b[1] - a[1])
    return [...active.map((a) => ({ user: a.user, requests: a.requests, lastSeen: iso(a.user, a.lastAt) })), ...earlier.map(([user, at]) => ({ user, requests: 0, lastSeen: iso(user, at) }))]
  }

  return { record, status, forget, history: () => samples.values() }
}
