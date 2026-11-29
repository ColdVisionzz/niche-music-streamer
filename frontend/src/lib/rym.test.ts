import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { parseRym, planImport, type RymEntry } from './rym'

const al = (id: string, artist: string, name: string, extra: Partial<Album> = {}): Album => ({ id, artist, name, songCount: 2, duration: 1, ...extra })
const rym = (artist: string, title: string, rating = 4): RymEntry => ({ artist, title, rating })
const matched = (entries: RymEntry[], albums: Album[]) =>
  Object.fromEntries(planImport(entries, albums).assign.map((a) => [`${a.entry.artist} — ${a.entry.title}`, a.album.id]))

describe('parseRym', () => {
  it('reads the export and keeps half-star ratings', () => {
    const text = '﻿[{"artist":"100 gecs","title":"1000 gecs","rating":4.5,"format":"Digital","rym_url":"https://rateyourmusic.com/x"}]'
    expect(parseRym(text)).toEqual([{ artist: '100 gecs', title: '1000 gecs', rating: 4.5, url: 'https://rateyourmusic.com/x' }])
  })

  it('refuses anything else with a readable message', () => {
    expect(() => parseRym('artist,title')).toThrow('not a JSON file')
    expect(() => parseRym('{"a":1}')).toThrow('JSON array')
    expect(() => parseRym('[{"artist":"a","title":"b","rating":4.3}]')).toThrow('half steps')
    expect(() => parseRym('[{"artist":"a","title":"b","rating":0}]')).toThrow('half steps')
    expect(() => parseRym('[{"artist":"","title":"b","rating":4}]')).toThrow('no artist or title')
  })
})

describe('planImport', () => {
  // Real pairs from the owner's export and library.
  const library = [
    al('weezer', 'Weezer', 'Blue Album'),
    al('persona', 'Shoji Meguro', 'Persona 3 Portable [Original Soundtrack]'),
    al('carti', 'Playboi Carti', 'MUSIC - SORRY 4 DA WAIT'),
    al('brat', 'Charli XCX', 'BRAT (signed)'),
    al('nujabes', 'Nujabes', 'Samurai Champloo Music Records: Departure'),
    al('jamiroquai', 'Jamiroquai', 'Traveling Without Moving'),
    al('makoto', 'Makoto', 'Wave / Jupiters Field'),
    al('beagle', 'Himiko Kikuchi', 'FLYING BEAGLE'),
    al('crest', 'Bladee & Ecco2k', 'Crest', { artists: [{ id: '1', name: 'Bladee' }, { id: '2', name: 'Ecco2k' }] }),
    al('gecs', '100 gecs', '1000 gecs'),
  ]

  it('matches through aliases, credits, edition suffixes and small spelling differences', () => {
    const entries = [
      rym('Weezer', 'Weezer [Blue Album]'),
      rym('目黒将司 [Shoji Meguro] / 藤田真由美 [Mayami Fujita]', 'Persona 3 Portable'),
      rym('Playboi Carti', 'Music'),
      rym('Charli xcx', 'Brat'),
      rym('Nujabes / Fat Jon', 'Samurai Champloo Music Record: Departure'),
      rym('Jamiroquai', 'Travelling Without Moving'),
      rym('Mokoto', 'Wave / Jupiters Field'),
      rym('Ecco2k', 'Crest'),
      rym('100 gecs', '1000 gecs', 4.5),
    ]
    const m = matched(entries, library)
    expect(m).toEqual({
      'Weezer — Weezer [Blue Album]': 'weezer',
      '目黒将司 [Shoji Meguro] / 藤田真由美 [Mayami Fujita] — Persona 3 Portable': 'persona',
      'Playboi Carti — Music': 'carti',
      'Charli xcx — Brat': 'brat',
      'Nujabes / Fat Jon — Samurai Champloo Music Record: Departure': 'nujabes',
      'Jamiroquai — Travelling Without Moving': 'jamiroquai',
      'Mokoto — Wave / Jupiters Field': 'makoto',
      'Ecco2k — Crest': 'crest',
      '100 gecs — 1000 gecs': 'gecs',
    })
    expect(planImport(entries, library).assign.find((a) => a.album.id === 'gecs')!.rating).toBe(4.5)
  })

  it('falls back to a unique long title, and lists those matches for a check', () => {
    const p = planImport([rym('菊池ひみこ', 'Flying Beagle')], library)
    expect(p.assign.map((a) => a.album.id)).toEqual(['beagle'])
    expect(p.byTitleOnly.map((x) => x.album.id)).toEqual(['beagle'])
  })

  it('never matches on a short or shared title alone', () => {
    const lib = [al('a', 'Bladee', 'Crest'), al('b', 'X', 'Music'), al('c', 'Y', 'Music')]
    const p = planImport([rym('Someone Else', 'Crest'), rym('Z', 'Music')], lib)
    expect(p.assign).toEqual([])
    expect(p.unmatched).toHaveLength(2)
  })

  it('skips matches to single-track albums and lists them', () => {
    const lib = [al('one', 'Bladee', 'Be Nice 2 Me', { songCount: 1 }), al('two', 'Bladee', 'Eversince')]
    const p = planImport([rym('Bladee', 'Be Nice 2 Me'), rym('Bladee', 'Eversince')], lib, { one: { rating: 2 } })
    expect(p.assign.map((a) => a.album.id)).toEqual(['two'])
    expect(p.singles.map((x) => x.album.id)).toEqual(['one'])
    expect(p.overwrites).toEqual([])
  })

  it('reports the ratings it would change', () => {
    const p = planImport([rym('100 gecs', '1000 gecs', 4.5)], library, { gecs: { rating: 3 } })
    expect(p.overwrites.map((o) => [o.album.id, o.from, o.to])).toEqual([['gecs', 3, 4.5]])
  })
})

describe('matchLibrary with shared albums (play counts)', () => {
  it('gives every edition to the one album, so their counts can add up', async () => {
    const { matchLibrary } = await import('./matchLibrary')
    const lib = [al('crest', 'Bladee & Ecco2k', 'Crest', { artists: [{ id: '1', name: 'Bladee' }, { id: '2', name: 'Ecco2k' }] }), al('doom', 'MF DOOM', 'Operation: Doomsday')]
    const items = [
      { artist: 'Bladee & Ecco2k', title: 'Crest' },
      { artist: 'Bladee', title: 'Crest' },
      { artist: 'MF DOOM', title: 'Operation: Doomsday (Complete)' },
    ]
    expect(matchLibrary(items, lib, true).pairs.map(([a, i]) => `${a.id}<-${i.artist}`)).toEqual(['crest<-Bladee & Ecco2k', 'crest<-Bladee', 'doom<-MF DOOM'])
    // One-to-one mode (the RYM import) keeps only the exact match for Crest.
    expect(matchLibrary(items, lib).pairs.filter(([a]) => a.id === 'crest')).toHaveLength(1)
  })
})
