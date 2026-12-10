// Wrapped: one calendar year of your play log, told as a few facts to step
// through. Pure: the view passes the lookup from a history row to its library album (for covers)
// and each play's length. Years and hours are local, like the rest of lib/stats.ts.
import { between, isoDate, itemName, streaks, yearBounds, type Scrobble } from './stats'

export interface WrappedSong {
  artist: string
  track: string
  /** The library album the play matched, for its cover. */
  albumId?: string
}
export interface Wrapped {
  year: number
  plays: number
  hours: number
  /** Days with at least one play. */
  days: number
  topArtists: Array<{ name: string; plays: number; top: WrappedSong & { plays: number }; albumId?: string }>
  topAlbums: Array<{ artist: string; album: string; plays: number; albumId?: string }>
  topSong?: WrappedSong & { plays: number }
  /** The most plays of one song on one local day; only when it's 2 or more. */
  loopDay?: { song: WrappedSong; date: string; count: number }
  /** Artists whose first play ever is in this year; examples are the most played of them. */
  newArtists: { count: number; examples: Array<{ name: string; albumId?: string }> }
  /** Shares of plays from 22:00 and before 08:00, the busiest hour, and plays per hour. */
  clock: { nightOwl: number; earlyBird: number; peakHour: number; hours: number[] }
  longestStreak: number
  firstSong?: { song: WrappedSong; at: number }
  /** Every year with plays, newest first. */
  yearsWithData: number[]
}

type Tally = { key: string; plays: number; row: Scrobble }

/** Plays per key, most first; ties by key so the result is stable. `row` is the first row seen. */
function tally(rows: Scrobble[], key: (r: Scrobble) => string): Tally[] {
  const m = new Map<string, Tally>()
  for (const r of rows) {
    const k = key(r)
    const hit = m.get(k)
    if (hit) hit.plays++
    else m.set(k, { key: k, plays: 1, row: r })
  }
  return [...m.values()].sort((a, b) => b.plays - a.plays || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

const localDate = (uts: number) => isoDate(new Date(uts * 1000))

export const yearsWithData = (rows: Scrobble[]) => [...new Set(rows.map((r) => new Date(r.uts * 1000).getFullYear()))].sort((a, b) => b - a)

/** The year to offer from home: this one in December, last one in January, once it has 50 plays. */
export function offeredYear(rows: Scrobble[], now: Date): number | undefined {
  const month = now.getMonth()
  const year = month === 11 ? now.getFullYear() : month === 0 ? now.getFullYear() - 1 : undefined
  return year !== undefined && between(rows, ...yearBounds(year)).length >= 50 ? year : undefined
}

export function wrapped(all: Scrobble[], year: number, albumOf: (r: Scrobble) => string | undefined, secondsOf: (r: Scrobble) => number): Wrapped {
  const [from, to] = yearBounds(year)
  const rows = between(all, from, to)
  const song = (r: Scrobble): WrappedSong => ({ artist: r.artist, track: r.track, albumId: albumOf(r) })
  const top = (t: Tally) => ({ ...song(t.row), plays: t.plays })

  const artists = tally(rows, (r) => r.artist)
  const topArtists = artists.slice(0, 5).map((a) => {
    const theirs = rows.filter((r) => r.artist === a.key)
    const album = tally(theirs.filter(albumOf), (r) => albumOf(r)!)[0]
    return { name: a.key, plays: a.plays, top: top(tally(theirs, (r) => r.track)[0]!), albumId: album?.key }
  })
  const topAlbums = tally(
    rows.filter((r) => r.album),
    (r) => itemName(r, 'album'),
  )
    .slice(0, 5)
    .map((t) => ({ artist: t.row.artist, album: t.row.album, plays: t.plays, albumId: albumOf(t.row) }))
  const songTop = tally(rows, (r) => itemName(r, 'track'))[0]

  const loop = tally(rows, (r) => `${localDate(r.uts)}\0${itemName(r, 'track')}`)[0]
  const loopDay = loop && loop.plays > 1 ? { song: song(loop.row), date: localDate(loop.row.uts), count: loop.plays } : undefined

  const firstEver = new Map<string, number>()
  for (const r of all) firstEver.set(r.artist, Math.min(firstEver.get(r.artist) ?? Infinity, r.uts))
  const fresh = artists.filter((a) => firstEver.get(a.key)! >= from)

  const hours = new Array<number>(24).fill(0)
  for (const r of rows) hours[new Date(r.uts * 1000).getHours()]!++
  const share = (h: number[]) => (rows.length ? h.reduce((a, b) => a + b, 0) / rows.length : 0)

  // a Set of local dates walked day by day; 366 lookups, no calendar grid needed.
  const played = new Set(rows.map((r) => localDate(r.uts)))
  const days: Array<{ plays: number }> = []
  for (let d = new Date(year, 0, 1); d.getFullYear() === year; d = new Date(year, d.getMonth(), d.getDate() + 1)) days.push({ plays: played.has(isoDate(d)) ? 1 : 0 })

  const first = rows.reduce<Scrobble | undefined>((a, r) => (!a || r.uts < a.uts ? r : a), undefined)
  return {
    year,
    plays: rows.length,
    hours: rows.reduce((sum, r) => sum + secondsOf(r), 0) / 3600,
    days: played.size,
    topArtists,
    topAlbums,
    topSong: songTop && top(songTop),
    loopDay,
    newArtists: { count: fresh.length, examples: fresh.slice(0, 3).map((a) => ({ name: a.key, albumId: albumOf(a.row) })) },
    clock: { nightOwl: share(hours.slice(22)), earlyBird: share(hours.slice(0, 8)), peakHour: hours.indexOf(Math.max(...hours)), hours },
    longestStreak: streaks(days).longest,
    firstSong: first && { song: song(first), at: first.uts },
    yearsWithData: yearsWithData(all),
  }
}
