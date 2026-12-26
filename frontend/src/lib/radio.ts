// Radio: endless play from a song, an album or an artist, picked from the
// library with local signals only: the seed's artist, the artists you play in the same
// sessions, genre, era, your plays and ratings. Navidrome's similar songs add a boost when it
// has them. Pure, so the keeper (components/Radio.tsx) and the tests share it.
import type { Album, Song } from '../api/subsonic'
import { trackKeys } from './normalise'
import { albumGenres } from './facets'
import { formatRating } from './format'
import { skipPenalty, type Skips } from './skips'
import type { Scrobble } from './stats'

export interface RadioSeed {
  /** Shown as "radio · name". */
  name: string
  /** Played first. */
  songs: Song[]
  /** Seconds into the first song to start from. */
  at?: number
  /** The albums whose genre and era the station follows; the seed songs' albums when left out. */
  albumIds?: string[]
  /** Only these albums, as long as they have songs left: a mix stays the mix. */
  within?: string[]
}

export interface RadioInput {
  seed: RadioSeed
  songs: Song[]
  /** Album genre and year by album id. */
  albums: Map<string, Styled & Pick<Album, 'year'>>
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
  /** How much of it you know already; balanced when left out. */
  tune?: Tune
  /** Songs skipped lately sink. */
  skips?: Skips
  /** Filled in with why each song was picked, by song id. */
  why?: Map<string, string>
  /** Seconds. */
  now: number
  rng: () => number
}

const SESSION_GAP = 30 * 60
const RECENT = 2 * 86400
const WINDOW = 10
const PER_WINDOW = 2

/** How often a pick is a song you never played, and how much your plays count for one. */
export const TUNES = { familiar: { fresh: 0.08, plays: 1.5 }, balanced: { fresh: 0.3, plays: 1 }, new: { fresh: 0.8, plays: 0.25 } }
export type Tune = keyof typeof TUNES

export const artistKey = (name: string) => name.trim().toLowerCase()
// by song id for the session, as big as the library; the regexes cost more than the scoring.
const songKeys = new Map<string, string>()
const songKey = (s: Song) => {
  let k = songKeys.get(s.id)
  if (k === undefined) songKeys.set(s.id, (k = trackKeys(s.artist, s.title).base))
  return k
}

/** What an album carries that says how it sounds. */
export type Styled = Pick<Album, 'genre' | 'genres' | 'moods'>
/** Every genre and mood of an album, lowercase. */
export const stylesOf = (a?: Styled) => (a ? [...new Set([...albumGenres(a), ...(a.moods ?? [])].map(artistKey).filter(Boolean))] : [])

/** What each style is worth, up to 1: "shoegaze" says more than "rock", which half the library carries. */
function rarity(albums: Map<string, Styled>): (style: string) => number {
  const n = new Map<string, number>()
  for (const a of albums.values()) for (const k of stylesOf(a)) n.set(k, (n.get(k) ?? 0) + 1)
  const most = Math.log(1 + albums.size)
  return (k) => (most ? Math.log(1 + albums.size / (n.get(k) ?? 1)) / most : 1)
}
const rarities = new WeakMap<Map<string, Styled>, ReturnType<typeof rarity>>()
/** Counted once per library. */
export function rarityOf(albums: Map<string, Styled>) {
  let r = rarities.get(albums)
  if (!r) rarities.set(albums, (r = rarity(albums)))
  return r
}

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
  // Artists as small numbers and pairs as one number: a long history has millions of pair counts.
  const ids = new Map<string, number>()
  const raw = new Map<string, number>()
  const idOf = (artist: string) => {
    let id = raw.get(artist)
    if (id === undefined) {
      const k = artistKey(artist)
      id = ids.get(k) ?? ids.size
      ids.set(k, id)
      raw.set(artist, id)
    }
    return id
  }
  const of = rows.map((r) => idOf(r.artist))
  // Pair keys stay small integers (a fast Map key) while the artists are fewer than 46,341.
  const m = ids.size <= 46340 ? ids.size : 2 ** 26
  const pair = (a: number, b: number) => (a < b ? a * m + b : b * m + a)
  const sessions: number[] = []
  const pairs = new Map<number, number>()
  const close = (artists: Set<number>) => {
    const list = [...artists]
    for (const a of list) sessions[a] = (sessions[a] ?? 0) + 1
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const k = pair(list[i]!, list[j]!)
        pairs.set(k, (pairs.get(k) ?? 0) + 1)
      }
  }
  let current = new Set<number>()
  let prev: number | undefined
  rows.forEach((r, i) => {
    if (prev !== undefined && Math.abs(prev - r.uts) > SESSION_GAP) close(current), (current = new Set())
    current.add(of[i]!)
    prev = r.uts
  })
  close(current)
  return (a, b) => {
    const x = ids.get(a)
    const y = ids.get(b)
    const n = x !== undefined && y !== undefined && x !== y && pairs.get(pair(x, y))
    return n ? n / Math.sqrt(sessions[x]! * sessions[y]!) : 0
  }
}

