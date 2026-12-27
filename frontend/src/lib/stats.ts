// Aggregation of a play history, all in the browser.
// Ported from the LastFMVisualizer's buckets.ts, with two changes: a day granularity, and
// buckets in local time instead of UTC, so "the last 7 days" means your days. Local days are
// stepped with calendar arithmetic (new Date(y, m, d + 1)), never + 86400, so DST changes
// give 23- and 25-hour days instead of drifting bucket edges.

export interface Scrobble {
  uts: number
  artist: string
  album: string
  track: string
}
export type Dimension = 'artist' | 'album' | 'track'
export type Granularity = 'day' | 'week' | 'month'
export interface Bucket {
  bucketStart: number
  key: string
  count: number
}

const at = (uts: number) => new Date(uts * 1000)
const secs = (d: Date) => d.getTime() / 1000

/** Local midnight of the day `uts` falls in. */
export const dayStart = (uts: number) => {
  const d = at(uts)
  return secs(new Date(d.getFullYear(), d.getMonth(), d.getDate()))
}
/** Local midnight of the Monday that starts the week of `uts`. */
export const weekStart = (uts: number) => {
  const d = at(uts)
  return secs(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)))
}
/** Local midnight of the 1st of the month. */
export const monthStart = (uts: number) => {
  const d = at(uts)
  return secs(new Date(d.getFullYear(), d.getMonth(), 1))
}
export const bucketStart = (uts: number, g: Granularity) => (g === 'day' ? dayStart(uts) : g === 'week' ? weekStart(uts) : monthStart(uts))

/** The start of the bucket after the one starting at `start`. */
export function nextStart(start: number, g: Granularity): number {
  const d = at(start)
  if (g === 'month') return secs(new Date(d.getFullYear(), d.getMonth() + 1, 1))
  return secs(new Date(d.getFullYear(), d.getMonth(), d.getDate() + (g === 'week' ? 7 : 1)))
}

// Album and track names are prefixed with the artist so equal titles by different artists stay apart.
// the " - " join can merge two exotic names (artist "a - b" + album "c" vs artist "a" + album "b - c"); use a tuple key if it ever matters.
export function itemName(s: Scrobble, dim: Dimension): string {
  if (dim === 'artist') return s.artist
  return `${s.artist} - ${dim === 'album' ? s.album || '(no album)' : s.track}`
}

/** The row a play counts as in a list, so one song credited in two ways is one entry (lib/credits.ts). */
export type As = (s: Scrobble, dim: Dimension) => Scrobble
export const asIs: As = (s) => s

export interface TopItem {
  name: string
  total: number
  artist: string
  /** The album or track title; the artist for the artist dimension. */
  title: string
  /** The album of the first scrobble seen, for tracks (to find a cover). */
  album: string
}

/** Most played first; equal totals sorted by name so the result is stable. */
export function topItems(rows: Scrobble[], dim: Dimension, n: number, as = asIs): TopItem[] {
  const totals = new Map<string, TopItem>()
  for (const r of rows) {
    const s = as(r, dim)
    const name = itemName(s, dim)
    const hit = totals.get(name)
    if (hit) hit.total++
    else totals.set(name, { name, total: 1, artist: s.artist, title: dim === 'artist' ? s.artist : dim === 'album' ? s.album || '(no album)' : s.track, album: s.album })
  }
  return [...totals.values()].sort((a, b) => b.total - a.total || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).slice(0, n)
}

/** Only buckets that have plays. Items not in `keep` (the top N names) are dropped. */
export function buildBuckets(rows: Scrobble[], dim: Dimension, g: Granularity, keep: string[], as = asIs): Bucket[] {
  const wanted = new Set(keep)
  const counts = new Map<string, Bucket>()
  for (const s of rows) {
    const key = itemName(as(s, dim), dim)
    if (!wanted.has(key)) continue
    const start = bucketStart(s.uts, g)
    const id = JSON.stringify([start, key])
    const b = counts.get(id)
    if (b) b.count++
    else counts.set(id, { bucketStart: start, key, count: 1 })
  }
  return [...counts.values()].sort((a, b) => a.bucketStart - b.bucketStart || (a.key < b.key ? -1 : 1))
}

/** Guards against bogus timestamps blowing up memory. */
export const MAX_BUCKETS: Record<Granularity, number> = { day: 40_000, week: 5000, month: 4800 }

/**
 * Chart-friendly shape: one list of periods (gaps filled with 0) and one count array per item,
 * in the order of `keep`. The periods run from `range.from` (or the first bucket) to
 * `range.to` (or the last). Over the cap returns empty, so callers must check.
 */
