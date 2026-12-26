// Back to a time in your own history: a day, a month, a season or a year of it, what it sounded
// like, and a queue that plays it again. Pure; the page is views/ThenView.tsx, `>back to` its command.
import type { Song } from '../api/subsonic'
import { clean, trackKeys } from './normalise'
import { artistKey } from './radio'
import { dayStart, isoDate, nextStart, type Scrobble } from './stats'

export type Grain = 'day' | 'month' | 'season' | 'year'
export interface When {
  grain: Grain
  /** Its address: 2019, 2019-07, 2019-summer, 2019-07-14. */
  key: string
  /** "14 july 2019", "winter 2019–20". */
  label: string
  /** Unix seconds, local midnights; `to` is the first moment after it. */
  from: number
  to: number
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
/** Each by its first month. Winter belongs to the year it starts in. */
const SEASONS: Record<string, number> = { spring: 2, summer: 5, autumn: 8, winter: 11 }
const secs = (y: number, m: number, d = 1) => new Date(y, m, d).getTime() / 1000

export function dayOf(y: number, m: number, d: number): When | undefined {
  const date = new Date(y, m, d)
  if (date.getMonth() !== m || date.getDate() !== d) return
  return { grain: 'day', key: isoDate(date), label: `${d} ${MONTHS[m]} ${y}`, from: secs(y, m, d), to: secs(y, m, d + 1) }
}
export const monthOf = (y: number, m: number): When => {
  const d = new Date(y, m)
  return { grain: 'month', key: isoDate(d).slice(0, 7), label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, from: secs(y, m), to: secs(y, m + 1) }
}
export const yearOf = (y: number): When => ({ grain: 'year', key: String(y), label: String(y), from: secs(y, 0), to: secs(y + 1, 0) })
const seasonOf = (y: number, name: string): When => {
  const m = SEASONS[name]!
  return { grain: 'season', key: `${y}-${name}`, label: name === 'winter' ? `winter ${y}–${String(y + 1).slice(2)}` : `${name} ${y}`, from: secs(y, m), to: secs(y, m + 3) }
}

/** The time an address names; undefined when it names none. */
export function whenOf(key: string): When | undefined {
  const m = /^((?:19|20)\d\d)(?:-(\d\d)(?:-(\d\d))?|-(spring|summer|autumn|winter))?$/.exec(key)
  if (!m) return
  const [, y, month, day, season] = m
  if (season) return seasonOf(+y!, season)
  if (!month) return yearOf(+y!)
  if (+month < 1 || +month > 12) return
  return day ? dayOf(+y!, +month - 1, +day) : monthOf(+y!, +month - 1)
}

/**
 * The time a few words name: "2019", "july 2019", "jul", "14 july 2019", "summer 2016", "last
 * winter", "a year ago", "3 months ago", "yesterday". Without a year, the latest that has begun.
 */
export function parseWhen(text: string, now: Date): When | undefined {
  const t = text
    .toLowerCase()
    .replace(/[,.]/g, ' ')
    .replace(/\bfall\b/g, 'autumn')
    .replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .replace(/\b(the|in|of|to|my)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()]
  const past = (w: When | undefined) => (w && w.from <= now.getTime() / 1000 ? w : undefined)
  if (whenOf(t)) return past(whenOf(t))
  if (t === 'today') return dayOf(y, m, d)
  if (t === 'yesterday') {
    const b = new Date(y, m, d - 1)
    return dayOf(b.getFullYear(), b.getMonth(), b.getDate())
  }
  const back = /^(a|an|one|\d{1,3}) (day|week|month|year)s? ago$/.exec(t)
  if (back) {
    const n = /\d/.test(back[1]!) ? +back[1]! : 1
    if (back[2] === 'year') return monthOf(y - n, m)
    if (back[2] === 'month') return monthOf(y, m - n)
    const b = new Date(y, m, d - n * (back[2] === 'week' ? 7 : 1))
    return dayOf(b.getFullYear(), b.getMonth(), b.getDate())
  }
  if (t === 'this year') return yearOf(y)
  if (t === 'last year') return yearOf(y - 1)
  if (t === 'this month') return monthOf(y, m)
  if (t === 'last month') return monthOf(y, m - 1)
  const season = /^(last |this )?(spring|summer|autumn|winter)(?: ((?:19|20)\d\d))?$/.exec(t)
  if (season) {
    const name = season[2]!
    if (season[3]) return past(seasonOf(+season[3], name))
    // "last summer" said in one is the one before.
    const over = (w: When) => (season[1] === 'last ' ? w.to : w.from) <= now.getTime() / 1000
    return [y, y - 1, y - 2].map((x) => seasonOf(x, name)).find(over)
  }
  const named = /^(?:last )?(?:(\d{1,2}) )?([a-z]{3,9})(?: (\d{1,2}))?(?: ((?:19|20)\d\d))?$/.exec(t)
  const month = named ? MONTHS.findIndex((x) => x.startsWith(named[2]!)) : -1
  if (!named || month < 0) return
  const day = named[1] ?? named[3]
  const at = (year: number) => (day ? dayOf(year, month, +day) : monthOf(year, month))
  if (named[4]) return past(at(+named[4]))
  const last = t.startsWith('last ')
  // 29 february: the last one there was.
  for (let i = 0; i < 9; i++) {
    const w = at(y - i)
    if (w && (last ? w.to : w.from) <= now.getTime() / 1000) return w
  }
}

/** The one of its kind before (-1) or after (1), over the ones nothing was played in. */
export function beside(w: When, by: -1 | 1, rows: Pick<Scrobble, 'uts'>[]): When | undefined {
  // Rows are newest first.
  let uts: number | undefined
  if (by < 0) uts = rows.find((r) => r.uts < w.from)?.uts
  else for (const r of rows) {
    if (r.uts < w.to) break
    uts = r.uts
  }
  if (uts === undefined) return
  const d = new Date(uts * 1000)
  const [y, m] = [d.getFullYear(), d.getMonth()]
  if (w.grain === 'day') return dayOf(y, m, d.getDate())
  if (w.grain === 'month') return monthOf(y, m)
  if (w.grain === 'year') return yearOf(y)
  // January and February are in the winter of the year before.
  const name = Object.keys(SEASONS)[Math.floor(((m + 10) % 12) / 3)]!
  return seasonOf(m < 2 ? y - 1 : y, name)
}

export interface Met {
  artist: string
  /** Its first play ever, in this time. */
  uts: number
  /** Plays from then until now. */
  since: number
}
export interface Left {
  artist: string
  track: string
  album: string
  /** Plays in this time. */
  plays: number
}
export interface Then {
  /** Its plays, newest first. */
  rows: Scrobble[]
  /** Artists heard for the first time in it, the ones that stayed longest first. */
  met: Met[]
  /** Songs played more than once in it and never after, most played first. */
  left: Left[]
}

/** What one stretch of the history held. `left` waits until it is a while ago: a song of last week isn't left behind. */
export function lookBack(rows: Scrobble[], w: When, now: number): Then {
  const within: Scrobble[] = []
  const known = new Set<string>()
  const met = new Map<string, Met>()
  const songs = new Map<string, Left>()
  // Oldest first.
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!
    const who = artistKey(r.artist)
    if (r.uts < w.from) {
      known.add(who)
      continue
    }
    const had = met.get(who)
    if (had) had.since++
    if (r.uts >= w.to) {
      if (songs.size) songs.delete(trackKeys(r.artist, r.track).base)
      continue
    }
    within.push(r)
    if (!had && !known.has(who)) met.set(who, { artist: r.artist, uts: r.uts, since: 1 })
    const key = trackKeys(r.artist, r.track).base
    const song = songs.get(key)
    if (song) song.plays++
    else songs.set(key, { artist: r.artist, track: r.track, album: r.album, plays: 1 })
  }
  const WHILE = 90 * 86_400
  return {
    rows: within.reverse(),
    // A history starts somewhere: everyone is new in its first days.
    met: known.size ? [...met.values()].sort((a, b) => b.since - a.since || a.uts - b.uts) : [],
    left: now - w.to < WHILE ? [] : [...songs.values()].filter((s) => s.plays > 1).sort((a, b) => b.plays - a.plays || a.track.localeCompare(b.track)),
  }
}

