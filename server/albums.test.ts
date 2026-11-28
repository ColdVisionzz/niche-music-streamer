import assert from 'node:assert/strict'
import { test } from 'node:test'
import { albumId, applyRating, emptyAlbumFile, rating, ratingBatch, rekey, snapshot, type Snapshot } from './albums.ts'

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

test('ratings: 0.5 to 5 in half steps; 0 or missing clears', () => {
  for (const ok of [0.5, 1, 3.5, 5, 0]) assert.equal(rating(ok), ok)
  assert.equal(rating(undefined), 0)
  for (const bad of [0.3, 5.5, -1, '4', NaN]) assert.throws(() => rating(bad), { status: 400 })
})

test('a rating batch is validated as a whole before anything is applied', () => {
  assert.throws(() => ratingBatch([{ albumId: 'a1', rating: 4, artist: 'x', name: 'y' }, { albumId: 'a2', rating: 4.2, artist: 'x', name: 'y' }]), { status: 400 })
  const batch = ratingBatch([{ albumId: 'a1', rating: 4.5, artist: 'x', name: 'y', year: 2001 }, { albumId: 'a2', rating: 0, artist: 'x', name: 'z' }])
  const file = emptyAlbumFile<Snapshot & { rating: number; at: string }>()
  file.albums.a2 = { artist: 'x', name: 'z', rating: 3, at: 't' }
  for (const c of batch) applyRating(file, c, 'now')
  assert.deepEqual(file.albums, { a1: { artist: 'x', name: 'y', year: 2001, rating: 4.5, at: 'now' } })
})
