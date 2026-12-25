// Album and track play counts from the signed-in user's own play history (until
// 2026-12-01 they came from the owner's Last.fm profile). The history
// is added up per album and per track, then matched to the library here. While the history
// can't be loaded, Navidrome's own playCount is used.
import { useDeferredValue, useMemo } from 'react'
import type { Album, Song } from '../api/subsonic'
import { matchLibrary } from './matchLibrary'
import { creditedArtists, trackKeys } from './normalise'
import { usePlayHistory } from './scrobbles'
import type { Scrobble } from './stats'

/** Plays of one album or one track (`name` is its title) by one artist. */
export interface CountRow {
  name: string
  artist: string
  mbid?: string
  playcount: number
  /** Earliest play, unix seconds. */
  first?: number
  /** Latest play, unix seconds. */
  last?: number
}

export interface PlayCounts {
  source: 'history' | 'navidrome'
  /** album id -> plays; editions that match one album are added up. */
  counts: Map<string, number>
  /** Albums in the history not found in the library (shown, not dropped silently). */
  unmatched: CountRow[]
  /** Why the history isn't used. */
  note?: string
}

/** Plays added up per artist and album, or per artist and track. Rows without one are skipped. */
export function aggregate(rows: Scrobble[], field: 'album' | 'track'): CountRow[] {
  // By artist, then name: no key string per row (tens of thousands of them). `out` keeps first-seen order.
  const by = new Map<string, Map<string, CountRow>>()
  const out: CountRow[] = []
  for (const r of rows) {
    const name = r[field]
    if (!name) continue
    let names = by.get(r.artist)
    if (!names) by.set(r.artist, (names = new Map()))
    const hit = names.get(name)
    if (hit) {
      hit.playcount++
      hit.first = Math.min(hit.first!, r.uts)
      hit.last = Math.max(hit.last!, r.uts)
    } else {
      const row = { artist: r.artist, name, playcount: 1, first: r.uts, last: r.uts }
      names.set(name, row)
      out.push(row)
    }
  }
  return out
}

/** A history row's artist, then album -> the album id it matched. */
export type AlbumIds = Map<string, Map<string, string>>

type Matched = Pick<PlayCounts, 'counts' | 'unmatched'> & {
  /** By a history row's artist and album: the album id it matched (the first, for duplicates). */
  ids: AlbumIds
}

export function countsFromRows(rows: CountRow[], albums: Album[]): Matched {
  const items = rows.map((r) => ({ artist: r.artist, title: r.name, mbid: r.mbid, r }))
  const { pairs, unmatched } = matchLibrary(items, albums, true)
  const counts = new Map<string, number>()
  const ids: AlbumIds = new Map()
  for (const [album, { r }] of pairs) {
    counts.set(album.id, (counts.get(album.id) ?? 0) + r.playcount)
    let names = ids.get(r.artist)
    if (!names) ids.set(r.artist, (names = new Map()))
    if (!names.has(r.name)) names.set(r.name, album.id)
  }
  return { counts, unmatched: unmatched.map((u) => u.r), ids }
}

// Matching a few thousand rows against the library is not free, and several views show the counts.
let matched: { rows: Scrobble[]; albums: Album[]; result: Matched } | null = null
/** The history matched to the library, once per history and album list (home reuses `ids`). */
export function countsFor(rows: Scrobble[], albums: Album[]) {
  if (matched?.rows !== rows || matched.albums !== albums) matched = { rows, albums, result: countsFromRows(aggregate(rows, 'album'), albums) }
  return matched.result
}

/**
 * The history, a background render behind the store: the counts of tens of thousands of plays are worked
 * out in a render of their own, not in the one that brought the plays (or a new one) to the page.
 */
function useDeferredHistory() {
  const { rows, error } = usePlayHistory()
  return { rows: useDeferredValue(rows), error: useDeferredValue(error) }
}

/** Play counts for `albums`, or undefined while the history is still loading. */
export function usePlayCounts(albums: Album[] | undefined, enabled: boolean): PlayCounts | undefined {
  const { rows, error } = useDeferredHistory()
  return useMemo(() => {
    if (!enabled || !albums) return undefined
    if (rows) return { source: 'history', ...countsFor(rows, albums) }
    if (!error) return undefined
    return { source: 'navidrome', counts: new Map(albums.map((a) => [a.id, a.playCount ?? 0])), unmatched: [], note: `Your play history can’t be loaded (${error.message}); using this server’s play counts.` }
  }, [albums, rows, error, enabled])
}

/** One track's plays, its first and its latest (unix seconds; absent for counts that aren't from the history). */
export interface TrackStat {
  plays: number
  first?: number
  last?: number
}

/**
 * Play lookup for songs. Rows are keyed by artist and title (see trackKeys).
 * A song tries its own artist, then its album artist, then each credited artist on either side
 * ("Bladee & Ecco2k" locally, "Bladee" on Last.fm, or the other way round). Rows of one key are added up.
 */