export interface Again {
  song: Song
  plays: number
}
/**
 * The library's songs for `rows`, each once with its plays. A day comes in the order it was heard;
 * anything longer is mixed, the ones played most tending to the front, no artist twice in a row
 * while there is another.
 */
export function playAgain(rows: Pick<Scrobble, 'artist' | 'album' | 'track' | 'uts'>[], songs: Song[], n: number, inOrder: boolean, random: () => number = Math.random): Again[] {
  const want = new Map<string, { plays: number; album: string }>()
  for (const r of [...rows].sort((a, b) => a.uts - b.uts)) {
    const key = trackKeys(r.artist, r.track).base
    const had = want.get(key)
    if (had) had.plays++
    else want.set(key, { plays: 1, album: clean(r.album) })
  }
  const found = new Map<string, Song>()
  for (const song of songs)
    for (const artist of new Set([song.artist, song.displayAlbumArtist ?? song.artist])) {
      const key = trackKeys(artist, song.title).base
      const w = want.get(key)
      // On the album it was heard from, when the library has it twice.
      if (w && (!found.has(key) || (clean(song.album) === w.album && clean(found.get(key)!.album) !== w.album))) found.set(key, song)
    }
  const used = new Set<string>()
  const list = [...want].flatMap(([key, { plays }]) => {
    const song = found.get(key)
    if (!song || used.has(song.id)) return []
    used.add(song.id)
    return [{ song, plays }]
  })
  if (inOrder) return list.slice(0, n)
  const mixed = list.map((x) => ({ x, r: random() ** (1 / x.plays) })).sort((a, b) => b.r - a.r).map(({ x }) => x)
  const out: Again[] = []
  while (mixed.length && out.length < n) {
    const last = out.at(-1)?.song.artist
    const i = Math.max(0, mixed.findIndex((x) => x.song.artist !== last))
    out.push(...mixed.splice(i, 1))
  }
  return out
}

