import { describe, expect, it } from 'vitest'
import type { Album, Song } from '../api/subsonic'
import { trackKeys } from './normalise'
import { artistKey, pickRadio, playedBeside, seededRng, similarAlbums, type RadioInput } from './radio'
import type { Scrobble } from './stats'
import { tasteOf } from './taste'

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
    taste: tasteOf([...(over.albums ?? new Map()).values()] as Album[], over.songs, over.rows),
    ...over,
  }
}

describe('playedBeside', () => {
  const at = (n: number, artist: string, track: string) => play(NOW - n * 240, artist, track)
  const key = (artist: string, title: string) => trackKeys(artist, title).base
  it('finds the songs played around a song more than once, and not what is always on', () => {
    const rows = [0, 40, 80].flatMap((n) => [at(n, 'A', 'one'), at(n + 1, 'B', 'two'), at(n + 2, 'C', 'pop')])
    rows.push(...Array.from({ length: 30 }, (_, i) => at(200 + i * 20, 'C', 'pop')), at(1000, 'A', 'one'), at(1001, 'D', 'chance'))
    const near = playedBeside(rows, [key('A', 'one')])
    expect(near.get(key('B', 'two'))!.near).toBeGreaterThan(2 * near.get(key('C', 'pop'))!.near)
    expect(near.has(key('D', 'chance'))).toBe(false)
    expect(near.has(key('A', 'one'))).toBe(false)
  })
  it('stops where the listening did', () => {
    const rows = [0, 1000, 2000].flatMap((n) => [at(n, 'A', 'one'), at(n + 10, 'B', 'two')])
    expect(playedBeside(rows, [key('A', 'one')]).size).toBe(0)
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

  it('follows every seed artist, as a mix seeds it', () => {
    // G shares sessions with B only; the seed is A and B.
    const rows = [0, 1, 2, 3].flatMap((i) => [play(NOW - 9 * 86400 - i * 9000, 'B'), play(NOW - 9 * 86400 - i * 9000 - 300, 'G')])
    const seed = [library[0]!, library[10]!]
    const picks = pickRadio(input({ seed: { name: 'mix 1', songs: seed }, queue: seed, rows, rng: () => 0.5 }))
    expect(picks.slice(0, 4).map((s) => s.artist)).toContain('G')
  })

  it('stays on the albums of a mix until their songs run out, then goes on', () => {
    const within = ['B-0', 'C-0', 'D-0']
    const picks = pickRadio(input({ seed: { name: 'mix', songs: [library[10]!], within }, queue: [library[10]!], count: 20 }))
    expect(picks).toHaveLength(20)
    expect(picks.slice(0, 14).every((s) => within.includes(s.albumId))).toBe(true) // 15 songs less the seed
    expect(picks.slice(14).some((s) => within.includes(s.albumId))).toBe(false)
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

describe('pickRadio: tuning, styles, skips and reasons', () => {
  const played = new Set(library.filter((_, i) => i % 2).map((s) => s.id))
  const playsOf = (s: Song) => (played.has(s.id) ? 3 : 0)
  const share = (tune: RadioInput['tune']) => pickRadio(input({ playsOf, tune, count: 30 })).filter((s) => !played.has(s.id)).length

  it('goes from what you know to what you do not', () => {
    expect(share('familiar')).toBeLessThan(6)
    expect(share('balanced')).toBeGreaterThan(share('familiar'))
    expect(share('new')).toBeGreaterThan(18)
  })

  it('follows every genre and mood of the seed, a rare one over a common one', () => {
    const albums = new Map<string, Partial<Album>>(ARTISTS.flatMap((a) => [0, 1].map((n) => [`${a}-${n}`, { genre: 'Rock' }] as [string, Partial<Album>])))
    albums.set('A-0', { genre: 'Rock', genres: [{ name: 'Rock' }, { name: 'Shoegaze' }], moods: ['Dreamy'] })
    albums.set('G-1', { genre: 'Pop', genres: [{ name: 'Pop' }, { name: 'shoegaze' }] })
    albums.set('H-1', { genre: 'Pop', moods: ['dreamy'] })
    const picks = pickRadio(input({ albums, rng: () => 0.5, count: 4 }))
    expect(picks.map((s) => s.albumId)).toEqual(expect.arrayContaining(['G-1', 'H-1']))
  })

  it('holds back what was skipped', () => {
    const first = pickRadio(input({ rng: () => 0.5, count: 1 }))[0]!
    const skips = { [first.id]: { n: 1, at: NOW - 60, artist: artistKey(first.artist) } }
    const again = pickRadio(input({ rng: () => 0.5, count: 40, skips })).map((s) => s.id)
    expect(again.slice(0, 20)).not.toContain(first.id)
  })

  it('says why each song is there', () => {
    const rows = [0, 1, 2, 3].flatMap((i) => [play(NOW - 9 * 86400 - i * 9000, 'A'), play(NOW - 9 * 86400 - i * 9000 - 300, 'F')])
    const why = new Map<string, string>()
    const albums = new Map<string, Partial<Album>>([['A-0', { genre: 'Dub' }], ['C-1', { genre: 'Dub' }], ['D-0', { genre: 'Polka' }]])
    const picks = pickRadio(input({ rows, albums, why, rng: () => 0.5, playsOf: (s) => (s.artist === 'F' ? 12 : 0), count: 20 }))
    const of = (artist: string, albumId?: string) => why.get(picks.find((s) => s.artist === artist && (!albumId || s.albumId === albumId))!.id)
    expect(of('F')).toBe('you play them together · 12 plays')
    expect(of('A')).toBe('more A · new to you')
    expect(of('C', 'C-1')).toBe('dub · new to you')
    expect(why.size).toBe(picks.length)
  })
})

describe('pickRadio: people and scenes', () => {
  // Three known hyperpop artists and three of indie folk, all tagged the same, and Newcomer on songs with one of the first.
  const names = ['100 gecs', 'SOPHIE', 'Dorian Electra', 'Bon Iver', 'Big Thief', 'Fleet Foxes', 'Newcomer']
  const albums = names.flatMap((artist) => [0, 1].map((n) => ({ id: `${artist}-${n}`, name: `${artist} ${n}`, artist, artistId: artist, songCount: 5, duration: 1000, genre: 'Pop' }) as Album))
  const songs = names.flatMap((a) => [0, 1].flatMap((al) => [0, 1, 2, 3, 4].map((n) => song(a, al, n, { artistId: a, ...(a === 'Newcomer' && n < 3 && { title: `Newcomer ${al}.${n} (feat. SOPHIE)` }) }))))
  const taste = tasteOf(albums, songs)
  const base = { songs, albums: new Map(albums.map((a) => [a.id, a])), taste }
  const hyper = new Set(['100 gecs', 'SOPHIE', 'Dorian Electra', 'Newcomer'])

  it('plays a scene from the first song on, newcomers by their company, and goes on when it is out', () => {
    const why = new Map<string, string>()
    const picks = pickRadio(input({ ...base, seed: { name: 'hyperpop', songs: [], scene: 'hyperpop' }, queue: [], count: 50, why }))
    expect(picks).toHaveLength(50)
    expect(picks.slice(0, 40).every((s) => hyper.has(s.artist))).toBe(true)
    expect(picks.slice(0, 40).some((s) => s.artist === 'Newcomer')).toBe(true)
    expect([...why.values()].some((w) => w.startsWith('hyperpop'))).toBe(true)
    expect(pickRadio(input({ ...base, seed: { name: 'jazz', songs: [], scene: 'jazz' }, queue: [] }))).toEqual([])
  })

  it('keeps to the scene and the company of a song when its tag says nothing', () => {
    const seed = songs.find((s) => s.artist === 'SOPHIE')!
    const why = new Map<string, string>()
    const picks = pickRadio(input({ ...base, seed: { name: 'x', songs: [seed] }, queue: [seed], count: 7, why }))
    expect(picks.filter((s) => hyper.has(s.artist)).length).toBeGreaterThanOrEqual(6)
    expect(picks.filter((s) => s.artist === 'Newcomer').map((s) => why.get(s.id))).toContain('with SOPHIE · new to you')
  })

  it('picks the very song you play next to this one', () => {
    const [seed, next] = [songs.find((s) => s.artist === 'Bon Iver')!, songs.find((s) => s.artist === 'Fleet Foxes' && s.id.endsWith('1-3'))!]
    const rows = Array.from({ length: 8 }, (_, i) => [play(NOW - 9 * 86400 - i * 9000, seed.artist, seed.title), play(NOW - 9 * 86400 - i * 9000 - 300, next.artist, next.title)]).flat()
    const picks = pickRadio(input({ ...base, rows, taste: tasteOf(albums, songs, rows), seed: { name: 'x', songs: [seed] }, queue: [seed], count: 1, rng: () => 0.5 }))
    expect(picks[0]!.id).toBe(next.id)
  })
})

describe('similarAlbums', () => {
  const album = (id: string, artist: string, genre?: string, year?: number): Album => ({ id, name: id, artist, artistId: `ar-${artist}`, songCount: 10, duration: 2400, genre, year })
  const seed = album('seed', 'A', 'Rock', 1990)
  const none = () => 0
  const ids = (albums: Album[]) => albums.map((a) => a.id)

  it('leaves out the seed artist and albums that share no sessions and no genre', () => {
    const albums = [seed, album('a2', 'A', 'Rock', 1990), album('jazz', 'B', 'Jazz', 1990), album('rock', 'C', 'rock / Pop', 1970)]
    expect(ids(similarAlbums(seed, albums, none))).toEqual(['rock'])
    expect(similarAlbums(album('x', 'Z'), albums, none)).toEqual([])
    // A tag half the library has comes after one that says something.
    const gaze = { ...seed, genres: [{ name: 'Rock' }, { name: 'Shoegaze' }] }
    expect(ids(similarAlbums(gaze, [album('rock', 'B', 'Rock', 1990), album('gaze', 'C', 'Shoegaze', 1980)], none))).toEqual(['gaze', 'rock'])
  })

  it('ranks shared sessions over genre, genre over year, and nudges played and rated albums', () => {
    const aff = (a: string, b: string) => ([a, b].sort().join() === 'a,d' ? 0.6 : 0)
    const albums = [album('far', 'B', 'Rock', 1960), album('near', 'C', 'Rock', 1991), album('cosession', 'D', 'Jazz'), album('liked', 'E', 'Rock', 1960)]
    expect(ids(similarAlbums(seed, albums, aff, { ratingOf: (id) => (id === 'liked' ? 5 : 0) }))).toEqual(['cosession', 'near', 'liked', 'far'])
  })

  it('keeps two albums per artist and one copy of a title, ties by id, up to the count', () => {
    const albums = [album('b3', 'B', 'Rock'), album('b1', 'B', 'Rock'), album('b2', 'B', 'Rock'), { ...album('c1', 'C', 'Rock'), name: 'Same' }, { ...album('c2', 'C', 'Rock'), name: 'same' }]
    expect(ids(similarAlbums(seed, albums, none))).toEqual(['b1', 'b2', 'c1'])
    expect(similarAlbums(seed, albums, none, { count: 2 })).toHaveLength(2)
  })
})
