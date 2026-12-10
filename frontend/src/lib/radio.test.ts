import { describe, expect, it } from 'vitest'
import type { Song } from '../api/subsonic'
import { artistKey, coPlayAffinity, pickRadio, seededRng, type RadioInput } from './radio'
import type { Scrobble } from './stats'

const NOW = 1_800_000_000
const song = (artist: string, album: number, n: number, extra: Partial<Song> = {}): Song => ({
  id: `${artist}-${album}-${n}`,
  title: `${artist} song ${album}.${n}`,
  album: `${artist} ${album}`,
  albumId: `${artist}-${album}`,
  artist,
  duration: 200,
  ...extra,
})
// Eight artists, two albums of five songs each.
const ARTISTS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
const library = ARTISTS.flatMap((a) => [0, 1].flatMap((al) => [0, 1, 2, 3, 4].map((n) => song(a, al, n))))
const play = (uts: number, artist: string, track = 'x'): Scrobble => ({ uts, artist, album: '', track })

function input(over: Partial<RadioInput> = {}): RadioInput {
  const seed = library[0]!
  return {
    seed: { name: seed.title, songs: [seed] },
    songs: library,
    albums: new Map(),
    rows: [],
    playsOf: () => 0,
    ratingOf: () => 0,
    queue: [seed],
    count: 20,
    now: NOW,
    rng: seededRng(1),
    ...over,
  }
}

describe('coPlayAffinity', () => {
  it('counts artists played within 30 minutes of each other as one session', () => {
    // Newest first: A and B together, then C alone two hours earlier.
    const rows = [play(NOW, 'A'), play(NOW - 600, 'b'), play(NOW - 8000, 'C')]
    const aff = coPlayAffinity(rows)
    expect(aff('a', 'b')).toBe(1)
    expect(aff('a', 'c')).toBe(0)
  })
})

describe('pickRadio', () => {
  it('is deterministic for one rng seed', () => {
    const ids = (seed: number) => pickRadio(input({ rng: seededRng(seed) })).map((s) => s.id)
    expect(ids(7)).toEqual(ids(7))
    expect(ids(7)).not.toEqual(ids(8))
  })

  it('ranks artists you play in the same sessions as the seed first', () => {
    const rows = [0, 1, 2, 3].flatMap((i) => [play(NOW - 9 * 86400 - i * 9000, 'A'), play(NOW - 9 * 86400 - i * 9000 - 300, 'F')])
    const picks = pickRadio(input({ rows, rng: () => 0.5 }))
    expect(picks.slice(0, 4).map((s) => s.artist)).toContain('F')
    expect(picks.filter((s) => s.artist === 'F').length).toBeGreaterThanOrEqual(picks.filter((s) => s.artist === 'H').length)
  })

  it('keeps every artist to two in any ten, counting the queue, and never repeats an artist back to back', () => {
    const queue = [library[0]!]
    const picks = pickRadio(input({ queue, count: 30 }))
    expect(picks).toHaveLength(30)
    const all = [...queue, ...picks]
    for (let i = 0; i + 10 <= all.length; i++) {
      const counts = new Map<string, number>()
      for (const s of all.slice(i, i + 10)) counts.set(s.artist, (counts.get(s.artist) ?? 0) + 1)
      expect(Math.max(...counts.values())).toBeLessThanOrEqual(2)
    }
    for (let i = 1; i < all.length; i++) expect(all[i]!.artist).not.toBe(all[i - 1]!.artist)
    expect(new Set(picks.map((s) => artistKey(s.artist))).size).toBeGreaterThanOrEqual(5)
  })

  it('skips queued songs and other copies of them, and sinks songs played in the last two days', () => {
    const copy = song('A', 9, 0, { title: library[1]!.title, id: 'compilation-copy' })
    const recent = library.find((s) => s.artist === 'B')!
    const rows = [play(NOW - 3600, 'B', recent.title)]
    const picks = pickRadio(input({ songs: [...library, copy], queue: [library[0]!, library[1]!], rows, count: 78 }))
    const ids = picks.map((s) => s.id)
    expect(ids).not.toContain(library[0]!.id)
    expect(ids).not.toContain(library[1]!.id)
    expect(ids).not.toContain('compilation-copy')
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(78)
    expect(ids.indexOf(recent.id)).toBeGreaterThan(60)
  })

  it('mixes songs you play with ones you have not, mostly the familiar ones', () => {
    const played = new Set(library.filter((_, i) => i % 2).map((s) => s.id))
    const picks = pickRadio(input({ playsOf: (s) => (played.has(s.id) ? 3 : 0), count: 30 }))
    const familiar = picks.filter((s) => played.has(s.id)).length
    expect(familiar).toBeGreaterThan(15)
    expect(familiar).toBeLessThan(30)
  })

  it('still plays a one-artist library, alternating its albums', () => {
    const solo = library.filter((s) => s.artist === 'A')
    const all = [library[0]!, ...pickRadio(input({ songs: solo, count: 6 }))]
    expect(all).toHaveLength(7)
    for (let i = 1; i < all.length; i++) expect(all[i]!.albumId).not.toBe(all[i - 1]!.albumId)
  })
})