export function toSeries(buckets: Bucket[], g: Granularity, keep: string[], range: { from?: number; to?: number } = {}) {
  const empty = { starts: [] as number[], series: [] as Array<{ name: string; data: number[] }> }
  const first = range.from !== undefined ? bucketStart(range.from, g) : buckets[0]?.bucketStart
  const last = range.to !== undefined ? bucketStart(range.to, g) : buckets.at(-1)?.bucketStart
  if (first === undefined || last === undefined) return empty
  const starts: number[] = []
  const index = new Map<number, number>()
  for (let t = first; t <= last; t = nextStart(t, g)) {
    if (starts.length >= MAX_BUCKETS[g]) return empty
    index.set(t, starts.length)
    starts.push(t)
  }
  const byName = new Map(keep.map((name) => [name, new Array<number>(starts.length).fill(0)]))
  for (const b of buckets) {
    const i = index.get(b.bucketStart)
    const data = byName.get(b.key)
    if (i !== undefined && data) data[i] = b.count
  }
  return { starts, series: [...byName.entries()].map(([name, data]) => ({ name, data })) }
}

export interface Summary {
  total: number
  firstUts: number
  lastUts: number
}

export function summarize(rows: Pick<Scrobble, 'uts'>[]): Summary | null {
  if (rows.length === 0) return null
  let firstUts = Infinity
  let lastUts = -Infinity
  for (const s of rows) {
    if (s.uts < firstUts) firstUts = s.uts
    if (s.uts > lastUts) lastUts = s.uts
  }
  return { total: rows.length, firstUts, lastUts }
}

// --- periods ---

/**
 * The last `days` days, rolling: from the same local clock time `days` calendar days ago until
 * now (a DST change makes it an hour longer or shorter, never shifts the clock time). This is
 * what Last.fm's own 7-day and 30-day charts count; measured on the owner's history, a
 * window from local midnight was 25 % off for the top artist. The previous window is the
 * `days` days before that.
 */
export function windowOf(days: number, now: number): { from: number; to: number; prevFrom: number } {
  const from = sameTimeDaysBefore(now, days)
  return { from, to: now, prevFrom: sameTimeDaysBefore(from, days) }
}

function sameTimeDaysBefore(uts: number, days: number) {
  const d = at(uts)
  return secs(new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, d.getHours(), d.getMinutes(), d.getSeconds()))
}

export interface Totals {
  scrobbles: number
  artists: number
  albums: number
  tracks: number
  perDay: number
}

export function totals(rows: Scrobble[], days: number, as = asIs): Totals {
  const artists = new Set<string>()
  const albums = new Set<string>()
  const tracks = new Set<string>()
  for (const s of rows) {
    artists.add(s.artist)
    if (s.album) albums.add(itemName(as(s, 'album'), 'album'))
    tracks.add(itemName(as(s, 'track'), 'track'))
  }
  return { scrobbles: rows.length, artists: artists.size, albums: albums.size, tracks: tracks.size, perDay: rows.length / days }
}

/** The change from `prev` to `now` as a fraction (0.12 is +12 %), or null when there is nothing to compare. */
export const change = (now: number, prev: number) => (prev ? (now - prev) / prev : null)

/** Rows with `from <= uts < to`. */
export const between = (rows: Scrobble[], from: number, to: number) => rows.filter((s) => s.uts >= from && s.uts < to)

export interface PeriodStats {
  from: number
  to: number
  days: number
  /** All of the history; nothing came before it to compare with. */
  all: boolean
  rows: Scrobble[]
  now: Totals
  prev: Totals
  /** Change against the previous window, per total. */
  delta: Record<keyof Totals, number | null>
  /** How its plays are named in lists. */
  as: As
}

/** The last `days` days, or with 0 all of `rows` (newest first). */
export function periodStats(rows: Scrobble[], days: number, now: number, as = asIs): PeriodStats {
  if (!days) {
    const from = rows.at(-1)?.uts ?? now
    const span = Math.max(1, Math.ceil((now - from) / 86400))
    const a = totals(rows, span, as)
    const none = Object.fromEntries(Object.keys(a).map((k) => [k, null])) as PeriodStats['delta']
    return { from, to: now, days: span, all: true, rows, now: a, prev: totals([], span), delta: none, as }
  }
  const w = windowOf(days, now)
  const cur = between(rows, w.from, w.to + 1)
  const a = totals(cur, days, as)
  const b = totals(between(rows, w.prevFrom, w.from), days, as)
  const delta = Object.fromEntries((Object.keys(a) as Array<keyof Totals>).map((k) => [k, change(a[k], b[k])])) as PeriodStats['delta']
  return { from: w.from, to: w.to, days, all: false, rows: cur, now: a, prev: b, delta, as }
}

/** The chart grouping for a period, in days (null is all time). */
export const granularityFor = (days: number | null): Granularity => (days === null ? 'month' : days <= 30 ? 'day' : 'week')

/** "+12 %", "−3 %", "±0 %", or "" with nothing to compare. */
export function formatChange(c: number | null): string {
  if (c === null) return ''
  const pct = Math.round(c * 100)
  return pct > 0 ? `+${pct} %` : pct < 0 ? `−${-pct} %` : '±0 %'
}

