import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { fuzzy, mergeHits, searchLocal, searchMove, topResult, type Hit } from './fuzzy'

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

describe('searchMove', () => {
  const kinds = ['artist', 'artist', 'album', 'album', 'album', 'song', 'song'] as const
  const move = (active: number, key: string) => searchMove([...kinds], active, key)

  it('← and → move within a row and stop at its ends', () => {
    expect(move(0, 'ArrowRight')).toBe(1)
    expect(move(1, 'ArrowRight')).toBe(1)
    expect(move(3, 'ArrowLeft')).toBe(2)
    expect(move(2, 'ArrowLeft')).toBe(2)
  })

  it('← and → are left to the text field in the song list', () => {
    expect(move(5, 'ArrowRight')).toBeUndefined()
  })

  it('↑ and ↓ jump between sections and step through songs, wrapping', () => {
    expect(move(1, 'ArrowDown')).toBe(2) // artists → first album
    expect(move(3, 'ArrowDown')).toBe(5) // albums → first song
    expect(move(5, 'ArrowDown')).toBe(6)
    expect(move(6, 'ArrowDown')).toBe(0) // wrap
    expect(move(5, 'ArrowUp')).toBe(2) // first song → albums
    expect(move(4, 'ArrowUp')).toBe(0) // albums → artists
    expect(move(0, 'ArrowUp')).toBe(6) // wrap up into the songs: the last one
  })

  it('the top result is a section of its own', () => {
    const top = ['top', 'artist', 'artist', 'song'] as const
    expect(searchMove([...top], 0, 'ArrowRight')).toBe(0)
    expect(searchMove([...top], 0, 'ArrowDown')).toBe(1)
    expect(searchMove([...top], 1, 'ArrowUp')).toBe(0)
    expect(searchMove([...top], 0, 'ArrowUp')).toBe(3)
  })

  it('a single section still wraps', () => {
    expect(searchMove(['song', 'song'], 1, 'ArrowDown')).toBe(0)
    expect(searchMove(['album'], 0, 'ArrowDown')).toBe(0)
    expect(searchMove([], 0, 'ArrowDown')).toBeUndefined()
  })
})

describe('topResult', () => {
  const album = (title: string, sub = 'X'): Hit => ({ kind: 'album', id: title, title, sub, album: {} as Album })
  const song = (title: string, playCount = 0): Hit => ({ kind: 'song', id: title, title, sub: '', song: { playCount } as Song })
  const artist = (title: string): Hit => ({ kind: 'artist', id: title, title })

  it('a song named by its start beats albums that only contain the letters', () => {
    const hits = [album('Hollow Ground'), album('Hollowed'), song('Lowlight')]
    expect(topResult(hits, 'low')?.title).toBe('Lowlight')
    expect(topResult(hits, 'lowl')?.title).toBe('Lowlight')
  })

  it('whole name > start > word start > inside > scattered', () => {
    expect(topResult([song('Below'), song('A Lower Tone'), song('Lowest'), song('Low')], 'low')?.title).toBe('Low')
    expect(topResult([song('Below'), song('A Lower Tone'), song('Lowest')], 'low')?.title).toBe('Lowest')
    expect(topResult([song('Below'), song('A Lower Tone')], 'low')?.title).toBe('A Lower Tone')
    expect(topResult([song('l-o-w'), song('Below')], 'low')?.title).toBe('Below')
  })

  it('ties: artist, album, song, then the most played', () => {
    expect(topResult([song('Low'), album('Low'), artist('Low')], 'low')?.kind).toBe('artist')
    expect(topResult([song('Lowa', 1), song('Lowb', 9)], 'low')?.title).toBe('Lowb')
  })

  it('nothing for an album found by its artist alone, or no query', () => {
    expect(topResult([album('Souvlaki', 'Slowdive')], 'slowdive')).toBeUndefined()
    expect(topResult([song('Low')], ' ')).toBeUndefined()
  })
})
