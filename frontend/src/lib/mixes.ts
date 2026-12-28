// Mixes on home: the scenes (lib/taste.ts), narrow genres and moods you have played most in the last
// 90 days, each a station kept to the albums of your library that are of them, closest in style and
// era first. A tag as wide as "hip hop" makes none. Where the library has nothing to go by, artists
// you play in the same sessions make up the rest.
// Pure, so the home row and the tests share it; `day` (dayNumber) makes it stable through a day.
import type { Album, Song } from '../api/subsonic'
import { albumGenres } from './facets'
import type { AlbumPlay } from './home'
import { artistKey, seededRng } from './radio'
import { trackKeys } from './normalise'
import { isSceneTag, isWide, tagKey, type Taste } from './taste'

export interface Mix {
  name: string
  /** Display names, the most played first. */
  artists: string[]
  /** The albums the mix plays from, the best fit first. */
  albumIds: string[]
  /** What holds it together, for the card: "dream pop · 1988–1996". */
  why: string
}

const DAY = 86400
const WINDOW = 90 * DAY
/** Fewer plays in the window: no mixes. */
const MIN_PLAYS = 30
const MAX = 4
/** A mix's albums at most, and per artist, so it isn't one discography. */
const POOL = 30
const PER_ARTIST = 3
/** Nearby styles only fill a mix up to this many albums. */
const ENOUGH = 12
/** A style needs this many artists in the library to be a mix and not a playlist of one band. */
const MIN_ARTISTS = 3
/** How often two styles meet on the same artists (0 to 1) for one to fill out the other's mix. */
const RELATED = 0.3
/** From here two styles are one under two names: "shoegaze" and "shoegazing". */
const SAME = 0.75
/** From this much of a scene an album is in its mix. */
const OF_SCENE = 0.4

// Co-play mixes.
const TOP = 20
const NEIGHBOURS = 5
/** Least closeness (taste's `near`, 0 to 1) to pull an artist into a mix. */
const NEAR = 0.1
/** An artist nobody shares sessions with makes a mix of its own only with this share of the window, and this many plays. */
const SOLO_SHARE = 0.25

/** The local date as one number (20261211), the seed that changes the mixes once a day. */
export const dayNumber = (d: Date) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()

/** The library by style: what each album carries, who plays it, and how close two styles are. */
function stylesOf(albums: Album[], taste: MixTaste) {
  const label = new Map<string, Map<string, number>>()
  const own = new Map<string, Set<string>>() // album id -> styles
  const byArtist = new Map<string, Map<string, number>>()
  for (const a of albums) {
    const keys = new Set<string>()
    const scenes = taste.scenesOf(a.artist).flatMap(([name]) => (taste.fitOf(a, name) >= OF_SCENE ? [name] : []))
    for (const tag of [...albumGenres(a), ...(a.moods ?? [])]) {
      const k = tagKey(tag)
      // In a scene the scene says it, and better than a tag that means about the same.
      if (!k || isWide(tag) || (scenes.length && isSceneTag(tag))) continue
      keys.add(k)
      const names = label.get(k) ?? new Map<string, number>()
      label.set(k, names.set(tag.toLowerCase(), (names.get(tag.toLowerCase()) ?? 0) + 1))
    }
    for (const scene of scenes) {
      keys.add(tagKey(scene))
      label.set(tagKey(scene), new Map([[scene, Infinity]]))
    }
    own.set(a.id, keys)
    const artist = artistKey(a.artist)
    const counts = byArtist.get(artist) ?? new Map<string, number>()
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1)
    byArtist.set(artist, counts)
  }
  // An untagged album goes by what its artist's others are mostly tagged with.
  for (const a of albums) {
    const keys = own.get(a.id)!
    const [top] = [...byArtist.get(artistKey(a.artist))!].sort((x, y) => y[1] - x[1])
    if (!keys.size && top) keys.add(top[0])
  }
  const count = new Map<string, number>()
  for (const keys of own.values()) for (const k of keys) count.set(k, (count.get(k) ?? 0) + 1)
  const artists = new Map<string, Set<string>>()
  for (const [artist, counts] of byArtist) for (const k of counts.keys()) artists.set(k, (artists.get(k) ?? new Set()).add(artist))
  return {
    of: (id: string) => own.get(id) ?? new Set<string>(),
    all: [...count.keys()],
    /** Rare says more than common: "shoegaze" over "rock". */
    weight: (k: string) => Math.log(1 + albums.length / count.get(k)!),
    artists: (k: string) => artists.get(k)?.size ?? 0,
    /** Shared artists over the geometric mean of each one's; two at least, one could be a stray tag. */
    near(a: string, b: string) {
      const x = artists.get(a)!
      const y = artists.get(b)!
      let n = 0
      for (const k of x) if (y.has(k)) n++
      return n >= 2 ? n / Math.sqrt(x.size * y.size) : 0
    },
    /** As the library mostly writes it, in lower case. */
    label: (k: string) => [...label.get(k)!].sort((x, y) => y[1] - x[1])[0]![0],
  }
}

