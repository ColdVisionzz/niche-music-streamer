import { expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import type { NicheClient } from '../api/niche'
import { changeLater, laterStore, shelf, type LaterEntry } from './later'

const album = (id: string, name: string, songCount = 10) => ({ id, name, artist: 'Low', songCount, year: 1999 }) as Album
const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`
const uts = (day: number) => Date.parse(at(day)) / 1000 + 60
const library = [album('a', 'One'), album('b', 'Two'), album('new', 'Three')]
const entries = { a: { artist: 'Low', name: 'One', at: at(1) }, b: { artist: 'Low', name: 'Two', at: at(5) }, old: { artist: 'Low', name: 'Three', at: at(3) }, gone: { artist: 'X', name: 'Y', at: at(4) } }

it('the last put there first, found again after a retag', () => {
  const { items, heard, gone } = shelf(entries, library, [])
  expect(gone).toEqual(['gone'])
  expect(items.map((i) => i.album.id)).toEqual(['b', 'new', 'a'])
  expect(heard).toEqual([])
})

it('off the shelf once most of it has been heard since', () => {
  const plays = (id: string, n: number, day: number) => Array.from({ length: n }, (_, i) => ({ uts: uts(day), albumId: id, track: 't' + i }))
  // Before it was put there doesn't count; the same song twice counts once.
  const { items, heard } = shelf(entries, library, [...plays('b', 10, 4), ...plays('b', 3, 6), ...plays('b', 3, 7), ...plays('a', 6, 2)])
  expect(heard.map((h) => h.id)).toEqual(['a'])
  expect(items.map((i) => [i.album.id, i.note])).toEqual([['b', '3 of 10 heard'], ['new', '1999']])
})

it('a heard album comes with the id it is stored by', () => {
  const plays = Array.from({ length: 6 }, (_, i) => ({ uts: uts(6), albumId: 'new', track: 't' + i }))
  expect(shelf(entries, library, plays).heard.map((h) => [h.id, h.album.id])).toEqual([['old', 'new']])
})

it('pressed twice in a row: sent in order, and the last one stays', async () => {
  const sent: string[] = []
  const answers: Array<(ok: boolean) => void> = []
  const call = <T,>(what: string, value: T) => (sent.push(what), new Promise<T>((yes, no) => answers.push((ok) => (ok ? yes(value) : no(new Error('down'))))))
  const entry: LaterEntry = { artist: 'Low', name: 'One', at: at(1) }
  const niche = { later: async () => ({ version: 1, albums: {} }), addLater: () => call('on', entry), dropLater: () => call('off', {}) } as unknown as NicheClient
  await laterStore.load(niche)
  const tick = () => new Promise((r) => setTimeout(r))
  const on = changeLater(niche, 'a', entry)
  const off = changeLater(niche, 'a', undefined)
  await tick()
  expect(sent).toEqual(['on'])
  answers[0]!(true)
  await tick()
  expect(laterStore.get().albums).toEqual({})
  expect(sent).toEqual(['on', 'off'])
  // The second fails: back to what the server has.
  let said = 0
  answers[1]!(false)
  expect([await on, await off]).toEqual([undefined, undefined])
  expect(laterStore.get().albums).toEqual({ a: entry })
  // Signed out meanwhile: nothing of it lands on the next shelf.
  const late = changeLater(niche, 'b', entry, () => said++)
  await tick()
  laterStore.reset()
  answers[2]!(false)
  await late
  expect([laterStore.get().albums, said]).toEqual([undefined, 0])
})
