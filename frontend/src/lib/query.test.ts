import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import type { Hit } from './fuzzy'
import { filterHits, parseQuery, parseYears, partialKeys, pushRecent, readRecent, removeFilter, searchFiltered, wishFromSearch, withKey, type Recent } from './query'

const al = (id: string, name: string, artist: string, extra: Partial<Album> = {}): Album => ({ id, name, artist, artistId: artist, songCount: 2, duration: 1, ...extra })
const lib = [
  al('a1', 'Souvlaki', 'Slowdive', { year: 1993, genres: [{ name: 'Shoegaze' }, { name: 'Dream Pop' }] }),
  al('a2', 'Heaven or Las Vegas', 'Cocteau Twins', { year: 1990, genre: 'dream pop' }),
  al('a3', 'Remain in Light', 'Talking Heads', { year: 1980, genre: 'Rock' }),
  al('a4', 'Tago Mago', 'Can', { year: 1971, genre: 'Krautrock' }),
  al('a5', 'Everything Is Alive', 'Slowdive', { originalReleaseDate: { year: 2023 }, year: 2024, genre: 'Shoegaze' }),
  al('a6', 'Homogenic', 'Björk', { year: 1997, genre: 'Électronique' }),
]
const ids = (hs: Hit[]) => hs.map((h) => `${h.kind}:${h.id}`)

describe('parseQuery', () => {
  it('takes filters out of the free text', () => {
    const p = parseQuery('loveless genre:"dream pop" YEAR:90s  artist:mbv')
    expect(p.text).toBe('loveless')
    expect(p.filters.map((f) => [f.key, f.value, f.years])).toEqual([
      ['genre', 'dream pop', undefined],
      ['year', '90s', [1990, 1999]],
      ['artist', 'mbv', undefined],
    ])
  })
  it('drops half-typed filters from the text and keeps other colons', () => {
    expect(parseQuery('year:19 genre: mood:sad')).toEqual({ text: 'mood:sad', filters: [] })
    expect(parseQuery('genre:"dream po').filters[0]?.value).toBe('dream po')
  })
  it('reads years, ranges and decades', () => {
    expect(parseYears('1997')).toEqual([1997, 1997])
    expect(parseYears('1995-1990')).toEqual([1990, 1995])
    expect(parseYears('1980s')).toEqual([1980, 1989])
    expect(parseYears("'70s")).toEqual([1970, 1979])
    expect(parseYears('00s')).toEqual([2000, 2009])
    expect(parseYears('95s')).toBeUndefined()
    expect(parseYears('19')).toBeUndefined()
  })
  it('removes one filter, leaving the rest', () => {
    const input = 'genre:rock blue year:80s'
    expect(removeFilter(input, parseQuery(input).filters[0]!)).toBe('blue year:80s')
    expect(removeFilter(input, parseQuery(input).filters[1]!)).toBe('genre:rock blue')
  })
})

describe('key completion', () => {
  it('offers keys for an empty input or a half-typed last word', () => {
    expect(partialKeys('')).toEqual(['year', 'genre', 'artist'])
    expect(partialKeys('blue ge')).toEqual(['genre'])
    expect(partialKeys('a')).toEqual([])
    expect(partialKeys('genre:')).toEqual([])
  })
  it('completes the word or appends the key', () => {
    expect(withKey('blue ye', 'year')).toBe('blue year:')
    expect(withKey('blue', 'genre')).toBe('blue genre:')
    expect(withKey('', 'artist')).toBe('artist:')
  })
})

describe('searchFiltered and filterHits', () => {
  it('lists matching albums and their artists from filters alone', () => {
    expect(ids(searchFiltered(lib, parseQuery('genre:rock year:80s')))).toEqual(['artist:Talking Heads', 'album:a3'])
  })
  it('matches genres by prefix, ignoring case, accents and spaces', () => {
    expect(ids(searchFiltered(lib, parseQuery('genre:dreampop'))).filter((x) => x.startsWith('album'))).toEqual(['album:a1', 'album:a2'])
    expect(ids(searchFiltered(lib, parseQuery('genre:pop'))).filter((x) => x.startsWith('album'))).toEqual(['album:a1', 'album:a2'])
    expect(ids(searchFiltered(lib, parseQuery('genre:electro'))).filter((x) => x.startsWith('album'))).toEqual(['album:a6'])
  })
  it('uses the original release year and a fuzzy artist', () => {
    expect(ids(searchFiltered(lib, parseQuery('year:2023 artist:slow')))).toEqual(['artist:Slowdive', 'album:a5'])
  })
  it('searches only the albums that pass, with text', () => {
    expect(ids(searchFiltered(lib, parseQuery('slowdive year:1990-1995')))).toEqual(['artist:Slowdive', 'album:a1'])
    expect(searchFiltered(lib, parseQuery(''))).toEqual([])
  })
  it('filters server hits: songs by their album, artists by any album', () => {
    const song = (id: string, albumId: string) => ({ kind: 'song', id, title: id, sub: '', song: { id, albumId } as Song }) as Hit
    const hits: Hit[] = [{ kind: 'artist', id: 'Slowdive', title: 'Slowdive' }, { kind: 'artist', id: 'Can', title: 'Can' }, { kind: 'album', id: 'a5', title: '', sub: '', album: lib[4]! }, song('s1', 'a1'), song('s2', 'a4')]
    expect(ids(filterHits(hits, parseQuery('genre:shoe').filters, lib))).toEqual(['artist:Slowdive', 'album:a5', 'song:s1'])
  })
})

describe('recent picks', () => {
  const r = (id: string): Recent => ({ kind: 'album', id, title: id })
  it('puts the newest first, once, at most 8', () => {
    let list: Recent[] = []
    for (const id of 'abcdefghij') list = pushRecent(list, r(id))
    list = pushRecent(list, r('e'))
    expect(list.map((x) => x.id).join('')).toBe('ejihgfdc')
  })
  it('reads stored picks, dropping anything malformed', () => {
    expect(readRecent('not json')).toEqual([])
    expect(readRecent(JSON.stringify([r('a'), { kind: 'song', id: 's', title: 's' }, { kind: 'x', id: 'y', title: 'z' }]))).toEqual([r('a')])
  })
})

describe('wishFromSearch', () => {
  it('splits "artist - album" on a spaced dash, else takes it all as the album', () => {
    expect(wishFromSearch('Slowdive - Pygmalion')).toEqual({ artist: 'Slowdive', album: 'Pygmalion' })
    expect(wishFromSearch(' Cocteau Twins – Treasure ')).toEqual({ artist: 'Cocteau Twins', album: 'Treasure' })
    expect(wishFromSearch('A-ha - Hunting High and Low')).toEqual({ artist: 'A-ha', album: 'Hunting High and Low' })
    expect(wishFromSearch('zzz unknown')).toEqual({ artist: '', album: 'zzz unknown' })
  })
})
