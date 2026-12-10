// Radio: endless play from a song, an album or an artist, picked from the
// library with local signals only: the seed's artist, the artists you play in the same
// sessions, genre, era, your plays and ratings. Navidrome's similar songs add a boost when it
// has them. Pure, so the keeper (components/Radio.tsx) and the tests share it.
import type { Album, Song } from '../api/subsonic'
import { trackKeys } from './normalise'
import type { Scrobble } from './stats'

export interface RadioSeed {
  /** Shown as "radio · name". */
  name: string
  /** Played first. */
  songs: Song[]
  /** The albums whose genre and era the station follows; the seed songs' albums when left out. */
  albumIds?: string[]
}

export interface RadioInput {
  seed: RadioSeed
  songs: Song[]
  /** Album genre and year by album id. */
  albums: Map<string, Pick<Album, 'genre' | 'year'>>
  /** The play history, newest first. */
  rows: Scrobble[]
  playsOf: (song: Song) => number
  /** Album rating, 0 when unrated. */
  ratingOf: (albumId: string) => number
  /** What is queued already: never picked again, and its tail counts towards the caps. */
  queue: Song[]
  /** Navidrome's getSimilarSongs2, when it has any. */
  similar?: Song[]
  count: number
  /** Seconds. */
  now: number
  rng: () => number
}

const SESSION_GAP = 30 * 60
const RECENT = 2 * 86400
const WINDOW = 10
const PER_WINDOW = 2
const DISCOVERY = 0.3

export const artistKey = (name: string) => name.trim().toLowerCase()
const songKey = (s: Song) => trackKeys(s.artist, s.title).base
const genresOf = (genre?: string) => (genre ? genre.split(/\s*[;,/]\s*/).filter(Boolean).map(artistKey) : [])

/** A seeded random source in [0, 1) (mulberry32), so a station can be replayed in a test. */
export function seededRng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * How often two artists share a listening session (plays under 30 minutes apart), 0 to 1:
 * shared sessions over the geometric mean of each one's sessions.
 */
export function coPlayAffinity(rows: Scrobble[]): (a: string, b: string) => number {
  const sessions = new Map<string, number>()
  const pairs = new Map<string, number>()
  const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
  const close = (artists: Set<string>) => {
    const list = [...artists]
    list.forEach((a) => add(sessions, a))
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) add(pairs, [list[i], list[j]].sort().join('\0'))
  }
  let current = new Set<string>()
  let prev: number | undefined
  for (const r of rows) {
    if (prev !== undefined && Math.abs(prev - r.uts) > SESSION_GAP) close(current), (current = new Set())
    current.add(artistKey(r.artist))
    prev = r.uts
  }
  close(current)
  return (a, b) => {
    const n = pairs.get([a, b].sort().join('\0'))
    return n ? n / Math.sqrt(sessions.get(a)! * sessions.get(b)!) : 0
  }
}

// rebuilt when the history changes (a new play), so at most once per top-up; O(artists² per session).
let memo: { rows: Scrobble[]; affinity: ReturnType<typeof coPlayAffinity>; last: Map<string, number> } | null = null
function historyOf(rows: Scrobble[]) {
  if (memo?.rows !== rows) {
    const last = new Map<string, number>()
    for (const r of rows) {
      const k = trackKeys(r.artist, r.track).base
      if (!last.has(k) || last.get(k)! < r.uts) last.set(k, r.uts)
    }
    memo = { rows, affinity: coPlayAffinity(rows), last }
  }
  return memo
}

/** The co-play affinity of a history, built once per history and shared with the radio. */
export const affinityOf = (rows: Scrobble[]) => historyOf(rows).affinity

const SIMILAR = 8
const PER_ARTIST = 2

/**
 * Albums by other artists to play after `seed`, best first: the artists you play
 * in the same sessions, then a shared genre, then a close year, with a nudge for the ones you
 * play and rate. Only albums that share sessions or a genre count; at most two per artist, one
 * copy of each title. Deterministic: ties go by id.
 */
