// "Guess": a few seconds of a song from the library, and four names to choose from. The day's ten
// are worked out from the date and the library alone, so everyone here gets the same.
import type { Album, Song } from '../api/subsonic'
import type { GuessDays } from '../api/niche'
import { albumGenres } from './facets'
import { artistKey, seededRng } from './radio'

export interface Round {
  song: Song
  /** Where in the song it starts, in seconds. */
  at: number
  /** Four songs by four artists, the right one among them. */
  options: Song[]
}

export const ROUNDS = 10
/** Seconds of a song. */
export const CLIP = 15
/** What a right answer brings when the song has run out. */
const LEAST = 10
/** Too short to start in the middle of. */
const SHORT = 45

/** A number in [0, 1) that only depends on the words. */
function luck(words: string): number {
  let h = 2166136261
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 16777619)
  return seededRng(h)()
}
const drawn = (songs: Song[], seed: string) =>
  songs
    .map((song) => ({ song, n: luck(`${seed}:${song.id}`) }))
    .sort((a, b) => a.n - b.n || (a.song.id < b.song.id ? -1 : 1))
    .map((x) => x.song)

const by = (s: Song) => artistKey(s.artist)

/**
 * A game: songs drawn from `pool` by `seed`, every one by someone else as far as the artists go.
 * The wrong names are of the same style or time where there are enough, or it would be easy.
 * A song that joins or leaves the library changes little: each has its own luck.
 */
export function rounds(pool: Song[], albums: Album[], seed: string, n = ROUNDS): Round[] {
  const usable = pool.filter((s) => s.duration >= SHORT && s.artist && s.title)
  const styles = new Map(albums.map((a) => [a.id, new Set(albumGenres(a).map((g) => g.toLowerCase()))]))
  const artists = new Set(usable.map(by))
  if (artists.size < 4) return []
  const songs: Song[] = []
  const used = new Set<string>()
  for (const s of drawn(usable, seed)) {
    if (songs.length === n) break
    if (used.has(by(s))) continue
    used.add(by(s))
    songs.push(s)
  }
  const mixed = drawn(usable, seed + ':names')
  return songs.map((song) => {
    const mine = styles.get(song.albumId)
    const like = (s: Song) => (mine && [...(styles.get(s.albumId) ?? [])].some((g) => mine.has(g)) ? 2 : 0) + (song.year && s.year && Math.abs(s.year - song.year) <= 5 ? 1 : 0)
    const taken = new Set([by(song)])
    const wrong: Song[] = []
    // Each song's own order, or the same few names would come up every time.
    const from = Math.floor(luck(`${seed}:${song.id}:from`) * mixed.length)
    const order = [...mixed.slice(from), ...mixed.slice(0, from)]
    for (const least of [3, 2, 1, 0])
      for (const s of order) {
        if (wrong.length === 3) break
        if (taken.has(by(s)) || like(s) < least) continue
        taken.add(by(s))
        wrong.push(s)
      }
    const at = Math.floor(song.duration * (0.2 + 0.4 * luck(`${seed}:${song.id}:at`)))
    return { song, at: Math.min(at, Math.floor(song.duration - CLIP - 5)), options: drawn([song, ...wrong], `${seed}:${song.id}`) }
  })
}

/** What a right answer brings after so many seconds of the song. */
export const points = (seconds: number) => Math.round(100 - (100 - LEAST) * Math.min(1, Math.max(0, seconds / CLIP)))

export interface Answer {
  /** The id chosen. */
  pick: string
  points: number
}

/** The day's game on this device: a reload goes on with it, and a result the server missed is sent again. */
export interface SavedGuess {
  day: string
  answers: Answer[]
  /** The songs, to notice when the library has changed under it. */
  songs: string[]
  /** Played to the end. */
  result?: { score: number; marks: string }
  sent?: boolean
}
export const guessKey = (user: string) => `niche.guess.${user.toLowerCase()}`
export function savedGuess(user: string): SavedGuess | undefined {
  try {
    const had = JSON.parse(localStorage.getItem(guessKey(user)) ?? 'null') as SavedGuess | null
    return had && typeof had.day === 'string' && Array.isArray(had.answers) && Array.isArray(had.songs) ? had : undefined
  } catch {
    return undefined
  }
}

export const total = (answers: Answer[]) => answers.reduce((n, a) => n + a.points, 0)
export const marksOf = (rs: Round[], answers: Answer[]) => answers.map((a, i) => (a.pick === rs[i]?.song.id ? '1' : '0')).join('')
export const blocks = (marks: string) => [...marks].map((m) => (m === '1' ? '■' : '□')).join('')

/** `2026-12-26`, by the local clock. */
export const dayOf = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')

export interface Standing {
  who: string
  /** Of `day`; missing when they have not played it. */
  today?: { score: number; marks: string }
  /** Over seven days. */
  week: number
  played: number
}
/** The day `n` days before. */
const before = (day: string, n: number) => new Date(Date.parse(day) - n * 86400e3).toISOString().slice(0, 10)

/** Everyone's scores of the seven days up to `day`, the day's best first, then by the week's. */
export function standings({ days }: GuessDays, day: string): Standing[] {
  const out = new Map<string, Standing>()
  const first = before(day, 6)
  for (const [d, table] of Object.entries(days)) {
    if (d < first) continue
    for (const { who, score, marks } of table) {
      const s = out.get(who) ?? { who, week: 0, played: 0 }
      s.week += score
      s.played++
      if (d === day) s.today = { score, marks }
      out.set(who, s)
    }
  }
  return [...out.values()].sort((a, b) => (b.today?.score ?? -1) - (a.today?.score ?? -1) || b.week - a.week || (a.who < b.who ? -1 : 1))
}
