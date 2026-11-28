import assert from 'node:assert/strict'
import { test } from 'node:test'
import { albumId, emptyAlbumFile, rekey, snapshot, type Snapshot } from './albums.ts'

test('album ids: Navidrome base62 ids pass; anything that could be a special key is refused', () => {
  assert.equal(albumId('71K3ypbJ2ySf9zpPKUd2OB'), '71K3ypbJ2ySf9zpPKUd2OB')
  for (const bad of ['', '__proto__', '../x', 'a b', 'x'.repeat(65)]) assert.throws(() => albumId(bad), { status: 400 })
})

test('snapshot keeps only artist, name and an integer year', () => {
  assert.deepEqual(snapshot({ artist: 'Machine Girl', name: 'MG Ultra', year: 2024, extra: 1 }), { artist: 'Machine Girl', name: 'MG Ultra', year: 2024 })
  assert.deepEqual(snapshot({ artist: 'a', name: 'b' }), { artist: 'a', name: 'b' })
  for (const bad of [null, {}, { artist: 'a' }, { artist: 'a', name: '' }, { artist: 'a', name: 'b', year: '2024' }, { artist: 1, name: 'b' }])
    assert.throws(() => snapshot(bad), { status: 400 })
})

test('rekey moves entries, and skips unknown ids, taken targets and junk', () => {
  const file = emptyAlbumFile<Snapshot & { at: string }>()
  file.albums.old1 = { artist: 'a', name: 'x', at: 't1' }
  file.albums.old2 = { artist: 'a', name: 'y', at: 't2' }
  file.albums.taken = { artist: 'a', name: 'z', at: 't3' }
  const moved = rekey(file, [
    { from: 'old1', to: 'new1' },
    { from: 'old2', to: 'taken' },
    { from: 'missing', to: 'new3' },
    { from: 'constructor', to: 'new4' },
    { from: '__proto__', to: 'new5' },
    'junk',
  ])
  assert.equal(moved, 1)
  assert.deepEqual(Object.keys(file.albums).sort(), ['new1', 'old2', 'taken'])
  assert.throws(() => rekey(file, { from: 'a' }), { status: 400 })
})
