import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { encodeSince, fileFor, IMPORT_MAX, importRows, playRow, Plays } from './plays.ts'

const row = (uts: number, track = 't') => ({ uts, artist: 'Bladee', album: 'Cold Visions', track })

test('playRow accepts a play and rejects bad bodies', () => {
  const now = 2_000_000_000_000
  assert.deepEqual(playRow({ uts: 100, artist: 'a', track: 'b' }, now), { uts: 100, artist: 'a', album: '', track: 'b' })
  for (const bad of [null, {}, { uts: 1.5, artist: 'a', track: 'b' }, { uts: 100, artist: ' ', track: 'b' }, { uts: 100, artist: 'a', track: 'x'.repeat(1001) }, { uts: now / 1000 + 90000, artist: 'a', track: 'b' }, { uts: 100, artist: 'a', album: 3, track: 'b' }])
    assert.throws(() => playRow(bad, now), /must be/)
})

test('fileFor never yields a path', () => {
  assert.equal(fileFor('owner'), 'owner.ndjson')
  assert.equal(fileFor('../x'), '..%2Fx.ndjson')
  assert.equal(fileFor('Owner'), 'owner.ndjson')
})

test('a username in another case shares one log', async () => {
  const plays = new Plays(await mkdtemp(join(tmpdir(), 'plays-')))
  await plays.add('Me', row(1))
  assert.equal(await plays.add('me', row(1)), false)
  assert.equal((await plays.rows('ME')).length, 1)
})

test('Plays appends, dedupes retries, keeps newest first and survives a reload', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'plays-')), 'plays')
  const plays = new Plays(dir)
  assert.deepEqual(await plays.rows('me'), [])
  assert.equal(await plays.add('me', row(200)), true)
  assert.equal(await plays.add('me', row(100)), true)
  assert.equal(await plays.add('me', row(300)), true)
  assert.equal(await plays.add('me', row(200)), false)
  await plays.add('you', row(50))
  assert.deepEqual((await plays.rows('me')).map((r) => r.uts), [300, 200, 100])
  assert.equal((await readFile(join(dir, 'me.ndjson'), 'utf8')).trim().split('\n').length, 3)
  const again = new Plays(dir)
  assert.deepEqual((await again.rows('me')).map((r) => r.uts), [300, 200, 100])
  assert.deepEqual(await again.users(), [
    { user: 'me', plays: 3, lastUts: 300 },
    { user: 'you', plays: 1, lastUts: 50 },
  ])
})

test('a torn last line is skipped, and the next append starts on its own line', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plays-'))
  await writeFile(join(dir, 'me.ndjson'), JSON.stringify(row(1)) + '\n{"uts":2,"art')
  const plays = new Plays(dir)
  assert.equal((await plays.rows('me')).length, 1)
  await plays.add('me', row(3))
  assert.deepEqual((await new Plays(dir).rows('me')).map((r) => r.uts), [3, 1])
})

test('encodeSince dictionary-encodes only the newer rows', () => {
  const enc = encodeSince([row(3, 'x'), row(2, 'y'), row(1, 'x')], 1)
  assert.deepEqual(enc, { artists: ['Bladee'], albums: ['Cold Visions'], tracks: ['x', 'y'], rows: [[3, 0, 0, 0], [2, 0, 0, 1]] })
})

test('open lists a new account with no plays; retire takes it off the list and keeps the file', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'plays-')), 'plays')
  const plays = new Plays(dir)
  await plays.open('Bob')
  assert.deepEqual(await plays.users(), [{ user: 'bob', plays: 0, lastUts: 0 }])
  await plays.add('bob', row(5))
  await plays.retire('BOB')
  assert.deepEqual(await plays.users(), [])
  assert.deepEqual(await plays.rows('bob'), [])
  const kept = (await readdir(dir)).find((n) => n.startsWith('bob.ndjson.removed-'))
  assert.ok(kept)
  assert.match(await readFile(join(dir, kept), 'utf8'), /"uts":5/)
})

test('importRows takes a named source and well-formed plays only', () => {
  assert.deepEqual(importRows({ via: 'spotify', plays: [{ ...row(5), ip: '1.2.3.4' }] }), [{ ...row(5), via: 'spotify' }]) // nothing but the play itself
  assert.throws(() => importRows({ via: 'x', plays: [] }), /via must be/)
  assert.throws(() => importRows({ via: 'spotify' }), /must be a list/)
  assert.throws(() => importRows({ via: 'spotify', plays: Array(IMPORT_MAX + 1).fill(row(1)) }), /at most/)
  assert.throws(() => importRows({ via: 'spotify', plays: [row(1), { uts: 'x' }] }), /uts must be/)
})

test('an import is stored once, sorts in, and comes out again without touching your own plays', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plays-'))
  const plays = new Plays(dir)
  await plays.add('me', row(200))
  const batch = importRows({ via: 'spotify', plays: [row(100), row(300), row(200), row(100)] })
  assert.equal(await plays.addMany('me', batch), 2)
  assert.equal(await plays.addMany('me', batch), 0)
  await plays.add('me', row(400))
  for (const p of [plays, new Plays(dir)]) assert.deepEqual((await p.rows('me')).map((r) => [r.uts, r.via]), [[400, undefined], [300, 'spotify'], [200, undefined], [100, 'spotify']])
  assert.equal(await plays.dropImported('me'), 2)
  assert.equal(await plays.dropImported('me'), 0)
  for (const p of [plays, new Plays(dir)]) assert.deepEqual((await p.rows('me')).map((r) => r.uts), [400, 200])
  assert.equal(await plays.addMany('me', batch), 2) // and may come back
})
