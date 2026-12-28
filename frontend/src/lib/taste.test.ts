import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { keyOf } from './people'
import { SCENES } from './scenes'
import type { Scrobble } from './stats'
import { isWide, nicheTags, tagKey, tasteFor, tasteOf } from './taste'

const NOW = 1_800_000_000
const album = (artist: string, tag = 'Hip Hop', n = 0): Album => ({ id: `${artist}-${n}`, name: `${artist} ${n}`, artist, artistId: artist, songCount: 10, duration: 2000, genre: tag })
const song = (artist: string, title: string, on = artist): Song => ({ id: `${artist}-${title}`, title, artist, artistId: artist, album: '', albumId: `${on}-0`, duration: 200 })
/** `n` evenings of these artists in a row. */
const nights = (artists: string[], n: number, from = 0): Scrobble[] => Array.from({ length: n }, (_, i) => artists.map((artist, k) => ({ uts: NOW - (from + i) * 86400 - k * 240, artist, album: '', track: 't' + k }))).flat()

describe('scenes', () => {
  it('names each once, in lower case, with people in it', () => {
    expect(new Set(SCENES.map((s) => s.name)).size).toBe(SCENES.length)
    for (const s of SCENES) {
      expect(s.name).toBe(s.name.toLowerCase())
      expect(s.artists.length, s.name).toBeGreaterThan(4)
      expect(new Set(s.artists.map(keyOf)).size, s.name).toBe(s.artists.length)
    }
    const names = SCENES.map((s) => s.name)
    for (const name of ['hyperpop', 'electropop', 'indie rap', 'underground rap', 'hexd']) expect(names).toContain(name)
  })
})

describe('tags', () => {
  it('reads spellings as one and drops the wide ones', () => {
    expect(tagKey('Hip-Hop')).toBe(tagKey('hip hop'))
    expect(nicheTags({ genre: 'Hip Hop', genres: [{ name: 'Hip Hop' }, { name: 'Cloud Rap' }, { name: 'cloud-rap' }] })).toEqual(['cloudrap'])
    expect(isWide('Rap') && isWide('Electronic') && !isWide('Shoegaze')).toBe(true)
  })
})

describe('taste', () => {
  const albums = ['A', 'B', 'C', 'D'].map((a) => album(a))
  it('binds by songs together, by title guests and joint credits too, and not by a wide tag', () => {
    const t = tasteOf([...albums, album('A & C', 'Hip Hop', 1)], [song('A', 'one (feat. B)'), song('A', 'two (feat. B)'), song('D', 'alone')])
    expect(t.bond('a', 'b').songs).toBeGreaterThan(0.5)
    expect(t.bond('b', 'a')).toEqual(t.bond('A', 'B'))
    expect(t.near('a', 'd')).toBe(0)
    expect(t.near('a', 'a')).toBe(0)
    expect(t.around('a')[0]!.key).toBe('b')
    expect(t.people('A & C')).toEqual(['a', 'c'])
    expect(t.nameOf('b')).toBe('B')
  })

  it('binds by being played in the same sessions, more the more often', () => {
    const t = tasteOf(albums, [], [...nights(['A', 'B'], 12), ...nights(['C', 'D'], 1, 20), ...nights(['C'], 6, 30)])
    expect(t.bond('a', 'b').plays).toBeGreaterThan(0.6)
    expect(t.bond('c', 'd').plays).toBeLessThan(0.2)
    expect(t.bond('a', 'c').plays).toBe(0)
    // Of a name only the history has, as well.
    expect(tasteOf(albums, [], nights(['A', 'Stranger'], 8)).near('stranger', 'a')).toBeGreaterThan(0.4)
  })

  it('puts the known in their scenes, and the unknown where their company is', () => {
    const lib = ['Bladee', 'Ecco2k', 'Thaiboy Digital', 'Nobody Knows', 'Bon Iver'].map((a) => album(a))
    const songs = lib.flatMap((a) => Array.from({ length: 8 }, (_, i) => song(a.artist, `${i}${a.artist === 'Nobody Knows' && i < 4 ? ' (feat. Bladee)' : ''}`)))
    const t = tasteOf(lib, songs)
    expect(t.scenesOf('Bladee').map(([s]) => s)).toContain('drain')
    expect(t.scenesOf('Nobody Knows').map(([s]) => s)).toContain('drain')
    expect(t.fitOf(lib[3]!, 'drain')).toBeGreaterThan(0.3)
    expect(t.fitOf(lib[4]!, 'drain')).toBe(0)
    const drain = t.scenes.find((s) => s.name === 'drain')!
    expect(drain.artists.map((a) => a.name)).toEqual(expect.arrayContaining(['Bladee', 'Ecco2k', 'Thaiboy Digital', 'Nobody Knows']))
    // One artist is no scene to play from.
    expect(t.scenes.map((s) => s.name)).not.toContain('indie folk')
  })

  it('is the same whatever the order, and has nothing to say of nothing', () => {
    const songs = [song('A', 'x (feat. B)'), song('C', 'y (feat. D)')]
    const [x, y] = [tasteOf(albums, songs), tasteOf([...albums].reverse(), [...songs].reverse())]
    expect(y.around('a')).toEqual(x.around('a'))
    expect(tasteOf([]).scenes).toEqual([])
    expect(tasteOf([]).near('a', 'b')).toBe(0)
    // A compilation binds nobody.
    expect(tasteOf([album('Various Artists')], [song('A', 'x', 'Various Artists'), song('B', 'y', 'Various Artists')]).near('a', 'b')).toBe(0)
  })

  it('is worked out once, and again only when enough is new', () => {
    const rows = nights(['A', 'B'], 1000)
    const t = tasteFor(albums, undefined, rows)
    expect(tasteFor(albums, undefined, [{ uts: NOW + 60, artist: 'C', album: '', track: 'x' }, ...rows])).toBe(t)
    expect(tasteFor(albums, undefined, [...nights(['C', 'D'], 20, -30), ...rows])).not.toBe(t)
    expect(tasteFor([...albums], undefined, rows)).not.toBe(t)
  })
})
