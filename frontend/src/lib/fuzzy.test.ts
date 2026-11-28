import { describe, expect, it } from 'vitest'
import type { Album } from '../api/subsonic'
import { fuzzy, mergeHits, searchLocal } from './fuzzy'

const al = (id: string, name: string, artist: string, artistId = artist): Album => ({ id, name, artist, artistId, songCount: 1, duration: 1 })

describe('fuzzy', () => {
  it('matches a prefix and reports the matched characters', () => {
    expect(fuzzy('mach', 'Machine Girl')?.indices).toEqual([0, 1, 2, 3])
  })

  it('matches a subsequence, ignoring case and accents', () => {
    expect(fuzzy('mchn grl', 'Machine Girl')).not.toBeNull()
    expect(fuzzy('bjork', 'Björk')?.indices).toEqual([0, 1, 2, 3, 4])
    expect(fuzzy('xyz', 'Machine Girl')).toBeNull()
    expect(fuzzy('   ', 'anything')).toBeNull()
  })

  it('prefers word starts and consecutive runs', () => {
    const score = (t: string) => fuzzy('gir', t)!.score
    expect(score('Machine Girl')).toBeGreaterThan(score('Virgin Recordings')) // g-i-r scattered
    expect(fuzzy('girl', 'Machine Girl')!.indices).toEqual([8, 9, 10, 11]) // the word, not "g...i...r...l" earlier
  })

  it('rejects letters scattered mid-word, keeps acronyms and skipped letters', () => {
    expect(fuzzy('mach', 'summer reach')).toBeNull()
    expect(fuzzy('mgu', 'MG Ultra')).not.toBeNull() // word starts
    expect(fuzzy('blde', 'Bladee')).not.toBeNull() // a skipped letter
    expect(fuzzy('mach', 'Machine Girl')!.score).toBeGreaterThan(fuzzy('mach', 'Marcelinho MeteBala')!.score)
  })

  it('maps indices back through characters that fold to several', () => {
    expect(fuzzy('fi', 'ﬁve')?.indices).toEqual([0])
  })
})

describe('searchLocal', () => {
  const lib = [al('a1', 'MG Ultra', 'Machine Girl'), al('a2', 'WLFGRL', 'Machine Girl'), al('a3', 'Homogenic', 'Björk'), al('a4', 'Machinedrum Mix', 'Other')]

  it('finds artists once each, and albums by title or artist', () => {
    const hits = searchLocal(lib, 'mach')
    expect(hits.filter((h) => h.kind === 'artist').map((h) => h.title)).toEqual(['Machine Girl'])
    expect(hits.filter((h) => h.kind === 'album').map((h) => h.id).sort()).toEqual(['a1', 'a2', 'a4'])
  })
})

describe('mergeHits', () => {
  it('puts the server results first within each kind and drops duplicates', () => {
    const local = searchLocal([al('a1', 'MG Ultra', 'Machine Girl'), al('a9', 'Machina', 'X')], 'mach')
    const server = { artist: [{ id: 'Machine Girl', name: 'Machine Girl', albumCount: 2 }], album: [al('a1', 'MG Ultra', 'Machine Girl')], song: [] }
    const merged = mergeHits(local, server)
    expect(merged.map((h) => `${h.kind}:${h.id}`)).toEqual(['artist:Machine Girl', 'album:a1', 'album:a9'])
  })
})
