import { describe, expect, it } from 'vitest'
import type { Send } from '../api/niche'
import { arrived, forHome, heardBy } from './sends'

const send = (id: string, over: Partial<Send> = {}): Send => ({ id, who: 'ann', mine: false, albumId: 'al1', artist: 'Slowdive', name: 'Souvlaki', at: '2026-12-26T01:00:00Z', ...over })
const page = (...sends: Send[]) => ({ sends, people: ['ann'] })
const ids = (x: Send[]) => x.map((s) => s.id)

describe('sends', () => {
  it('announces only what came in since, and not your own', () => {
    expect(arrived(undefined, page(send('a')))).toEqual([])
    expect(ids(arrived(page(send('a')), page(send('c', { mine: true }), send('b'), send('a'))))).toEqual(['b'])
  })
  it('home shows what you got, and what you sent once there is news of it', () => {
    expect(ids(forHome([send('got'), send('waits', { mine: true }), send('heard', { mine: true, heard: 'x' }), send('said', { mine: true, reply: '♥' })]))).toEqual(['got', 'heard', 'said'])
  })
  it('a song is heard by itself, an album by any song of it', () => {
    const list = [send('album'), send('song', { song: { id: 's1', title: 'Alison' } }), send('done', { heard: 'x' }), send('mine', { mine: true }), send('other', { albumId: 'al2' })]
    expect(ids(heardBy(list, { id: 's1', albumId: 'al1' }))).toEqual(['album', 'song'])
    expect(ids(heardBy(list, { id: 's2', albumId: 'al1' }))).toEqual(['album'])
  })
})
