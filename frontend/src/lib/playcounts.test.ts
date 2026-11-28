import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { countsFromLastfm } from './playcounts'

const al = (id: string, artist: string, name: string, extra: Partial<Album> = {}): Album => ({ id, artist, name, songCount: 1, duration: 1, ...extra })

describe('countsFromLastfm', () => {
  it('adds up editions, uses MusicBrainz ids, and lists what is not in the library', () => {
    const lib = [al('crest', 'Bladee & Ecco2k', 'Crest', { artists: [{ id: '1', name: 'Bladee' }, { id: '2', name: 'Ecco2k' }] }), al('fool', 'Bladee', 'The Fool', { musicBrainzId: 'mb-fool' })]
    const { counts, unmatched } = countsFromLastfm(
      [
        { artist: 'Bladee & Ecco2k', name: 'Crest', playcount: 400 },
        { artist: 'Bladee', name: 'Crest', playcount: 386 },
        { artist: 'bladee', name: 'Fool (2021)', mbid: 'mb-fool', playcount: 729 },
        { artist: 'Buckshot', name: 'Fever', playcount: 452 },
      ],
      lib,
    )
    expect(Object.fromEntries(counts)).toEqual({ crest: 786, fool: 729 })
    expect(unmatched.map((u) => u.name)).toEqual(['Fever'])
  })
})