/** The plays of each album in the window, newest first in `plays`. */
function recentPlays(plays: AlbumPlay[], now: number) {
  const n = new Map<string, number>()
  let total = 0
  for (const p of plays) {
    if (p.uts < now - WINDOW) break
    total++
    n.set(p.albumId, (n.get(p.albumId) ?? 0) + 1)
  }
  return { n, total }
}

type MixTaste = Pick<Taste, 'near' | 'scenesOf' | 'fitOf'>
/**
 * Up to four mixes, each around one style (a scene, a narrow genre or a mood). The style you have played most
 * lately, counted so a rare one outweighs a broad one, leads; its mix takes the albums that carry
 * it, then those of the styles nearest to it when there are few, the ones from the years you play
 * it from first. What that mix covers is set aside and the next style chosen, so the mixes differ.
 * Artists close to each other (`taste.near`) make the mixes that fill in where styles run out.
 */
export function mixes(plays: AlbumPlay[], albums: Album[], taste: MixTaste, now: number, day: number): Mix[] {
  const { n, total } = recentPlays(plays, now)
  if (total < MIN_PLAYS) return []
  const styles = stylesOf(albums, taste)
  const rng = seededRng(day)
  // The day nudges the order, so the row shifts from day to day without losing the point.
  const jitter = new Map(styles.all.sort().map((k) => [k, 0.85 + rng() * 0.3]))
  const played = albums.filter((a) => n.has(a.id))
  const used = new Set<string>()
  const taken: string[] = []
  const skip = new Set<string>()
  const out: Mix[] = []
  while (out.length < MAX) {
    const score = new Map<string, number>()
    // An album on repeat counts, but not without end: it is one album of the style.
    for (const a of played) if (!used.has(a.id)) for (const k of styles.of(a.id)) score.set(k, (score.get(k) ?? 0) + Math.min(n.get(a.id)!, 2 * a.songCount) * styles.weight(k) * jitter.get(k)!)
    const lead = [...score]
      .filter(([k]) => !skip.has(k) && styles.artists(k) >= MIN_ARTISTS && !taken.some((t) => styles.near(k, t) >= SAME))
      .sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))[0]?.[0]
    if (!lead) break
    skip.add(lead)
    const mix = styleMix(lead, albums.filter((a) => !used.has(a.id)), styles, n, rng)
    if (!mix) continue
    taken.push(lead)
    for (const id of mix.albumIds) used.add(id)
    out.push(mix)
  }
  if (out.length < 2) out.push(...togetherMixes(albums.filter((a) => !used.has(a.id)), n, total, taste.near, rng).slice(0, MAX - out.length))
  return out
}