// rebuilt when the history changes (a new play), so at most once per top-up; O(artists² per session).
let memo: { rows: Scrobble[]; affinity: ReturnType<typeof coPlayAffinity> } | null = null

/** The co-play affinity of a history, built once per history and shared with the radio. */
export function affinityOf(rows: Scrobble[]) {
  if (memo?.rows !== rows) memo = { rows, affinity: coPlayAffinity(rows) }
  return memo.affinity
}

/** The songs played in the last two days, by songKey: a pass over the rows, keys only for those. */
function playedRecently(rows: Scrobble[], now: number): Set<string> {
  const out = new Set<string>()
  for (const r of rows) if (now - r.uts < RECENT) out.add(trackKeys(r.artist, r.track).base)
  return out
}

const SIMILAR = 8

/**
 * How close album `a` is to `seed`, given the two artists' affinity: sessions, a shared genre or
 * mood (more than one a little more), a close year, a nudge for plays and rating. `related` when they share sessions or a genre.
 * Shared by similarAlbums and home's "you haven't heard".
 */
export function albumScore(seed: Album, a: Album, aff: number, plays = 0, rating = 0) {
  const styles = new Set(stylesOf(seed))
  const shared = stylesOf(a).filter((g) => styles.has(g)).length
  let score = 4 * aff + (shared ? 1.5 + Math.min(1, (shared - 1) / 2) : 0)
  if (seed.year && a.year) score += 1.5 * Math.max(0, 1 - Math.abs(a.year - seed.year) / 15)
  if (plays) score += Math.min(0.5, Math.log2(1 + plays) / 8)
  if (rating) score += ((rating - 2.5) / 2.5) * 0.5
  return { score, related: aff > 0 || shared > 0 }
}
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
  const scored = albums
    .filter((a) => artistKey(a.artist) !== me && !(seed.artistId && a.artistId === seed.artistId))
    .map((a) => ({ a, ...albumScore(seed, a, affinity(me, artistKey(a.artist)), playsOf(a.id), ratingOf(a.id)) }))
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
  const { within, ...open } = input.seed
  if (within) {
    const ids = new Set(within)
    const out = pick({ ...input, seed: open, songs: input.songs.filter((s) => ids.has(s.albumId)), similar: undefined })
    // Played out: on with whatever is closest to it.
    return out.length < input.count ? [...out, ...pick({ ...input, seed: open, queue: [...input.queue, ...out], count: input.count - out.length })] : out
  }
  return pick(input)
}

/** The songs' names for `why`, as their artist is written. */
const nameOf = (songs: Song[]) => new Map(songs.map((s) => [artistKey(s.artist), s.artist]))

