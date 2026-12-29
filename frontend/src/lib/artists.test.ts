import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { arrangeArtists, artistPlays, latelyPlayed, LATELY, parseArtistSort } from './artists'
import { artistIndex } from './library'

const album = (id: string, artist: string, extra: Partial<Album> = {}): Album => ({ id, name: id, artist, artistId: artist, songCount: 9, duration: 2000, ...extra })
const NOW = 1_700_000_000
const list = [
  ...artistIndex([
    album('a1', 'Autechre', { genre: 'IDM', created: '2024-01-01' }),
    album('b1', 'Burial', { genre: 'Dubstep', created: '2026-01-01' }),
    album('b2', 'Burial', { genre: 'dubstep; Ambient', created: '2020-01-01' }),
    album('c1', 'Coil', { genre: 'Ambient', created: '2025-01-01' }),
    album('x1', 'Split', { artists: [{ id: 'Autechre', name: 'Autechre' }, { id: 'Coil', name: 'Coil' }] }),
  ]).values(),
]
const plays = artistPlays(list, [
  { albumId: 'b1', uts: NOW - 10, track: 't' },
  { albumId: 'a1', uts: NOW - LATELY - 5, track: 't' },
  { albumId: 'a1', uts: NOW - LATELY - 9, track: 't' },
  { albumId: 'x1', uts: NOW - 50, track: 't' },
], NOW)
const names = (q: Partial<Parameters<typeof arrangeArtists>[1]>) => arrangeArtists(list, { q: '', genre: '', sort: 'name', ...q }, plays).artists.map((a) => a.name)

describe('artistPlays', () => {
  it('adds up the plays of their albums, a shared album for each', () => {
    expect(plays.get('Autechre')).toEqual({ plays: 3, lately: 1, last: NOW - 50 })
    expect(plays.get('Coil')).toEqual({ plays: 1, lately: 1, last: NOW - 50 })
  })
  it('puts those played most lately in front, and only them', () => {
    expect(latelyPlayed(list, plays, 2).map((a) => a.name)).toEqual(['Autechre', 'Burial'])
    expect(latelyPlayed(list, new Map(), 2)).toEqual([])
  })
})

describe('arrangeArtists', () => {
  it('orders by name, plays, last heard, albums and newest album', () => {
    expect(names({})).toEqual(['Autechre', 'Burial', 'Coil'])
    expect(names({ sort: 'played' })).toEqual(['Autechre', 'Burial', 'Coil'])
    expect(names({ sort: 'heard' })).toEqual(['Burial', 'Autechre', 'Coil'])
    expect(names({ sort: 'albums' })).toEqual(['Autechre', 'Burial', 'Coil'])
    expect(names({ sort: 'added' })).toEqual(['Burial', 'Coil', 'Autechre'])
  })
  it('leaves out who was never heard when sorting by last heard', () => {
    expect(arrangeArtists(list, { q: '', genre: '', sort: 'heard' }, new Map([['Coil', plays.get('Coil')!]])).artists.map((a) => a.name)).toEqual(['Coil'])
  })
  it('turns each order round', () => {
    expect(names({ reverse: true })).toEqual(['Coil', 'Burial', 'Autechre'])
    expect(names({ sort: 'heard', reverse: true })).toEqual(['Autechre', 'Coil', 'Burial'])
    expect(names({ sort: 'added', reverse: true })).toEqual(['Autechre', 'Coil', 'Burial'])
  })
  it('filters by name, genre and scene, and counts an artist once per scene', () => {
    expect(names({ q: 'bur' })).toEqual(['Burial'])
    expect(names({ genre: 'ambient' })).toEqual(['Burial', 'Coil'])
    const scenes = (name: string) => (name === 'Burial' ? ['trip hop'] : name === 'Coil' ? [] : ['idm', 'trip hop'])
    const r = arrangeArtists(list, { q: '', genre: '', scene: 'idm', sort: 'name' }, undefined, scenes)
    expect(r.artists.map((a) => a.name)).toEqual(['Autechre'])
    expect(r.scenes.map((g) => [g.key, g.count])).toEqual([['trip hop', 2], ['idm', 1]])
  })
  it('reads an unknown saved sort as by name', () => {
    expect(parseArtistSort('nope')).toBe('name')
  })
})
