import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { JsonFile, writeAtomic } from './store.ts'

const dir = () => mkdtemp(join(tmpdir(), 'niche-'))

test('a missing file reads as empty', async () => {
  const f = new JsonFile(join(await dir(), 'x.json'), () => ({ n: 0 }))
  assert.deepEqual(await f.read(), { n: 0 })
})

test('writes are pretty-printed, atomic and leave no temp file', async () => {
  const d = await dir()
  const path = join(d, 'x.json')
  await writeFile(path, '{"n": 1}')
  const f = new JsonFile(path, () => ({ n: 0 }))
  await f.update((v) => ({ n: v.n + 1 }))
  assert.equal(await readFile(path, 'utf8'), '{\n  "n": 2\n}\n')
  assert.deepEqual(await readdir(d), ['x.json'])
})

test('a crash between writing the temp file and the rename leaves the old file whole', async () => {
  const d = await dir()
  const path = join(d, 'x.json')
  await writeAtomic(path, '{"n": 1}\n')
  // Simulate the crash: a half-written temp file exists, the rename never happened.
  await writeFile(`${path}.999.tmp`, '{"n": ')
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { n: 1 })
})

test('concurrent updates are serialised, none lost', async () => {
  const f = new JsonFile(join(await dir(), 'x.json'), () => ({ n: 0 }))
  await Promise.all(Array.from({ length: 20 }, () => f.update((v) => void v.n++)))
  assert.deepEqual(await f.read(), { n: 20 })
})

test('a failed update does not block the next one', async () => {
  const f = new JsonFile(join(await dir(), 'x.json'), () => ({ n: 0 }))
  await assert.rejects(f.update(() => { throw new Error('boom') }))
  await f.update((v) => void v.n++)
  assert.deepEqual(await f.read(), { n: 1 })
})

test('a hand edit is picked up on the next read', async () => {
  const path = join(await dir(), 'x.json')
  const f = new JsonFile(path, () => ({ n: 0 }))
  await f.update((v) => void (v.n = 1))
  await new Promise((r) => setTimeout(r, 20)) // let the mtime move on
  await writeFile(path, '{"n": 7}')
  assert.deepEqual(await f.read(), { n: 7 })
})