function pick(input: RadioInput): Song[] {
  const { seed, albums, playsOf, ratingOf, queue, now, rng } = input
  const tune = TUNES[input.tune ?? 'balanced']
  const affinity = affinityOf(input.rows)
  const recent = playedRecently(input.rows, now)
  const penalty = skipPenalty(input.skips ?? {}, now)
  const seedArtists = nameOf(seed.songs)
  const seedAlbums = seed.albumIds ?? seed.songs.map((s) => s.albumId)
  // What the seed sounds like: its styles, by how many of its albums carry each and how rare it is.
  const rare = rarityOf(albums)
  const profile = new Map<string, number>()
  for (const id of seedAlbums) for (const k of stylesOf(albums.get(id))) profile.set(k, (profile.get(k) ?? 0) + rare(k) / seedAlbums.length)
  const strongest = Math.max(...profile.values(), 0)
  const styleFit = new Map<string, { fit: number; style?: string }>()
  const fitOf = (id: string) => {
    let f = styleFit.get(id)
    if (!f) {
      const shared = stylesOf(albums.get(id)).filter((k) => profile.has(k)).sort((a, b) => profile.get(b)! - profile.get(a)!)
      // The best one it shares, and half of the next: an album tagged with everything isn't closer.
      styleFit.set(id, (f = { fit: shared.length ? Math.min(1.25, (profile.get(shared[0]!)! + (profile.get(shared[1] ?? '') ?? 0) / 2) / strongest) : 0, style: shared[0] }))
    }
    return f
  }
  const years = seedAlbums.flatMap((id) => albums.get(id)?.year ?? []).sort((a, b) => a - b)
  const year = years[Math.floor(years.length / 2)]
  const similar = new Set((input.similar ?? []).map((s) => s.id))

  const taken = new Set(queue.map((s) => s.id))
  const keys = new Set(queue.map(songKey))
  const pool = new Map(input.songs.map((s) => [s.id, s]))
  for (const s of input.similar ?? []) if (!pool.has(s.id)) pool.set(s.id, s)
  // Per artist, not per song: a library has thousands of songs by a few hundred artists.
  const closest = new Map<string, { aff: number; to: string }>()
  const closestTo = (a: string) => {
    let c = closest.get(a)
    if (!c) {
      c = { aff: 0, to: '' }
      for (const [b, name] of seedArtists) if (b !== a && affinity(a, b) > c.aff) c = { aff: affinity(a, b), to: name }
      closest.set(a, c)
    }
    return c
  }

  const scored = [...pool.values()]
    .filter((s) => !taken.has(s.id))
    .map((s) => {
      const a = artistKey(s.artist)
      const plays = playsOf(s)
      const y = s.year ?? albums.get(s.albumId)?.year
      const rating = ratingOf(s.albumId)
      const key = songKey(s)
      const { fit } = fitOf(s.albumId)
      let score = rng() * 2 // so a station is not the same twice
      if (seedArtists.has(a)) score += 2
      score += 4 * closestTo(a).aff
      score += 1.8 * fit
      if (year && y) score += 1.5 * Math.max(0, 1 - Math.abs(y - year) / 15)
      if (plays) score += tune.plays * Math.min(2, Math.log2(1 + plays) / 2)
      if (rating) score += ((rating - 2.5) / 2.5) * 1.5
      if (similar.has(s.id)) score += 2.5
      if (recent.has(key)) score -= 6
      score -= penalty(s.id, a)
      return { s, a, key, score, familiar: plays > 0 }
    })
    .sort((x, y) => y.score - x.score)
  const familiar = scored.filter((c) => c.familiar)
  const fresh = scored.filter((c) => !c.familiar)

  /** The strongest reason a song is here, in a few words, and whether you know it. */
  const reason = ({ s, a }: (typeof scored)[number]) => {
    const { aff, to } = closestTo(a)
    const { fit, style } = fitOf(s.albumId)
    const y = s.year ?? albums.get(s.albumId)?.year
    const plays = playsOf(s)
    const reasons: Array<[number, string]> = [
      [seedArtists.has(a) ? 2 : 0, `more ${s.artist}`],
      [4 * aff, seedArtists.size > 1 ? `you play them with ${to}` : 'you play them together'],
      [1.8 * fit, style ?? ''],
      [similar.has(s.id) ? 2.5 : 0, `like ${seed.songs[0]?.artist ?? seed.name}, says last.fm`],
      [year && y ? 0.8 * Math.max(0, 1 - Math.abs(y - year) / 15) : 0, `from ${y}, like the rest`],
    ]
    const [weight, text] = reasons.sort((x, y) => y[0] - x[0])[0]!
    const rating = ratingOf(s.albumId)
    const known = !plays ? 'new to you' : rating >= 4 ? `you gave the album ${formatRating(rating)}` : plays >= 10 ? `${plays} plays` : ''
    return [weight > 0.3 && text, known].filter(Boolean).join(' · ')
  }

  const out: Song[] = []
  while (out.length < input.count) {
    const before = [...queue.slice(-(WINDOW - 1)), ...out].slice(-(WINDOW - 1))
    const prev = before.at(-1)
    const inWindow = (a: string) => before.filter((s) => artistKey(s.artist) === a).length
    const pools = rng() < tune.fresh ? [fresh, familiar] : [familiar, fresh]
    // Strict: two per artist in any ten, never one artist twice in a row. A small library
    // relaxes that, then the album rule, rather than stop.
    let next: (typeof scored)[number] | undefined
    for (const strict of [2, 1, 0])
      for (const p of pools)
        next ??= p.find((c) => !keys.has(c.key) && (strict < 1 || c.s.albumId !== prev?.albumId) && (strict < 2 || (inWindow(c.a) < PER_WINDOW && c.a !== artistKey(prev?.artist ?? ''))))
    if (!next) break
    keys.add(next.key)
    out.push(next.s)
    input.why?.set(next.s.id, reason(next))
  }
  return out
}
