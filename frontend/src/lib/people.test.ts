import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { splitArtists } from './fuzzy'
import { artistIndex } from './library'
import { appearsOn, peopleOf, serverIdOf } from './people'

const al = (id: string, artist: string, extra: Partial<Album> = {}): Album => ({ id, name: id, artist, artistId: `id-${artist}`, songCount: 9, duration: 2000, ...extra })
const song = (id: string, albumId: string, artist: string, extra: Partial<Song> = {}): Song => ({ id, title: id, album: albumId, albumId, artist, artistId: `id-${artist}`, duration: 200, ...extra })
const albums = [
  al('gluee', 'Bladee'),
  al('e', 'Ecco2k'),
  al('crest', 'Bladee & Ecco2k', { artists: [{ id: 'id-Bladee & Ecco2k', name: 'Bladee & Ecco2k' }] }),
  al('good-luck', 'Bladee & Mechatok'),
  al('bookends', 'Simon & Garfunkel'),
  al('tupelo', 'Nick Cave & The Bad Seeds'),
  al('ghosteen', 'Nick Cave'),
  al('igor', 'Tyler, The Creator'),
  al('tigermilk', 'Belle & Sebastian'),
  al('total', 'SebastiAn'),
]
const people = peopleOf(albums)
const names = (artist: string, extra: Partial<Song> = {}) => people.ofSong(song('x', 'x', artist, extra)).map((p) => p.name)
const shown = (artist: string, extra: Partial<Song> = {}) => people.credit(song('x', 'x', artist, extra)).map((p) => (p.id ? `[${p.text}]` : p.text)).join('')

describe('a joint album', () => {
  const index = artistIndex(albums)
  it("is on each artist's page, with none for the two together", () => {
    expect(index.get('id-Bladee')!.albums.map((a) => a.id).sort()).toEqual(['crest', 'gluee', 'good-luck'])
    expect(index.get('id-Ecco2k')!.albums.map((a) => a.id).sort()).toEqual(['crest', 'e'])
    expect([...index.values()].map((a) => a.name)).not.toContain('Bladee & Ecco2k')
  })
  it('gives someone with no record of their own a page too', () => {
    expect(index.get('~mechatok')).toMatchObject({ name: 'Mechatok', albums: [{ id: 'good-luck' }] })
    // The server may know them from a song: the same page.
    expect(people.ofSong(song('x', 'x', 'Mechatok', { artistId: 'm1', artists: [{ id: 'm1', name: 'Mechatok' }] }))).toEqual([{ id: '~mechatok', name: 'Mechatok' }])
    expect(serverIdOf('~mechatok', [song('x', 'x', 'Mechatok', { artists: [{ id: 'm1', name: 'Mechatok' }] })])).toBe('m1')
  })
  it('links each name of its songs', () => {
    expect(people.credit(albums[2]!)).toEqual([{ text: 'Bladee', id: 'id-Bladee' }, { text: ' & ' }, { text: 'Ecco2k', id: 'id-Ecco2k' }])
  })
  it('leaves the albums as the server gave them', () => {
    const before = structuredClone(albums)
    artistIndex(albums)
    albums.forEach((a) => people.credit(a))
    expect(albums).toEqual(before)
    expect(index.get('id-Bladee')!.albums.find((a) => a.id === 'crest')!.artist).toBe('Bladee & Ecco2k')
  })
  it("isn't on the page of a guest its artist line names", () => {
    const list = [...albums, al('mix', 'Bladee feat. Ecco2k', { artists: [{ id: 'id-Bladee', name: 'Bladee' }, { id: 'id-Ecco2k', name: 'Ecco2k' }] })]
    expect(peopleOf(list).ofAlbum(list.at(-1)!).map((p) => p.name)).toEqual(['Bladee'])
  })
})

describe('credits', () => {
  it('keeps bands whole', () => {
    for (const band of ['Simon & Garfunkel', 'Nick Cave & The Bad Seeds', 'Tyler, The Creator', 'Belle & Sebastian', 'Earth, Wind & Fire', 'Iron and Wine', 'AC/DC']) expect(names(band)).toEqual([band])
  })
  it('splits lists, with names that have a comma in them', () => {
    expect(names('Tyler, The Creator & Bladee')).toEqual(['Tyler, The Creator', 'Bladee'])
    expect(names('Yung Lean, Thaiboy Digital & Bladee')).toEqual(['Yung Lean', 'Thaiboy Digital', 'Bladee'])
    expect(names('Bladee and Ecco2k')).toEqual(['Bladee', 'Ecco2k'])
  })
  it('shows "&" for the separators only tags use, and "feat." as it is', () => {
    const artists = [{ id: 'id-Bladee', name: 'Bladee' }, { id: 'id-Ecco2k', name: 'Ecco2k' }]
    expect(shown('Bladee • Ecco2k', { artists })).toBe('[Bladee] & [Ecco2k]')
    expect(shown('Bladee • Ecco2k • Yung Lean')).toBe('[Bladee], [Ecco2k] & [Yung Lean]')
    expect(shown('Bladee feat. Ecco2k', { artists })).toBe('[Bladee] feat. [Ecco2k]')
    expect(shown('Bladee', { artists })).toBe('[Bladee] & [Ecco2k]')
    expect(shown('Nobody', { artistId: undefined })).toBe('Nobody')
  })
  it('finds guests in the title', () => {
    expect(names('Bladee', { title: 'Obedient (feat. Ecco2k & Yung Lean)' })).toEqual(['Bladee', 'Ecco2k', 'Yung Lean'])
    expect(names('Bladee', { title: '6 ft Under' })).toEqual(['Bladee'])
  })
})

describe('appearsOn', () => {
  const songs = [
    song('own', 'e', 'Ecco2k', { year: 2019 }),
    song('joint', 'crest', 'Bladee & Ecco2k', { year: 2022 }),
    song('old', 'gluee', 'Bladee feat. Ecco2k', { year: 2014 }),
    song('new', 'cold', 'Bladee', { title: 'New (ft. Ecco2k)', year: 2023 }),
    song('none', 'gluee', 'Bladee'),
  ]
  it("has the songs on others' albums, newest first, and nothing from their own", () => {
    expect(appearsOn('id-Ecco2k', songs, new Set(['e', 'crest']), people).map((s) => s.id)).toEqual(['new', 'old'])
    expect(appearsOn('id-Bladee', songs, new Set(['crest', 'gluee', 'cold']), people)).toEqual([])
  })
})

describe('search', () => {
  it('gives the artists of a joint credit that the query names, else all', () => {
    const joint = [{ id: 'id-Bladee & Ecco2k', name: 'Bladee & Ecco2k', albumCount: 1 }]
    expect(splitArtists(joint, 'ecco', people).map((a) => a.id)).toEqual(['id-Ecco2k'])
    expect(splitArtists(joint, 'bladee & ecco2k', people).map((a) => a.id)).toEqual(['id-Bladee', 'id-Ecco2k'])
  })
})
