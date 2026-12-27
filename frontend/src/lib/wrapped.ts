// Wrapped: one calendar year of your play log, told as a few facts to step
// through. Pure: the view passes the lookup from a history row to its library album (for covers)
// and each play's length. Years and hours are local, like the rest of lib/stats.ts.
import { asIs, between, isoDate, itemName, localDays, streaks, yearBounds, type As, type Scrobble } from './stats'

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
  topSongs: Array<WrappedSong & { plays: number }>
  /** The genres and moods of what you played, most first; a play of an album with two counts half for each. */
  styles: Array<{ name: string; share: number }>
  /** The most plays of one song on one local day; only when it's 2 or more. */
  loopDay?: { song: WrappedSong; date: string; count: number }
  /** Artists whose first play ever is in this year; examples are the most played of them. */
  newArtists: { count: number; examples: Array<{ name: string; albumId?: string }> }
  /** Shares of plays from 22:00 to 05:00 and from 05:00 to 08:00, the busiest hour, and plays per hour. */
  clock: { nightOwl: number; earlyBird: number; peakHour: number; hours: number[] }
  longestStreak: number
  /** Plays per day from 1 January, and where the longest run starts in it. */
  calendar: number[]
  streakFrom: number
  firstSong?: { song: WrappedSong; at: number }
  /** Every year with plays, newest first. */
  yearsWithData: number[]
}

type Tally = { key: string; plays: number; row: Scrobble }

function count(rows: Scrobble[], key: (r: Scrobble, i: number) => string): Map<string, Tally> {
  const m = new Map<string, Tally>()
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!
    const k = key(r, i)
    const hit = m.get(k)
    if (hit) hit.plays++
    else m.set(k, { key: k, plays: 1, row: r })
  }
  return m
}

const before = (a: Tally, b: Tally) => b.plays - a.plays || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/** Plays per key, most first; ties by key so the result is stable. `row` is the first row seen. */
const tally = (rows: Scrobble[], key: (r: Scrobble) => string): Tally[] => [...count(rows, key).values()].sort(before)

/** tally(rows, key)[0], without sorting thousands of songs to find it. */
function most(rows: Scrobble[], key: (r: Scrobble, i: number) => string): Tally | undefined {
  let best: Tally | undefined
  for (const t of count(rows, key).values()) if (!best || before(t, best) < 0) best = t
  return best
}

/** Newest first. One Date per year, not per play, for a history that comes in time order. */
export function yearsWithData(rows: Scrobble[]): number[] {
  const years = new Set<number>()
  let [from, to] = [Infinity, -Infinity]
  for (const r of rows) {
    if (r.uts >= from && r.uts < to) continue
    const year = new Date(r.uts * 1000).getFullYear()
    years.add(year)
    ;[from, to] = yearBounds(year)
  }
  return [...years].sort((a, b) => b - a)
}

/** The year to offer from home: this one in December, last one in January, once it has 50 plays. */
export function offeredYear(rows: Scrobble[], now: Date): number | undefined {
  const month = now.getMonth()
  const year = month === 11 ? now.getFullYear() : month === 0 ? now.getFullYear() - 1 : undefined
  return year !== undefined && between(rows, ...yearBounds(year)).length >= 50 ? year : undefined
}

