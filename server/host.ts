// Host numbers for the admin perf tab, read from /proc and /sys. A container shares the host's
// kernel, so /proc/stat, /proc/meminfo, /proc/diskstats and /sys/class/{thermal,hwmon} describe
// the whole machine without extra mounts. Network counters are not here: /proc/net/dev is per
// container. Rates (CPU %, disk I/O) need two readings, so the sampler calls `measure` every 10 s.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

export interface CpuTimes {
  total: number
  idle: number
  iowait: number
  steal: number
}

/** The aggregate "cpu" line of /proc/stat: user nice system idle iowait irq softirq steal (guest is inside user). */
export function parseCpu(stat: string): CpuTimes {
  const f = (stat.split('\n')[0] ?? '').trim().split(/\s+/).slice(1, 9).map(Number)
  if (f.length < 4 || f.some((n) => !Number.isFinite(n))) throw new Error('unexpected /proc/stat')
  return { total: f.reduce((a, b) => a + b, 0), idle: f[3]! + (f[4] ?? 0), iowait: f[4] ?? 0, steal: f[7] ?? 0 }
}

/** Percent of CPU time between two readings: busy, waiting on disk, and taken by the hypervisor (steal). */
export function cpuUsage(a: CpuTimes, b: CpuTimes) {
  const dt = b.total - a.total
  const pct = (x: number) => (dt > 0 ? Math.round((1000 * x) / dt) / 10 : 0)
  return { busy: pct(dt - (b.idle - a.idle)), iowait: pct(b.iowait - a.iowait), steal: pct(b.steal - a.steal) }
}

export interface Memory {
  total: number
  /** What programs can still get without swapping: free plus reclaimable cache. */
  available: number
  swapTotal: number
  swapFree: number
}

export function parseMeminfo(text: string): Memory {
  const kb = (key: string) => {
    const m = text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'))
    return m ? Number(m[1]) * 1024 : undefined
  }
  const total = kb('MemTotal')
  if (total === undefined) throw new Error('unexpected /proc/meminfo')
  return { total, available: kb('MemAvailable') ?? kb('MemFree') ?? 0, swapTotal: kb('SwapTotal') ?? 0, swapFree: kb('SwapFree') ?? 0 }
}

// Whole disks only: partitions, loop and RAM devices would count the same bytes twice or not be disks.
const DISK = /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|hd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/

/** Bytes read and written since boot, summed over whole disks. Sectors in /proc/diskstats are always 512 bytes. */
export function parseDiskstats(text: string) {
  let read = 0
  let written = 0
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/)
    if (f.length < 10 || !DISK.test(f[2]!)) continue
    read += Number(f[5]) * 512
    written += Number(f[9]) * 512
  }
  return { read, written }
}

export interface Temp {
  name: string
  celsius: number
}

/** Every temperature sensor the kernel exposes. Usually none on a VPS: the hypervisor keeps them. */
export async function readTemps(sys = '/sys/class'): Promise<Temp[]> {
  const out: Temp[] = []
  const list = (dir: string) => readdir(dir).catch(() => [] as string[])
  const text = (path: string) => readFile(path, 'utf8').then((t) => t.trim(), () => '')
  for (const zone of (await list(join(sys, 'thermal'))).filter((z) => z.startsWith('thermal_zone'))) {
    const milli = Number(await text(join(sys, 'thermal', zone, 'temp')))
    if (milli) out.push({ name: (await text(join(sys, 'thermal', zone, 'type'))) || zone, celsius: milli / 1000 })
  }
  for (const mon of await list(join(sys, 'hwmon'))) {
    const dir = join(sys, 'hwmon', mon)
    const chip = (await text(join(dir, 'name'))) || mon
    for (const input of (await list(dir)).filter((f) => /^temp\d+_input$/.test(f))) {
      const milli = Number(await text(join(dir, input)))
      const label = await text(join(dir, input.replace('_input', '_label')))
      if (milli) out.push({ name: label ? `${chip} ${label}` : chip, celsius: milli / 1000 })
    }
  }
  // The same sensor often shows up under both thermal and hwmon; keep the first of each name.
  return out.filter((t, i) => out.findIndex((u) => u.name === t.name) === i)
}

export interface HostReading {
  at: number
  cpu: { busy: number; iowait: number; steal: number } | null
  /** Bytes per second since the previous reading. */
  io: { read: number; write: number } | null
  memory: Memory | null
  temps: Temp[]
}

/** Call `measure` on a timer; each call returns rates since the previous one (null the first time). */
export function createHostMeter(proc = '/proc', sys = '/sys/class') {
  let prev: { at: number; cpu?: CpuTimes; disk?: ReturnType<typeof parseDiskstats> } = { at: 0 }
  const read = async <T>(file: string, parse: (text: string) => T) => {
    try {
      return parse(await readFile(join(proc, file), 'utf8'))
    } catch {
      return undefined
    }
  }
  return async function measure(): Promise<HostReading> {
    const at = Date.now()
    const [cpu, disk, memory, temps] = await Promise.all([read('stat', parseCpu), read('diskstats', parseDiskstats), read('meminfo', parseMeminfo), readTemps(sys)])
    const secs = (at - prev.at) / 1000
    const rate = (a: number, b: number) => Math.max(0, Math.round((b - a) / secs))
    const reading: HostReading = {
      at,
      cpu: cpu && prev.cpu ? cpuUsage(prev.cpu, cpu) : null,
      io: disk && prev.disk && secs > 0 ? { read: rate(prev.disk.read, disk.read), write: rate(prev.disk.written, disk.written) } : null,
      memory: memory ?? null,
      temps,
    }
    prev = { at, cpu, disk }
    return reading
  }
}