function styleMix(lead: string, albums: Album[], styles: ReturnType<typeof stylesOf>, n: Map<string, number>, rng: () => number): Mix | undefined {
  const plays = (a: Album) => n.get(a.id) ?? 0
  // The years you play this style from: the middle one, each play a vote.
  const years = albums.flatMap((a) => (a.year && styles.of(a.id).has(lead) ? [{ y: a.year, n: plays(a) }] : [])).sort((a, b) => a.y - b.y)
  let half = years.reduce((t, x) => t + x.n, 0) / 2
  const era = years.find((x) => (half -= x.n) <= 0)?.y
  const near = new Map(styles.all.map((k) => [k, k === lead ? 1 : styles.near(k, lead)]))
  const fits = albums
    .flatMap((a) => {
      const own = [...styles.of(a.id)].map((k) => near.get(k)!)
      const fit = Math.max(0, ...own)
      if (fit < RELATED) return []
      const close = era && a.year ? Math.max(0, 1 - Math.abs(a.year - era) / 20) : 0.3
      return [{ a, core: fit === 1, score: 3 * fit + 1.5 * close + Math.min(1.5, Math.log2(1 + plays(a)) / 3) + rng() * 0.4 }]
    })
    .sort((x, y) => Number(y.core) - Number(x.core) || y.score - x.score || (x.a.id < y.a.id ? -1 : 1))
  const pool: Album[] = []
  const per = new Map<string, number>()
  for (const { a, core } of fits) {
    const k = artistKey(a.artist)
    if (pool.length >= (core ? POOL : ENOUGH) || (per.get(k) ?? 0) >= PER_ARTIST) continue
    per.set(k, (per.get(k) ?? 0) + 1)
    pool.push(a)
  }
  if (per.size < MIN_ARTISTS) return
  // What else its albums are tagged with, the most common first.
  const also = new Map<string, number>()
  for (const a of pool) for (const k of styles.of(a.id)) if (k !== lead && near.get(k)! >= RELATED) also.set(k, (also.get(k) ?? 0) + 1)
  const others = [...also].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, 1).map(([k]) => styles.label(k))
  return { name: `${styles.label(lead)} mix`, artists: byPlays(pool, plays), albumIds: pool.map((a) => a.id), why: [...others, span(pool)].filter(Boolean).join(' · ') }
}

/** The artists of `pool`, by their plays, then as they come. */
function byPlays(pool: Album[], plays: (a: Album) => number): string[] {
  const m = new Map<string, { name: string; n: number }>()
  for (const a of pool) {
    const e = m.get(artistKey(a.artist)) ?? { name: a.artist, n: 0 }
    e.n += plays(a)
    m.set(artistKey(a.artist), e)
  }
  return [...m.values()].sort((x, y) => y.n - x.n).map((x) => x.name)
}

/** The years most of the albums are from, the outliers left out: "1988–1996". */
function span(pool: Album[]): string {
  const years = pool.flatMap((a) => a.year ?? []).sort((a, b) => a - b)
  if (!years.length) return ''
  const cut = Math.floor(years.length * 0.15)
  const [from, to] = [years[cut]!, years[years.length - 1 - cut]!]
  return from === to ? String(from) : `${from}–${to}`
}

/**
 * Without tags: the most played artist left and its five closest neighbours, by how often you
 * play them in the same sessions (the day jitters the ranking), repeated.
 */
function togetherMixes(albums: Album[], n: Map<string, number>, total: number, affinity: (a: string, b: string) => number, rng: () => number): Mix[] {
  const artists = new Map<string, { name: string; n: number }>()
  for (const a of albums) {
    const e = artists.get(artistKey(a.artist)) ?? { name: a.artist, n: 0 }
    e.n += n.get(a.id) ?? 0
    artists.set(artistKey(a.artist), e)
  }
  const left = [...artists].filter(([, x]) => x.n).sort(([a, x], [b, y]) => y.n - x.n || (a < b ? -1 : 1)).slice(0, TOP)
  const out: Mix[] = []
  while (left.length && out.length < MAX) {
    const [lead, { name, n: count }] = left.shift()!
    const near = left
      .map((e) => ({ e, aff: affinity(lead, e[0]) }))
      .filter((c) => c.aff >= NEAR)
      .map((c) => ({ ...c, score: c.aff * (0.75 + rng() / 2) }))
      .sort((x, y) => y.score - x.score)
      .slice(0, NEIGHBOURS)
    if (!near.length && (count < MIN_PLAYS || count < total * SOLO_SHARE)) continue
    for (const { e } of near) left.splice(left.indexOf(e), 1)
    const names = [name, ...near.map((c) => c.e[1].name)]
    const keys = names.map(artistKey)
    const own = albums.filter((a) => keys.includes(artistKey(a.artist))).sort((x, y) => (n.get(y.id) ?? 0) - (n.get(x.id) ?? 0))
    out.push({ name: `${name} mix`, artists: names, albumIds: own.map((a) => a.id), why: near.length ? 'often played together' : 'on repeat lately' })
  }
  return out
}