export function wrapped(all: Scrobble[], year: number, albumOf: (r: Scrobble) => string | undefined, secondsOf: (r: Scrobble) => number, stylesOf: (albumId: string) => string[] = () => [], as: As = asIs): Wrapped {
  const [from, to] = yearBounds(year)
  const rows = between(all, from, to)
  const localDate = localDays()
  // One song or album credited in several ways is one, by the name `as` gives it (lib/credits.ts).
  const song = (r: Scrobble): WrappedSong => {
    const { artist, track } = as(r, 'track')
    return { artist, track, albumId: albumOf(r) }
  }
  const songName = (r: Scrobble) => itemName(as(r, 'track'), 'track')
  const top = (t: Tally) => ({ ...song(t.row), plays: t.plays })

  const artists = tally(rows, (r) => r.artist)
  const topArtists = artists.slice(0, 5).map((a) => {
    const theirs = rows.filter((r) => r.artist === a.key)
    const album = most(theirs.filter(albumOf), (r) => albumOf(r)!)
    return { name: a.key, plays: a.plays, top: top(most(theirs, songName)!), albumId: album?.key }
  })
  const topAlbums = tally(
    rows.filter((r) => r.album),
    (r) => itemName(as(r, 'album'), 'album'),
  )
    .slice(0, 5)
    .map((t) => {
      const { artist, album } = as(t.row, 'album')
      return { artist, album, plays: t.plays, albumId: albumOf(t.row) }
    })
  const songs = rows.map(songName)
  const topSongs = [...count(rows, (_, i) => songs[i]!).values()].sort(before).slice(0, 5).map(top)

  const styled = new Map<string, number>()
  let tagged = 0
  for (const r of rows) {
    const id = albumOf(r)
    const names = id ? [...new Set(stylesOf(id).map((x) => x.toLowerCase()))] : []
    if (names.length) tagged++
    for (const name of names) styled.set(name, (styled.get(name) ?? 0) + 1 / names.length)
  }
  const styles = [...styled].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).slice(0, 5).map(([name, n]) => ({ name, share: n / tagged }))

  const loop = most(rows, (r, i) => `${localDate(r.uts)}\0${songs[i]}`)
  const loopDay = loop && loop.plays > 1 ? { song: song(loop.row), date: localDate(loop.row.uts), count: loop.plays } : undefined

  const firstEver = new Map<string, number>()
  for (const r of all) firstEver.set(r.artist, Math.min(firstEver.get(r.artist) ?? Infinity, r.uts))
  const fresh = artists.filter((a) => firstEver.get(a.key)! >= from)

  const hours = new Array<number>(24).fill(0)
  // A Date per local hour with plays, not per play.
  let [hourFrom, hourTo, hour] = [Infinity, -Infinity, 0]
  for (const r of rows) {
    if (r.uts < hourFrom || r.uts >= hourTo) {
      const d = new Date(r.uts * 1000)
      hour = d.getHours()
      hourFrom = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour).getTime() / 1000
      hourTo = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour + 1).getTime() / 1000
    }
    hours[hour]!++
  }
  const share = (h: number[]) => (rows.length ? h.reduce((a, b) => a + b, 0) / rows.length : 0)

  // a Set of local dates walked day by day; 366 lookups, no calendar grid needed.
  const played = new Map<string, number>()
  for (const r of rows) played.set(localDate(r.uts), (played.get(localDate(r.uts)) ?? 0) + 1)
  const calendar: number[] = []
  for (let d = new Date(year, 0, 1); d.getFullYear() === year; d = new Date(year, d.getMonth(), d.getDate() + 1)) calendar.push(played.get(isoDate(d)) ?? 0)
  const longestStreak = streaks(calendar.map((plays) => ({ plays }))).longest
  const streakFrom = calendar.findIndex((_, i) => calendar.slice(i, i + longestStreak).every(Boolean))

  const first = rows.reduce<Scrobble | undefined>((a, r) => (!a || r.uts < a.uts ? r : a), undefined)
  return {
    year,
    plays: rows.length,
    hours: rows.reduce((sum, r) => sum + secondsOf(r), 0) / 3600,
    days: played.size,
    topArtists,
    topAlbums,
    topSongs,
    styles,
    loopDay,
    newArtists: { count: fresh.length, examples: fresh.slice(0, 3).map((a) => ({ name: a.key, albumId: albumOf(a.row) })) },
    clock: { nightOwl: share([...hours.slice(22), ...hours.slice(0, 5)]), earlyBird: share(hours.slice(5, 8)), peakHour: hours.indexOf(Math.max(...hours)), hours },
    longestStreak,
    calendar,
    streakFrom,
    firstSong: first && { song: song(first), at: first.uts },
    yearsWithData: yearsWithData(all),
  }
}