export function trackStats(rows: CountRow[]): (song: Pick<Song, 'artist' | 'title' | 'displayAlbumArtist'>) => TrackStat | undefined {
  const exact = new Map<string, TrackStat>()
  const base = new Map<string, TrackStat>()
  const credited = new Map<string, TrackStat>()
  const add = (m: Map<string, TrackStat>, k: string, r: CountRow) => {
    const hit = m.get(k)
    const first = hit?.first === undefined ? r.first : r.first === undefined ? hit.first : Math.min(hit.first, r.first)
    const last = Math.max(hit?.last ?? 0, r.last ?? 0) || undefined
    m.set(k, { plays: (hit?.plays ?? 0) + r.playcount, first, last })
  }
  for (const r of rows) {
    const k = trackKeys(r.artist, r.name)
    add(exact, k.exact, r)
    if (k.base !== k.exact) add(base, k.base, r)
    for (const part of creditedArtists(r.artist).slice(1)) add(credited, trackKeys(part, r.name).base, r)
  }
  const find = (artist: string, title: string, loose: boolean) => {
    const k = trackKeys(artist, title)
    return exact.get(k.exact) ?? exact.get(k.base) ?? base.get(k.base) ?? (loose ? credited.get(k.base) : undefined)
  }
  return (song) => {
    const artists = [...new Set([song.artist, song.displayAlbumArtist ?? song.artist])]
    for (const a of artists) {
      const n = find(a, song.title, false)
      if (n !== undefined) return n
    }
    for (const a of new Set(artists.flatMap(creditedArtists))) {
      const n = find(a, song.title, true)
      if (n !== undefined) return n
    }
    return undefined
  }
}

/** Play count per song; zero when nothing matches. */
export function trackCounter(rows: CountRow[]): (song: Pick<Song, 'artist' | 'title' | 'displayAlbumArtist'>) => number {
  const stat = trackStats(rows)
  return (song) => stat(song)?.plays ?? 0
}

/** Total listening time in seconds: each song's scrobble count times its duration. */
export function listenedSeconds<S extends Pick<Song, 'duration'>>(songs: S[], count: (s: S) => number): number {
  return songs.reduce((sum, s) => sum + count(s) * (s.duration || 0), 0)
}

/** Album play totals, or undefined while loading. */
export function useAlbumPlays(albums: Album[] | undefined): ((id: string) => number) | undefined {
  const plays = usePlayCounts(albums, true)
  return useMemo(() => plays && ((id: string) => plays.counts.get(id) ?? 0), [plays])
}

let stats: { rows: Scrobble[]; stat: ReturnType<typeof trackStats> } | null = null
/** Drop the cached matches and stats, for sign-out: they hold the last user's history. */
export function resetPlayCounts() {
  matched = stats = null
}
function statsFor(rows: Scrobble[]) {
  if (stats?.rows !== rows) stats = { rows, stat: trackStats(aggregate(rows, 'track')) }
  return stats.stat
}

/** Per-song play counts from the history, or Navidrome's playCount while it can't load. Undefined while loading. */
export function useTrackPlays(): ((song: Song) => number) | undefined {
  const stat = useTrackStats()
  return useMemo(() => stat && ((song: Song) => stat(song).plays), [stat])
}

/** Per-song plays, first and latest; the dates only when the history loaded. Undefined while loading. */
export function useTrackStats(): ((song: Song) => TrackStat) | undefined {
  const { rows, error } = useDeferredHistory()
  return useMemo(() => {
    if (!rows) return error ? (song: Song) => ({ plays: song.playCount ?? 0 }) : undefined
    // Built on the first song asked about: home's mixes need it only when one is played.
    let stat: ReturnType<typeof trackStats> | undefined
    return (song: Song) => (stat ??= statsFor(rows))(song) ?? { plays: 0 }
  }, [rows, error])
}

// a play not matched to the library counts as a typical song; the play count stays exact.
const TYPICAL = 210

/** Seconds per play: the song's length in the library, matched like the play counts. */
export function songSeconds(songs: Pick<Song, 'artist' | 'title' | 'duration'>[]): (s: Scrobble) => number {
  const exact = new Map<string, number>()
  const base = new Map<string, number>()
  for (const song of songs) {
    const k = trackKeys(song.artist, song.title)
    exact.set(k.exact, song.duration)
    if (!base.has(k.base)) base.set(k.base, song.duration)
  }
  // By artist, then title: no key string per play.
  const seen = new Map<string, Map<string, number>>()
  return (s) => {
    let titles = seen.get(s.artist)
    if (!titles) seen.set(s.artist, (titles = new Map()))
    let n = titles.get(s.track)
    if (n === undefined) {
      const k = trackKeys(s.artist, s.track)
      titles.set(s.track, (n = exact.get(k.exact) || base.get(k.base) || TYPICAL))
    }
    return n
  }
}