/** "A", "A and B", "A, B and more". */
export const mixLine = ({ artists: [a, b, ...more] }: Pick<Mix, 'artists'>) => (more.length ? `${a}, ${b} and more` : b ? `${a} and ${b}` : a!)

/** The 2×2 collage: the best fitting album of each artist, the most played artist first, then their next, up to four. */
export function mixCovers(mix: Mix, albums: Album[]): Album[] {
  const byId = new Map(albums.map((a) => [a.id, a]))
  const pool = mix.albumIds.flatMap((id) => byId.get(id) ?? [])
  const by = mix.artists.map((a) => pool.filter((al) => artistKey(al.artist) === artistKey(a)))
  const out: Album[] = []
  for (let i = 0; out.length < 4 && by.some((l) => l[i]); i++) for (const l of by) if (l[i] && out.length < 4) out.push(l[i]!)
  return out
}

/**
 * The songs the mix opens with: one per artist in turn, then a second round, at most six,
 * each drawn from that artist's three most played on the mix's albums (the day picks which), one
 * copy of each title.
 */
export function mixSongs(mix: Mix, songs: Song[], playsOf: (s: Song) => number, day: number): Song[] {
  const rng = seededRng(day)
  const keys = mix.artists.map(artistKey)
  const by = keys.map(() => [] as Song[])
  const ids = new Set(mix.albumIds)
  for (const s of songs) {
    if (!ids.has(s.albumId)) continue
    const i = keys.indexOf(artistKey(s.artist))
    if (i >= 0) by[i]!.push(s)
  }
  const tops = by.map((l) => {
    const titles = new Set<string>()
    return l
      .map((s) => ({ s, n: playsOf(s) }))
      .sort((x, y) => y.n - x.n || (x.s.id < y.s.id ? -1 : 1))
      .filter(({ s }) => !titles.has(trackKeys(s.artist, s.title).base) && !!titles.add(trackKeys(s.artist, s.title).base))
      .slice(0, 3)
      .map((x) => x.s)
  })
  const out: Song[] = []
  for (let round = 0; round < 2; round++)
    for (const l of tops) {
      if (l.length && out.length < 6) out.push(l.splice(Math.floor(rng() * l.length), 1)[0]!)
    }
  return out
}

/**
 * Discovery's opening songs: an unplayed track from each of the first three unheard albums,
 * then the least played (at most once) tracks of `artists`, unplayed first; the day picks which,
 * one copy of each title, at most six.
 */
export function discoverySongs(unheard: Album[], artists: string[], songs: Song[], playsOf: (s: Song) => number, day: number): Song[] {
  const rng = seededRng(day)
  const pick = (l: Song[]) => l.splice(Math.floor(rng() * l.length), 1)[0]!
  const ids = unheard.slice(0, 3).map((a) => a.id)
  const keys = new Set(artists.map(artistKey))
  const fresh = ids.map(() => [] as Song[])
  const cuts: [Song[], Song[]] = [[], []]
  for (const s of songs) {
    const i = ids.indexOf(s.albumId)
    if (i < 0 && !keys.has(artistKey(s.artist))) continue
    const n = playsOf(s)
    if (i >= 0) n === 0 && fresh[i]!.push(s)
    else if (n <= 1) cuts[n as 0 | 1].push(s)
  }
  const titles = new Set<string>()
  const out: Song[] = []
  const add = (s: Song) => {
    const k = trackKeys(s.artist, s.title).base
    if (!titles.has(k) && titles.add(k)) out.push(s)
  }
  for (const l of fresh) if (l.length) add(pick(l))
  for (const l of cuts) while (l.length && out.length < 6) add(pick(l))
  return out
}

/** The station's name, stable for the day: "discovery · 2026-12-11" (`day` is dayNumber, the local date). */
export const discoveryStation = (day: number) => `discovery · ${String(day).replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')}`