export function similarAlbums(
  seed: Album,
  albums: Album[],
  affinity: (a: string, b: string) => number,
  { playsOf = () => 0, ratingOf = () => 0, count = SIMILAR }: { playsOf?: (id: string) => number; ratingOf?: (id: string) => number; count?: number } = {},
): Album[] {
  const me = artistKey(seed.artist)
  const genres = new Set(genresOf(seed.genre))
  const scored = albums
    .filter((a) => artistKey(a.artist) !== me && !(seed.artistId && a.artistId === seed.artistId))
    .map((a) => {
      const aff = affinity(me, artistKey(a.artist))
      const genre = genresOf(a.genre).some((g) => genres.has(g))
      const plays = playsOf(a.id)
      const rating = ratingOf(a.id)
      let score = 4 * aff + (genre ? 1.5 : 0)
      if (seed.year && a.year) score += 1.5 * Math.max(0, 1 - Math.abs(a.year - seed.year) / 15)
      if (plays) score += Math.min(0.5, Math.log2(1 + plays) / 8)
      if (rating) score += ((rating - 2.5) / 2.5) * 0.5
      return { a, score, related: aff > 0 || genre }
    })
    .filter((c) => c.related)
    .sort((x, y) => y.score - x.score || (x.a.id < y.a.id ? -1 : x.a.id > y.a.id ? 1 : 0))
  const out: Album[] = []
  const titles = new Set<string>()
  const perArtist = new Map<string, number>()
  for (const { a } of scored) {
    const artist = artistKey(a.artist)
    const title = `${artist}\0${artistKey(a.name)}`
    if (titles.has(title) || (perArtist.get(artist) ?? 0) >= PER_ARTIST) continue
    titles.add(title)
    perArtist.set(artist, (perArtist.get(artist) ?? 0) + 1)
    if (out.push(a) >= count) break
  }
  return out
}

/** The next `count` songs for the station, best first, within the artist and album caps. */
export function pickRadio(input: RadioInput): Song[] {
  const { seed, albums, playsOf, ratingOf, queue, now, rng } = input
  const { affinity, last } = historyOf(input.rows)
  const seedArtists = new Set(seed.songs.map((s) => artistKey(s.artist)))
  const seedAlbums = seed.albumIds ?? seed.songs.map((s) => s.albumId)
  const genres = new Set(seedAlbums.flatMap((id) => genresOf(albums.get(id)?.genre)))
  const years = seedAlbums.flatMap((id) => albums.get(id)?.year ?? []).sort((a, b) => a - b)
  const year = years[Math.floor(years.length / 2)]
  const similar = new Set((input.similar ?? []).map((s) => s.id))

  const taken = new Set(queue.map((s) => s.id))
  const keys = new Set(queue.map(songKey))
  const pool = new Map(input.songs.map((s) => [s.id, s]))
  for (const s of input.similar ?? []) if (!pool.has(s.id)) pool.set(s.id, s)

  const scored = [...pool.values()]
    .filter((s) => !taken.has(s.id))
    .map((s) => {
      const a = artistKey(s.artist)
      const plays = playsOf(s)
      const y = s.year ?? albums.get(s.albumId)?.year
      const rating = ratingOf(s.albumId)
      const played = last.get(songKey(s))
      let score = rng() * 2 // so a station is not the same twice
      if (seedArtists.has(a)) score += 2
      score += 4 * Math.max(0, ...[...seedArtists].map((b) => (b === a ? 0 : affinity(a, b))))
      if (genresOf(albums.get(s.albumId)?.genre).some((g) => genres.has(g))) score += 1.5
      if (year && y) score += 1.5 * Math.max(0, 1 - Math.abs(y - year) / 15)
      if (plays) score += Math.min(2, Math.log2(1 + plays) / 2)
      if (rating) score += ((rating - 2.5) / 2.5) * 1.5
      if (similar.has(s.id)) score += 2.5
      if (played !== undefined && now - played < RECENT) score -= 6
      return { s, a, key: songKey(s), score, familiar: plays > 0 }
    })
    .sort((x, y) => y.score - x.score)
  const familiar = scored.filter((c) => c.familiar)
  const fresh = scored.filter((c) => !c.familiar)

  const out: Song[] = []
  while (out.length < input.count) {
    const before = [...queue.slice(-(WINDOW - 1)), ...out].slice(-(WINDOW - 1))
    const prev = before.at(-1)
    const inWindow = (a: string) => before.filter((s) => artistKey(s.artist) === a).length
    const pools = rng() < DISCOVERY ? [fresh, familiar] : [familiar, fresh]
    // Strict: two per artist in any ten, never one artist twice in a row. A small library
    // relaxes that, then the album rule, rather than stop.
    let pick: (typeof scored)[number] | undefined
    for (const strict of [2, 1, 0])
      for (const p of pools)
        pick ??= p.find((c) => !keys.has(c.key) && (strict < 1 || c.s.albumId !== prev?.albumId) && (strict < 2 || (inWindow(c.a) < PER_WINDOW && c.a !== artistKey(prev?.artist ?? ''))))
    if (!pick) break
    keys.add(pick.key)
    out.push(pick.s)
  }
  return out
}
