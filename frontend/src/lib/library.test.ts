import { describe, expect, it } from 'vitest'
import { artistIndex, takeNext } from './library'

describe('takeNext', () => {
  it('takes covers in display order first, then the rest, each once', () => {
    const todo = new Set(['a', 'b', 'c', 'd'])
    const got = [takeNext(['c', 'x', 'a'], todo), takeNext(['c', 'x', 'a'], todo), takeNext([], todo), takeNext([], todo), takeNext([], todo)]
    expect(got.slice(0, 2)).toEqual(['c', 'a'])
    expect(new Set(got.slice(2, 4))).toEqual(new Set(['b', 'd']))
    expect(got[4]).toBeUndefined()
  })
})

describe('artistIndex', () => {
  const al = (id: string, artist: string, artistId: string | undefined, year: number, extra: object = {}) => ({ id, name: id, artist, artistId, year, songCount: 1, duration: 1, coverArt: id, ...extra })
  it('groups albums by credited artist, newest first, in index order with letters', () => {
    const index = artistIndex([
      al('a1', 'The Zombies', 'z', 1965),
      al('a2', 'The Zombies', 'z', 1968),
      al('a3', 'Ásgeir', 'as', 2012),
      al('a4', '2Pac', 'p', 1995),
      al('a5', 'Nobody', undefined, 2000),
      al('a6', 'Ásgeir & Beta', 'as', 2020, { artists: [{ id: 'as', name: 'Ásgeir' }, { id: 'b', name: 'Beta' }] }),
      al('a7', 'Øystein', 'o', 2001),
    ])
    expect([...index.values()].map((a) => [a.name, a.letter])).toEqual([
      ['2Pac', '#'],
      ['Øystein', '#'],
      ['Ásgeir', 'A'],
      ['Beta', 'B'],
      ['The Zombies', 'Z'],
    ])
    expect(index.get('z')!.albums.map((a) => a.id)).toEqual(['a2', 'a1'])
    expect(index.get('as')!.albums.map((a) => a.id)).toEqual(['a6', 'a3'])
    expect(index.get('b')!.albums.map((a) => a.id)).toEqual(['a6'])
  })
})
