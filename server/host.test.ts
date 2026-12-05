import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cpuUsage, createHostMeter, parseCpu, parseDiskstats, parseMeminfo, readTemps } from './host.ts'

const stat = (user: number, idle: number, iowait: number, steal: number) => `cpu  ${user} 0 0 ${idle} ${iowait} 0 0 ${steal} 0 0\ncpu0 1 2 3 4\n`

test('cpuUsage: busy, iowait and steal as percentages of the time between readings', () => {
  const a = parseCpu(stat(100, 800, 50, 50))
  const b = parseCpu(stat(150, 830, 60, 60)) // 100 ticks: 50 user, 30 idle, 10 iowait, 10 steal
  assert.deepEqual(cpuUsage(a, b), { busy: 60, iowait: 10, steal: 10 })
  assert.deepEqual(cpuUsage(a, a), { busy: 0, iowait: 0, steal: 0 })
  assert.throws(() => parseCpu('nonsense'))
})

test('parseMeminfo reads kB as bytes, falling back to MemFree without MemAvailable', () => {
  const m = parseMeminfo('MemTotal:       16000000 kB\nMemFree:  1000 kB\nMemAvailable:    8000000 kB\nSwapTotal: 2048 kB\nSwapFree: 1024 kB\n')
  assert.deepEqual(m, { total: 16000000 * 1024, available: 8000000 * 1024, swapTotal: 2048 * 1024, swapFree: 1024 * 1024 })
  assert.equal(parseMeminfo('MemTotal: 10 kB\nMemFree: 4 kB\n').available, 4096)
  assert.throws(() => parseMeminfo(''))
})

test('parseDiskstats sums whole disks only, in bytes', () => {
  const text = [
    ' 259       0 nvme0n1 100 0 2000 0 50 0 4000 0 0 0 0',
    ' 259       1 nvme0n1p1 100 0 2000 0 50 0 4000 0 0 0 0', // a partition: same bytes again
    '   7       0 loop0 9 0 9999 0 0 0 0 0 0 0 0',
    ' 253       0 vda 1 0 10 0 1 0 20 0 0 0 0',
  ].join('\n')
  assert.deepEqual(parseDiskstats(text), { read: 2010 * 512, written: 4020 * 512 })
})

test('readTemps finds thermal zones and hwmon sensors, once each; none is an empty list', async () => {
  const sys = await mkdtemp(join(tmpdir(), 'sys-'))
  assert.deepEqual(await readTemps(sys), [])
  await mkdir(join(sys, 'thermal', 'thermal_zone0'), { recursive: true })
  await writeFile(join(sys, 'thermal', 'thermal_zone0', 'type'), 'x86_pkg_temp\n')
  await writeFile(join(sys, 'thermal', 'thermal_zone0', 'temp'), '54000\n')
  await mkdir(join(sys, 'thermal', 'cooling_device0'))
  await mkdir(join(sys, 'hwmon', 'hwmon1'), { recursive: true })
  await writeFile(join(sys, 'hwmon', 'hwmon1', 'name'), 'k10temp\n')
  await writeFile(join(sys, 'hwmon', 'hwmon1', 'temp1_input'), '61500\n')
  await writeFile(join(sys, 'hwmon', 'hwmon1', 'temp1_label'), 'Tctl\n')
  assert.deepEqual(await readTemps(sys), [
    { name: 'x86_pkg_temp', celsius: 54 },
    { name: 'k10temp Tctl', celsius: 61.5 },
  ])
})

test('createHostMeter: rates from the second reading on; a missing /proc gives nulls, not a throw', async () => {
  const proc = await mkdtemp(join(tmpdir(), 'proc-'))
  const measure = createHostMeter(proc, join(proc, 'no-sys'))
  assert.deepEqual({ ...(await measure()), at: 0 }, { at: 0, cpu: null, io: null, memory: null, temps: [] })
  await writeFile(join(proc, 'stat'), stat(100, 900, 0, 0))
  await writeFile(join(proc, 'diskstats'), ' 8 0 sda 1 0 0 0 1 0 0 0 0 0 0')
  await writeFile(join(proc, 'meminfo'), 'MemTotal: 100 kB\nMemAvailable: 40 kB\n')
  const first = await measure()
  assert.equal(first.cpu, null)
  assert.equal(first.memory?.total, 102400)
  await writeFile(join(proc, 'stat'), stat(150, 950, 0, 0))
  await writeFile(join(proc, 'diskstats'), ' 8 0 sda 1 0 2048 0 1 0 0 0 0 0 0')
  const second = await measure()
  assert.deepEqual(second.cpu, { busy: 50, iowait: 0, steal: 0 })
  assert.ok(second.io && second.io.read > 0 && second.io.write === 0)
})