/** A text bar of `width` cells for value / max, with eighth-cell precision: "███▍". */
export function textBar(value: number, max: number, width: number): string {
  if (max <= 0 || value <= 0) return ''
  const eighths = Math.max(1, Math.round((value / max) * width * 8))
  return '█'.repeat(Math.floor(eighths / 8)) + (['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'][eighths % 8] ?? '')
}

/** Scrobble counts by local time: `week` is [weekday, Monday = 0][hour], `year` is [month][hour]. */
export function listeningClock(rows: Pick<Scrobble, 'uts'>[]): { week: number[][]; year: number[][] } {
  const grid = (n: number) => Array.from({ length: n }, () => new Array<number>(24).fill(0))
  const week = grid(7)
  const year = grid(12)
  for (const s of rows) {
    const d = at(s.uts)
    week[(d.getDay() + 6) % 7]![d.getHours()]!++
    year[d.getMonth()]![d.getHours()]!++
  }
  return { week, year }
}

/** Local New Year of `year` and of the year after, for `between`. */
export const yearBounds = (year: number): [number, number] => [secs(new Date(year, 0, 1)), secs(new Date(year + 1, 0, 1))]

// --- a year of listening ---

export interface CalendarDay {
  /** Local date, "2026-03-14". */
  date: string
  /** Local midnight. */
  start: number
  /** Monday = 0. */
  weekday: number
  minutes: number
  plays: number
  /** 0 is no plays; 1–4 are the quartiles of the played days' minutes. */
  level: number
}
export interface Calendar {
  /** 53 Monday-first weeks, oldest first; the last holds today. Days after today are null. */
  weeks: Array<Array<CalendarDay | null>>
  /** Every day up to today, oldest first. */
  days: CalendarDay[]
  /** The minutes at the 25th, 50th and 75th percentile of the played days. */
  thresholds: number[]
}

const pad2 = (n: number) => String(n).padStart(2, '0')
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`

/**
 * isoDate of a play's local day. A history comes a day at a time, so this makes a Date per day,
 * not per play (tens of thousands of them); any order still gives the right date.
 */
export function localDays(): (uts: number) => string {
  let from = Infinity
  let to = -Infinity
  let date = ''
  return (uts) => {
    if (uts < from || uts >= to) {
      const d = at(uts)
      from = secs(new Date(d.getFullYear(), d.getMonth(), d.getDate()))
      to = secs(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1))
      date = isoDate(d)
    }
    return date
  }
}

/**
 * The last 53 weeks in local time, day by day, like a contribution graph. A row has no duration,
 * so `secondsOf` says how long a play was (the song's length from the library). Days are stepped
 * as calendar dates and keyed by local date, so a DST day stays one cell.
 */
export function calendarDays(rows: Scrobble[], now: number, secondsOf: (s: Scrobble) => number): Calendar {
  const first = at(weekStart(now))
  const today = isoDate(at(now))
  const days: CalendarDay[] = []
  for (let i = 0; i < 53 * 7; i++) {
    const d = new Date(first.getFullYear(), first.getMonth(), first.getDate() - 52 * 7 + i)
    days.push({ date: isoDate(d), start: secs(d), weekday: i % 7, minutes: 0, plays: 0, level: 0 })
    if (days.at(-1)!.date === today) break
  }
  const index = new Map(days.map((d) => [d.date, d]))
  const dayOf = localDays()
  for (const s of rows) {
    if (s.uts < days[0]!.start || s.uts > now) continue
    const day = index.get(dayOf(s.uts))!
    day.plays++
    day.minutes += secondsOf(s) / 60
  }
  const played = days
    .filter((d) => d.plays)
    .map((d) => d.minutes)
    .sort((a, b) => a - b)
  const thresholds = [0.25, 0.5, 0.75].map((q) => played[Math.floor(q * (played.length - 1))] ?? 0)
  for (const d of days) if (d.plays) d.level = 1 + thresholds.filter((t) => d.minutes > t).length
  const weeks = Array.from({ length: 53 }, (_, w) => Array.from({ length: 7 }, (_, i) => days[w * 7 + i] ?? null))
  return { weeks, days, thresholds }
}

/** Runs of days with a play, oldest first. `current` ends today, or yesterday while today has none yet. */
export function streaks(days: Array<Pick<CalendarDay, 'plays'>>): { current: number; longest: number } {
  let run = 0
  let longest = 0
  for (const d of days) {
    run = d.plays ? run + 1 : 0
    longest = Math.max(longest, run)
  }
  let current = run
  if (!current) for (let i = days.length - 2; i >= 0 && days[i]!.plays; i--) current++
  return { current, longest }
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** Listening time: "45 min", "2.4 h". */
export const formatMinutes = (m: number) => (m < 59.5 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`)
/** "Tue 2026-03-14 · 2.4 h · 31 plays", or "· no plays". */
export const dayText = (d: CalendarDay) =>
  `${WEEKDAYS[d.weekday]} ${d.date} · ${d.plays ? `${formatMinutes(d.minutes)} · ${d.plays} play${d.plays === 1 ? '' : 's'}` : 'no plays'}`
