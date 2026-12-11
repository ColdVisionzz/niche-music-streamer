// Mixes on home: your most played artists of the last 90 days, grouped by how
// often you play them in the same sessions, each an endless radio seeded by the whole group.
// Pure, so the home row and the tests share it; `day` (dayNumber) makes it stable through a day.
import type { Album, Song } from '../api/subsonic'
import { artistKey, seededRng } from './radio'
import { trackKeys } from './normalise'
import type { Scrobble } from './stats'

export interface Mix {
  name: string
  /** Display names, the most played first. */
  artists: string[]
}

const DAY = 86400
const WINDOW = 90 * DAY
/** Fewer plays in the window: no mixes. */
const MIN_PLAYS = 30
const TOP = 20
const MAX = 4
const NEIGHBOURS = 5
/** Least co-play affinity (coPlayAffinity, 0 to 1) to pull an artist into a mix. */
const NEAR = 0.1
/** An artist nobody shares sessions with makes a mix of its own only with this share of the window, and this many plays. */
const SOLO_SHARE = 0.25

/** The local date as one number (20261211), the seed that changes the mixes once a day. */
export const dayNumber = (d: Date) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()

/**
 * Up to four mixes: take the most played artist left, pull in its five closest neighbours (with
 * a little of the day's jitter in the ranking, so the mixes shift from day to day), repeat.
 * `rows` is the history, newest first; `affinity` takes artistKeys (affinityOf on the whole
 * history, shared with the radio); `inLibrary` keeps out artists the library doesn't have.
 */
export function mixes(rows: Scrobble[], affinity: (a: string, b: string) => number, inLibrary: (key: string) => boolean, now: number, day: number): Mix[] {
  const since = now - WINDOW
  const plays = new Map<string, { name: string; n: number }>()
  let total = 0
  for (const r of rows) {
    if (r.uts < since) break
    total++
    const k = artistKey(r.artist)
    const p = plays.get(k)
    if (p) p.n++
    else plays.set(k, { name: r.artist, n: 1 })
  }
  if (total < MIN_PLAYS) return []
  const rng = seededRng(day)
  const left = [...plays].filter(([k]) => inLibrary(k)).sort(([a, x], [b, y]) => y.n - x.n || (a < b ? -1 : 1)).slice(0, TOP)
  const out: Mix[] = []
  while (left.length && out.length < MAX) {
    const [lead, { name, n }] = left.shift()!
    const near = left
      .map((e) => ({ e, aff: affinity(lead, e[0]) }))
      .filter((c) => c.aff >= NEAR)
      .map((c) => ({ ...c, score: c.aff * (0.75 + rng() / 2) }))
      .sort((x, y) => y.score - x.score)
      .slice(0, NEIGHBOURS)
    if (!near.length && (n < MIN_PLAYS || n < total * SOLO_SHARE)) continue
    for (const { e } of near) left.splice(left.indexOf(e), 1)
    out.push({ name: `${name} mix`, artists: [name, ...near.map((c) => c.e[1].name)] })
  }
  return out
}

/** A genre names the mix when this share of its artists' albums has it. */
const GENRE_SHARE = 0.6

/**
 * Names the mixes after what's in them: "shoegaze mix" when most of their artists' albums
 * share a genre, else "<lead artist> mix". A genre an earlier mix took falls back to the lead
 * artist, who is in one mix only, so the names stay apart.
 */
export function nameMixes(list: Mix[], albums: Album[]): Mix[] {
  const taken = new Set<string>()
  return list.map((mix) => {
    const keys = new Set(mix.artists.map(artistKey))
    const own = albums.filter((a) => keys.has(artistKey(a.artist)))
    const count = new Map<string, number>()
    for (const a of own)
      for (const g of new Set((a.genres?.length ? a.genres.map((x) => x.name) : [a.genre ?? '']).map((x) => x.trim().toLowerCase())))
        if (g) count.set(g, (count.get(g) ?? 0) + 1)
    const [genre, n] = [...count].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))[0] ?? ['', 0]
    const name = genre && n >= own.length * GENRE_SHARE && !taken.has(genre) ? genre : mix.artists[0]!
    taken.add(name)
    return { ...mix, name: `${name} mix` }
  })
}

/** "A", "A and B", "A, B and more". */
export const mixLine = ({ artists: [a, b, ...more] }: Mix) => (more.length ? `${a}, ${b} and more` : b ? `${a} and ${b}` : a!)

const newest = (x: Album, y: Album) => (y.year ?? 0) - (x.year ?? 0) || (y.created ?? '').localeCompare(x.created ?? '')

/** The 2×2 collage: each artist's newest album, then their next newest, up to four. */
export function mixCovers(mix: Mix, albums: Album[]): Album[] {
  const by = mix.artists.map((a) => albums.filter((al) => artistKey(al.artist) === artistKey(a)).sort(newest))
  const out: Album[] = []
  for (let i = 0; out.length < 4 && by.some((l) => l[i]); i++) for (const l of by) if (l[i] && out.length < 4) out.push(l[i]!)
  return out
}

/**
 * The songs the mix opens with: one per artist in turn, then a second round, at most six,
 * each drawn from that artist's three most played (the day picks which), one copy of each title.
 */
export function mixSongs(mix: Mix, songs: Song[], playsOf: (s: Song) => number, day: number): Song[] {
  const rng = seededRng(day)
  const keys = mix.artists.map(artistKey)
  const by = keys.map(() => [] as Song[])
  for (const s of songs) {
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
