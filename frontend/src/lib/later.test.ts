import { expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { shelf } from './later'

const album = (id: string, name: string, songCount = 10) => ({ id, name, artist: 'Low', songCount, year: 1999 }) as Album
const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`
const uts = (day: number) => Date.parse(at(day)) / 1000 + 60
const library = [album('a', 'One'), album('b', 'Two'), album('new', 'Three')]
const entries = { a: { artist: 'Low', name: 'One', at: at(1) }, b: { artist: 'Low', name: 'Two', at: at(5) }, old: { artist: 'Low', name: 'Three', at: at(3) }, gone: { artist: 'X', name: 'Y', at: at(4) } }

it('the last put there first, found again after a retag', () => {
  const { items, heard } = shelf(entries, library, [])
  expect(items.map((i) => i.album.id)).toEqual(['b', 'new', 'a'])
  expect(heard).toEqual([])
})

it('off the shelf once most of it has been heard since', () => {
  const plays = (id: string, n: number, day: number) => Array.from({ length: n }, (_, i) => ({ uts: uts(day), albumId: id, track: 't' + i }))
  // Before it was put there doesn't count; the same song twice counts once.
  const { items, heard } = shelf(entries, library, [...plays('b', 10, 4), ...plays('b', 3, 6), ...plays('b', 3, 7), ...plays('a', 6, 2)])
  expect(heard.map((a) => a.id)).toEqual(['a'])
  expect(items.map((i) => [i.album.id, i.note])).toEqual([['b', '3 of 10 heard'], ['new', '1999']])
})
