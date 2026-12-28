// Radio: endless play from a song, an album or an artist, picked from the
// library with local signals only: the seed's artist, who made songs with them, who and what you
// play in the same sessions, the scene and the narrow tags, era, your plays and ratings. A station
// can be a scene itself (lib/scenes.ts). Navidrome's similar songs add a boost when it
// has them. Pure, so the keeper (components/Radio.tsx) and the tests share it.
import type { Album, Song } from '../api/subsonic'
import { trackKeys } from './normalise'
import { albumGenres } from './facets'
import { formatRating } from './format'
import { skipPenalty, type Skips } from './skips'
import type { Scrobble } from './stats'
import { isWide, type Taste } from './taste'

export interface RadioSeed {
  /** Shown as "radio · name". */
  name: string
  /** Played first; none for a scene, which opens with a pick. */
  songs: Song[]
  /** Seconds into the first song to start from. */
  at?: number
  /** The albums whose genre and era the station follows; the seed songs' albums when left out. */
  albumIds?: string[]
  /** Only these albums, as long as they have songs left: a mix stays the mix. */
  within?: string[]
  /** Only what is of this scene (lib/scenes.ts), as long as there is any left. */
  scene?: string
}

export interface RadioInput {
  seed: RadioSeed
  songs: Song[]
  /** Album genre and year by album id. */
  albums: Map<string, Styled & Pick<Album, 'year'>>
  /** The play history, newest first. */
  rows: Scrobble[]
  /** Who belongs with whom (lib/taste.ts), from that history. */
  taste: Taste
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

/** What is left of a style too wide to say how something sounds: "hip hop" is next to nothing. */
const WIDE = 0.15
/** What each style is worth, up to 1: "shoegaze" says more than "rock", which half the library carries. */
function rarity(albums: Map<string, Styled>): (style: string) => number {
  const n = new Map<string, number>()
  for (const a of albums.values()) for (const k of stylesOf(a)) n.set(k, (n.get(k) ?? 0) + 1)
  const most = Math.log(1 + albums.size)
  return (k) => (most ? Math.log(1 + albums.size / (n.get(k) ?? 1)) / most : 1) * (isWide(k) ? WIDE : 1)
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

// by "artist\0track" for the session: a history repeats itself, and the regexes cost more than the counting.
const rowKeys = new Map<string, string>()
const rowKey = (r: Scrobble) => {
  const raw = `${r.artist}\0${r.track}`
  let k = rowKeys.get(raw)
  if (k === undefined) rowKeys.set(raw, (k = trackKeys(r.artist, r.track).base))
  return k
}

/** This many plays before and after a song count as played with it. */
const BESIDE = 6
/**
 * The songs you play around these ones, 0 to 1 each: how often one is within a few plays of it, for
 * how often either is played at all. Once is chance and doesn't count.
 */
export function playedBeside(rows: Scrobble[], songs: Iterable<string>): Map<string, { near: number; to: string }> {
  const from = new Set(songs)
  const total = new Map<string, number>()
  const met = new Map<string, Map<string, number>>()
  const keys = rows.map(rowKey)
  keys.forEach((k, i) => {
    total.set(k, (total.get(k) ?? 0) + 1)
    if (!from.has(k)) return
    const around = new Set<string>()
    for (const way of [-1, 1])
      for (let j = i + way; Math.abs(j - i) <= BESIDE && rows[j] && Math.abs(rows[j]!.uts - rows[j - way]!.uts) <= SESSION_GAP; j += way) around.add(keys[j]!)
    const m = met.get(k) ?? new Map<string, number>()
    met.set(k, m)
    for (const x of around) if (x !== k) m.set(x, (m.get(x) ?? 0) + 1)
  })
  const out = new Map<string, { near: number; to: string }>()
  for (const [to, m] of met)
    for (const [k, n] of m) {
      if (n < 2) continue
      const near = Math.min(1, n / Math.sqrt(total.get(to)! * total.get(k)!)) * (n / (n + 1))
      if (near > (out.get(k)?.near ?? 0)) out.set(k, { near, to })
    }
  return out
}

/** The songs played in the last two days, by songKey: a pass over the rows, keys only for those. */
function playedRecently(rows: Scrobble[], now: number): Set<string> {
  const out = new Set<string>()
  for (const r of rows) if (now - r.uts < RECENT) out.add(rowKey(r))
  return out
}

const SIMILAR = 8

/**
 * How close album `a` is to `seed`, given how close the two artists are (lib/taste.ts), a shared genre or
 * mood (more than one a little more, a wide one next to nothing), a close year, a nudge for plays and
 * rating. `related` when the artists are close or it shares a genre.
 * Shared by similarAlbums and home's "you haven't heard".
 */
export function albumScore(seed: Album, a: Album, aff: number, plays = 0, rating = 0) {
  const styles = new Set(stylesOf(seed))
  const all = stylesOf(a).filter((g) => styles.has(g))
  const shared = all.filter((g) => !isWide(g)).length
  let score = 4 * aff + (shared ? 1.5 + Math.min(1, (shared - 1) / 2) : all.length ? 0.3 : 0)
  if (seed.year && a.year) score += 1.5 * Math.max(0, 1 - Math.abs(a.year - seed.year) / 15)
  if (plays) score += Math.min(0.5, Math.log2(1 + plays) / 8)
  if (rating) score += ((rating - 2.5) / 2.5) * 0.5
  return { score, related: aff > 0 || all.length > 0 }
}
const PER_ARTIST = 2

/**
 * Albums by other artists to play after `seed`, best first: the closest artists (`affinity`: taste's
 * `near`), then a shared genre, then a close year, with a nudge for the ones you
 * play and rate. Only albums by somebody close or that share a genre count; at most two per artist, one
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
  const { within, scene, ...open } = input.seed
  if (scene) return pickScene(input, scene, open)
  if (within) {
    const ids = new Set(within)
    const out = pick({ ...input, seed: open, songs: input.songs.filter((s) => ids.has(s.albumId)), similar: undefined })
    // Played out: on with whatever is closest to it.
    return out.length < input.count ? [...out, ...pick({ ...input, seed: open, queue: [...input.queue, ...out], count: input.count - out.length })] : out
  }
  return pick(input)
}

/** From this much of a scene a song is played on its station. */
const OF_SCENE = 0.3
function pickScene(input: RadioInput, scene: string, seed: RadioSeed): Song[] {
  const { taste, albums, songs } = input
  const artists = new Map<string, number>()
  /** Of its album, or on somebody else's (a compilation, a soundtrack) of who sings it. */
  const fitOf = (s: Song) => {
    const album = albums.get(s.albumId) as Album | undefined
    if (album && taste.people(album.artist)[0] === taste.people(s.artist)[0]) return taste.fitOf(album, scene)
    let f = artists.get(s.artist)
    if (f === undefined) artists.set(s.artist, (f = taste.scenesOf(s.artist).find(([x]) => x === scene)?.[1] ?? 0))
    return f
  }
  const fits = new Map(songs.flatMap((s) => (fitOf(s) >= OF_SCENE ? [[s.id, fitOf(s)] as const] : [])))
  const of = songs.filter((s) => fits.has(s.id))
  const out = pick({ ...input, seed, songs: of, similar: undefined }, { name: scene, fits })
  if (out.length >= input.count || !of.length) return out
  // Played out: on from the ones most of it.
  const core = [...of].sort((a, b) => fits.get(b.id)! - fits.get(a.id)! || (a.id < b.id ? -1 : 1)).slice(0, 40)
  return [...out, ...pick({ ...input, seed: { ...seed, songs: core }, similar: undefined, queue: [...input.queue, ...out], count: input.count - out.length })]
}

/** Two artists that go well after one another: this much at most, so it settles near ties and no more. */
const FLOW = 1.2
/** How far down the list the next song may come from for that. */
const AHEAD = 40

function pick(input: RadioInput, scene?: { name: string; fits: Map<string, number> }): Song[] {
  const { seed, albums, playsOf, ratingOf, queue, now, rng, taste } = input
  const tune = TUNES[input.tune ?? 'balanced']
  const recent = playedRecently(input.rows, now)
  const penalty = skipPenalty(input.skips ?? {}, now)
  /** The seed's people, by key, as their songs are credited. */
  const seedPeople = new Map<string, string>()
  for (const s of seed.songs) {
    const all = taste.people(s.artist)
    for (const k of all) if (!seedPeople.has(k)) seedPeople.set(k, all.length > 1 ? taste.nameOf(k) : s.artist)
  }
  const seedAlbums = seed.albumIds ?? seed.songs.map((s) => s.albumId)
  // What the seed sounds like: its styles, by how many of its albums carry each and how rare it is.
  const rare = rarityOf(albums)
  const profile = new Map<string, number>()
  for (const id of seedAlbums) for (const k of stylesOf(albums.get(id))) profile.set(k, (profile.get(k) ?? 0) + rare(k) / seedAlbums.length)
  // Of a seed with only wide tags next to nothing is known, and it stays so.
  const strongest = Math.max(...profile.values(), 0.3)
  // And the scenes it is in, by how much.
  const scenes = new Map<string, number>()
  for (const id of seedAlbums) {
    const a = albums.get(id) as Album | undefined
    if (a?.artist) for (const [name] of taste.scenesOf(a.artist)) scenes.set(name, (scenes.get(name) ?? 0) + taste.fitOf(a, name) / seedAlbums.length)
  }
  const styleFit = new Map<string, { fit: number; style?: string }>()
  const fitOf = (id: string) => {
    let f = styleFit.get(id)
    if (!f) {
      const shared = stylesOf(albums.get(id)).filter((k) => profile.has(k)).sort((a, b) => profile.get(b)! - profile.get(a)!)
      // The best one it shares, and half of the next: an album tagged with everything isn't closer.
      f = { fit: shared.length ? Math.min(1.25, (profile.get(shared[0]!)! + (profile.get(shared[1] ?? '') ?? 0) / 2) / strongest) : 0, style: shared[0] }
      const a = albums.get(id) as Album | undefined
      if (a?.artist)
        for (const [name, share] of scenes) {
          const fit = 1.25 * share * taste.fitOf(a, name)
          if (fit > f.fit) f = { fit, style: name }
        }
      styleFit.set(id, f)
    }
    return f
  }
  const years = seedAlbums.flatMap((id) => albums.get(id)?.year ?? []).sort((a, b) => a - b)
  const year = scene ? undefined : years[Math.floor(years.length / 2)]
  const similar = new Set((input.similar ?? []).map((s) => s.id))

  const taken = new Set(queue.map((s) => s.id))
  const keys = new Set(queue.map(songKey))
  const pool = new Map(input.songs.map((s) => [s.id, s]))
  for (const s of input.similar ?? []) if (!pool.has(s.id)) pool.set(s.id, s)
  const titles = new Map(seed.songs.map((s) => [songKey(s), s.title]))
  const beside = playedBeside(input.rows, titles.keys())
  // Per artist, not per song: a library has thousands of songs by a few hundred artists.
  const closest = new Map<string, { songs: number; plays: number; with: string; to: string; step: number; over: string }>()
  /** Those around the seed's people: somebody close to one of them is still close by when the nearest have had their turn. */
  const circle = [...seedPeople.keys()].flatMap((k) => taste.around(k).slice(0, 12)).filter((n) => !seedPeople.has(n.key))
  const closestTo = (artist: string) => {
    let c = closest.get(artist)
    if (!c) {
      c = { songs: 0, plays: 0, with: '', to: '', step: 0, over: '' }
      for (const [k, name] of seedPeople) {
        const b = taste.bond(artist, k)
        if (b.songs > c.songs) [c.songs, c.with] = [b.songs, name]
        if (b.plays > c.plays) [c.plays, c.to] = [b.plays, name]
      }
      for (const { key, bond } of circle) {
        const step = bond.w * taste.near(key, artist)
        if (step > c.step) [c.step, c.over] = [step, taste.nameOf(key)]
      }
      closest.set(artist, c)
    }
    return c
  }
  /** 'by' one of the seed's people, or 'on' a song of theirs or with them: whom. */
  const theirs = (s: Song): { by?: string; on?: string } => {
    const by = taste.people(s.artist).find((k) => seedPeople.has(k))
    if (by) return { by: seedPeople.get(by) }
    const on = taste.people(s.artist, s.title).find((k) => seedPeople.has(k))
    return on ? { on: seedPeople.get(on) } : {}
  }

  const scored = [...pool.values()]
    .filter((s) => !taken.has(s.id))
    .map((s) => {
      const a = artistKey(s.artist)
      const plays = playsOf(s)
      const y = s.year ?? albums.get(s.albumId)?.year
      const rating = ratingOf(s.albumId)
      const key = songKey(s)
      let score = rng() * 2 // so a station is not the same twice
      if (scene) score += 3 * scene.fits.get(s.id)!
      else {
        const { by, on } = theirs(s)
        const close = closestTo(s.artist)
        if (by) score += 2
        else if (on) score += 1.6
        score += 2 * close.songs + 4 * close.plays + 3 * close.step
        score += 2.5 * (beside.get(key)?.near ?? 0)
        score += 1.8 * fitOf(s.albumId).fit
      }
      if (year && y) score += Math.max(0, 1 - Math.abs(y - year) / 15)
      if (plays) score += tune.plays * Math.min(2, Math.log2(1 + plays) / 2)
      if (rating) score += ((rating - 2.5) / 2.5) * 1.5
      if (similar.has(s.id)) score += 2.5
      if (recent.has(key)) score -= 6
      score -= penalty(s.id, a)
      // Whose it mostly is: "A & B" counts for A, so a duo's records aren't a way around the caps.
      return { s, a: taste.people(s.artist)[0] ?? a, key, score, familiar: plays > 0 }
    })
    .sort((x, y) => y.score - x.score)
  const familiar = scored.filter((c) => c.familiar)
  const fresh = scored.filter((c) => !c.familiar)

  /** The strongest reason a song is here, in a few words, and whether you know it. */
  const reason = ({ s, key }: (typeof scored)[number], prev?: Song) => {
    const plays = playsOf(s)
    const rating = ratingOf(s.albumId)
    const known = !plays ? 'new to you' : rating >= 4 ? `you gave the album ${formatRating(rating)}` : plays >= 10 ? `${plays} plays` : ''
    const say = (text: string) => [text, known].filter(Boolean).join(' · ')
    if (scene) {
      const after = prev && taste.bond(prev.artist, s.artist)
      return say(after && after.songs > 0.5 ? `makes songs with ${prev.artist}` : after && after.plays > 0.3 ? `you play them with ${prev.artist}` : scene.name)
    }
    const { by, on } = theirs(s)
    const close = closestTo(s.artist)
    const { fit, style } = fitOf(s.albumId)
    const next = beside.get(key)
    const y = s.year ?? albums.get(s.albumId)?.year
    const reasons: Array<[number, string]> = [
      [by ? 9 : 0, `more ${s.artist}`],
      [on ? 1.6 + 2 * close.songs : 0, `with ${on}`],
      [2 * close.songs, `makes songs with ${close.with}`],
      [4 * close.plays, seedPeople.size > 1 ? `you play them with ${close.to}` : 'you play them together'],
      [2 * close.step, `close to ${close.over}`],
      [2.5 * (next?.near ?? 0), `you play it with ${titles.get(next?.to ?? '')}`],
      [1.8 * fit, style ?? ''],
      [similar.has(s.id) ? 2.5 : 0, `like ${seed.songs[0]?.artist ?? seed.name}, says last.fm`],
      [year && y ? 0.8 * Math.max(0, 1 - Math.abs(y - year) / 15) : 0, `from ${y}, like the rest`],
    ]
    const [weight, text] = reasons.sort((x, y) => y[0] - x[0])[0]!
    return say(weight > 0.3 ? text : '')
  }

  const out: Song[] = []
  const leads = (s: Song) => taste.people(s.artist)[0] ?? artistKey(s.artist)
  while (out.length < input.count) {
    const before = [...queue.slice(-(WINDOW - 1)), ...out].slice(-(WINDOW - 1))
    const prev = before.at(-1)
    const last = prev && leads(prev)
    const inWindow = (a: string) => before.filter((s) => leads(s) === a).length
    const pools = rng() < tune.fresh ? [fresh, familiar] : [familiar, fresh]
    // Strict: two per artist in any ten, never one artist twice in a row. A small library
    // relaxes that, then the album rule, rather than stop.
    let next: (typeof scored)[number] | undefined
    for (const strict of [2, 1, 0])
      for (const p of pools) {
        if (next) break
        let best = -Infinity
        let seen = 0
        for (const c of p) {
          if (keys.has(c.key) || (strict >= 1 && c.s.albumId === prev?.albumId) || (strict >= 2 && (c.a === last || inWindow(c.a) >= PER_WINDOW))) continue
          // Whoever goes with the one before goes first among near equals.
          const score = c.score + (prev ? FLOW * Math.min(1, 1.5 * taste.near(prev.artist, c.s.artist)) : 0)
          if (score > best) [best, next] = [score, c]
          // The list is in order: further down nobody can make up for it.
          if (++seen >= AHEAD || c.score + FLOW < best) break
        }
      }
    if (!next) break
    keys.add(next.key)
    out.push(next.s)
    input.why?.set(next.s.id, reason(next, prev))
  }
  return out
}
