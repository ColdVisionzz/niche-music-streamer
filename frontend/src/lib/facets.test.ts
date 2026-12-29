import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { albumGenres, decadeOf, facetAlbums, isFullAlbum, parseAlbumFilter } from './facets'

const al = (name: string, artist: string, extra: Partial<Album> = {}): Album => ({ id: `${artist}/${name}`, name, artist, songCount: 2, duration: 1, ...extra })
const names = (xs: Album[]) => xs.map((a) => a.name)

const lib = [
  al('Loveless', 'My Bloody Valentine', { year: 1991, genre: 'Shoegaze' }),
  al('Souvlaki', 'Slowdive', { year: 1993, genre: 'Shoegaze', genres: [{ name: 'shoegaze' }, { name: 'Dream Pop' }] }),
  al('Heaven or Las Vegas', 'Cocteau Twins', { year: 1990, genre: 'dream pop' }),
  al('Pygmalion', 'Slowdive', { year: 1995, genre: 'Ambient; Shoegaze' }),
  al('Illmatic', 'Nas', { year: 1994, genre: 'Hip-Hop' }),
  al('Everything Is Alive', 'Slowdive', { originalReleaseDate: { year: 2023 }, year: 2024, genre: 'Shoegaze' }),
  al('Untagged', 'Nobody'),
]

describe('albumGenres and decadeOf', () => {
  it('merges the genre list and the tag, ignoring case, first spelling wins', () => {
    expect(albumGenres(lib[1]!)).toEqual(['shoegaze', 'Dream Pop'])
    expect(albumGenres(lib[3]!)).toEqual(['Ambient', 'Shoegaze'])
    expect(albumGenres(lib[6]!)).toEqual([])
  })
  it('takes the decade from the original release, and none when undated', () => {
    expect(decadeOf(lib[0]!)).toBe(1990)
    expect(decadeOf(lib[5]!)).toBe(2020)
    expect(decadeOf(lib[6]!)).toBeUndefined()
  })
})

describe('facetAlbums', () => {
  it('passes everything through, in order, with no filter', () => {
    const r = facetAlbums(lib, { q: '', genre: '' })
    expect(names(r.albums)).toEqual(names(lib))
    expect(r.scenes).toEqual([]) // nobody asked for them
    expect(r.decades.map((d) => [d.label, d.count])).toEqual([['1990s', 5], ['2020s', 1]])
  })
  it('combines a scene and a decade; each row counts with the other applied', () => {
    const scenes = (id: string) => (id.startsWith('Slowdive/') ? ['shoegaze', 'dream pop'] : id.startsWith('My Bloody') ? ['shoegaze'] : id.startsWith('Nas/') ? ['boom bap'] : [])
    const r = facetAlbums(lib, { q: '', genre: '', scene: 'shoegaze', decade: 1990 }, scenes)
    expect(names(r.albums)).toEqual(['Loveless', 'Souvlaki', 'Pygmalion'])
    expect(r.decades.map((d) => [d.key, d.count])).toEqual([[1990, 3], [2020, 1]]) // shoegaze per decade
    expect(r.scenes.map((g) => [g.key, g.count])).toEqual([['shoegaze', 3], ['dream pop', 2], ['boom bap', 1]]) // 90s per scene
  })
  it('still takes a genre tag from a link', () => {
    expect(names(facetAlbums(lib, { q: '', genre: 'dream pop' }).albums)).toEqual(['Souvlaki', 'Heaven or Las Vegas'])
  })
  it('matches text over album, artist and genre', () => {
    expect(names(facetAlbums(lib, { q: 'slowdive', genre: '' }).albums)).toEqual(['Souvlaki', 'Pygmalion', 'Everything Is Alive'])
    expect(names(facetAlbums(lib, { q: 'hip hop', genre: '' }).albums)).toEqual(['Illmatic'])
  })
  it('keeps a chosen chip that matches nothing, at 0', () => {
    const r = facetAlbums(lib, { q: 'illmatic', genre: '', scene: 'shoegaze', decade: 2020 })
    expect(r.albums).toEqual([])
    expect(r.scenes.find((g) => g.key === 'shoegaze')?.count).toBe(0)
    expect(r.decades.find((d) => d.key === 2020)?.count).toBe(0)
  })
})

describe('parseAlbumFilter', () => {
  it('reads the query, lowercasing the genre and rounding the decade', () => {
    expect(parseAlbumFilter(new URLSearchParams('q=love&genre=Dream+Pop&decade=1997'))).toEqual({ q: 'love', genre: 'dream pop', scene: '', decade: 1990 })
    expect(parseAlbumFilter(new URLSearchParams('decade=abc'))).toEqual({ q: '', genre: '', scene: '', decade: undefined })
  })

  it('a full album: by its release type, else by title and length', () => {
    const is = (name: string, songCount: number, minutes: number, releaseTypes?: string[]) => isFullAlbum({ name, songCount, duration: minutes * 60, releaseTypes })
    expect(is('Loveless', 11, 48)).toBe(true)
    expect(is('Only Shallow', 1, 4)).toBe(false)
    expect(is('Tremolo', 4, 19)).toBe(false)
    expect(is('Dopesmoker', 1, 63)).toBe(true) // one track, but an hour of it
    expect(is('Pink Flag', 21, 36)).toBe(true)
    // The tag wins over the length, both ways.
    expect(is('Short One', 5, 20, ['Album'])).toBe(true)
    expect(is('Remixes', 9, 50, ['Single', 'Remix'])).toBe(false)
    expect(is('Long Ones', 8, 40, ['EP'])).toBe(false)
    expect(is('Live Set', 12, 70, ['Live'])).toBe(true)
    // Store titles.
    expect(is('Song - Single', 8, 31)).toBe(false)
    expect(is('Glider EP', 7, 31)).toBe(false)
    expect(is('Deep', 9, 40)).toBe(true)
    expect(is('Every Single', 12, 45)).toBe(true)
    expect(is('The EP', 12, 45)).toBe(true)
  })
})