export interface YearRow {
  year: number
  /** Plays per month, january first. */
  months: number[]
}
/** Every year from the first play to `now`, the latest first. */
export function yearRows(rows: Pick<Scrobble, 'uts'>[], now: Date): YearRow[] {
  if (!rows.length) return []
  const first = new Date(rows.at(-1)!.uts * 1000).getFullYear()
  const out = Array.from({ length: Math.max(1, now.getFullYear() - first + 1) }, (_, i): YearRow => ({ year: now.getFullYear() - i, months: Array(12).fill(0) }))
  // Newest first: the month's start only moves when a play is before it.
  let from = Infinity
  let to = Infinity
  let months: number[] | undefined
  let m = 0
  for (const { uts } of rows) {
    if (uts < from || uts >= to) {
      const d = new Date(uts * 1000)
      m = d.getMonth()
      months = out[now.getFullYear() - d.getFullYear()]?.months
      from = secs(d.getFullYear(), m)
      to = nextStart(from, 'month')
    }
    if (months) months[m]!++
  }
  return out
}

/** A time to go to without one in mind: a month of `rows` with enough plays in it, at least half a year ago when there is one, and not `but`. */
export function someMonth(rows: Pick<Scrobble, 'uts'>[], now: Date, random: () => number = Math.random, but?: string): When | undefined {
  const all = yearRows(rows, now).flatMap(({ year, months }) => months.map((plays, m) => ({ w: monthOf(year, m), plays }))).filter((x) => x.w.key !== but)
  const good = all.filter((x) => x.plays >= 20)
  const old = good.filter((x) => x.w.to < dayStart(now.getTime() / 1000) - 180 * 86_400)
  const from = old.length ? old : good.length ? good : all.filter((x) => x.plays)
  return from[Math.floor(random() * from.length)]?.w
}
