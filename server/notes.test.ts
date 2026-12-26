import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addNote, dropNote, emptyNoteFile, forgetNotes, notesOn, PER_SONG, recentNotes, rekeyNotes } from './notes.ts'

const made = '2026-12-26T01:00:00.000Z'
const now = Date.parse(made) + 60_000
const on = (id: string, at: number, text = 'this bass') => ({ albumId: 'al1', artist: 'Slowdive', name: 'Souvlaki', year: 1993, song: { id, title: `Song ${id}` }, at, text })

test('a song has everyone’s, in the order it passes them', () => {
  const f = emptyNoteFile()
  addNote(f, on('s1', 130.27, '  here  it\ncomes '), 'ann', made)
  addNote(f, on('s1', 12), 'bob', made)
  addNote(f, on('s2', 1), 'bob', made)
  assert.deepEqual(notesOn(f, 's1', 'ann').map((n) => [n.who, n.at, n.text, n.mine]), [['bob', 12, 'this bass', false], ['ann', 130.3, 'here it comes', true]])
})

test('refused: no words, too many, a time outside the song, bad ids', () => {
  const f = emptyNoteFile()
  assert.throws(() => addNote(f, on('s1', 1, '  '), 'ann', made), /text must be/)
  assert.throws(() => addNote(f, on('s1', 1, 'x'.repeat(141)), 'ann', made), /text must be/)
  assert.throws(() => addNote(f, on('s1', -1), 'ann', made), /at must be/)
  assert.throws(() => addNote(f, on('s1', NaN), 'ann', made), /at must be/)
  assert.throws(() => addNote(f, on('../s', 1), 'ann', made), /invalid/)
  assert.throws(() => addNote(f, { ...on('s1', 1), song: null }, 'ann', made), /song must be/)
  for (let i = 0; i < PER_SONG; i++) addNote(f, on('s1', i), 'ann', made)
  assert.throws(() => addNote(f, on('s1', 99), 'ann', made), /already/)
  addNote(f, on('s1', 99), 'bob', made)
})

test('only whoever wrote one can take it away', () => {
  const f = emptyNoteFile()
  const { id } = addNote(f, on('s1', 1), 'ann', made)
  assert.throws(() => dropNote(f, id, 'bob'), /no longer here/)
  assert.throws(() => dropNote(f, 'x', 'ann'), /no longer here/)
  dropNote(f, id, 'ann')
  assert.deepEqual(f.notes, [])
})

test('recent: the newest by others, one per song, none too old', () => {
  const f = emptyNoteFile()
  addNote(f, on('s0', 1), 'bob', '2026-10-01T00:00:00.000Z')
  addNote(f, on('s1', 1, 'first'), 'bob', made)
  addNote(f, on('s2', 1), 'bob', made)
  addNote(f, on('s3', 1), 'ann', made)
  addNote(f, on('s1', 9, 'second'), 'cat', made)
  assert.deepEqual(recentNotes(f, 'ann', now).map((n) => [n.song.id, n.text]), [['s1', 'second'], ['s2', 'this bass']])
})

test('a removed account takes its notes along; an album with a new id keeps them', () => {
  const f = emptyNoteFile()
  addNote(f, on('s1', 1), 'ann', made)
  addNote(f, on('s1', 2), 'bob', made)
  forgetNotes(f, 'ann')
  rekeyNotes(f, [{ from: 'al1', to: 'al9' }, { from: 'al9', to: '../x' }])
  assert.deepEqual(f.notes.map((n) => [n.who, n.albumId]), [['bob', 'al9']])
})
