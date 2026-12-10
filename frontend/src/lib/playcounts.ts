// Album and track play counts from the signed-in user's own play history (until
// 2026-12-01 they came from the owner's Last.fm profile). The history
// is added up per album and per track, then matched to the library here. While the history
// can't be loaded, Navidrome's own playCount is used.
import { useMemo } from 'react'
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
  const out = new Map<string, CountRow>()
  for (const r of rows) {
    const name = r[field]
    if (!name) continue
    const k = JSON.stringify([r.artist, name])
    const hit = out.get(k)
    if (hit) hit.playcount++
    else out.set(k, { artist: r.artist, name, playcount: 1 })
  }
  return [...out.values()]
}

type Matched = Pick<PlayCounts, 'counts' | 'unmatched'> & {
  /** JSON [artist, album] of a history row -> the album id it matched (the first, for duplicates). */
  ids: Map<string, string>
}

export function countsFromRows(rows: CountRow[], albums: Album[]): Matched {
  const items = rows.map((r) => ({ artist: r.artist, title: r.name, mbid: r.mbid, r }))
  const { pairs, unmatched } = matchLibrary(items, albums, true)
  const counts = new Map<string, number>()
  const ids = new Map<string, string>()
  for (const [album, { r }] of pairs) {
    counts.set(album.id, (counts.get(album.id) ?? 0) + r.playcount)
    const k = JSON.stringify([r.artist, r.name])
    if (!ids.has(k)) ids.set(k, album.id)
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

/** Play counts for `albums`, or undefined while the history is still loading. */
export function usePlayCounts(albums: Album[] | undefined, enabled: boolean): PlayCounts | undefined {
  const { rows, error } = usePlayHistory()
  return useMemo(() => {
    if (!enabled || !albums) return undefined
    if (rows) return { source: 'history', ...countsFor(rows, albums) }
    if (!error) return undefined
    return { source: 'navidrome', counts: new Map(albums.map((a) => [a.id, a.playCount ?? 0])), unmatched: [], note: `Your play history can’t be loaded (${error.message}); using this server’s play counts.` }
  }, [albums, rows, error, enabled])
}

/**
 * Play count lookup for songs. Rows are keyed by artist and title (see trackKeys).
 * A song tries its own artist, then its album artist, then each credited artist on either side
 * ("Bladee & Ecco2k" locally, "Bladee" on Last.fm, or the other way round). Rows of one key are added up.
 */
export function trackCounter(rows: CountRow[]): (song: Pick<Song, 'artist' | 'title' | 'displayAlbumArtist'>) => number {
  const exact = new Map<string, number>()
  const base = new Map<string, number>()
  const credited = new Map<string, number>()
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n)
  for (const r of rows) {
    const k = trackKeys(r.artist, r.name)
    add(exact, k.exact, r.playcount)
    if (k.base !== k.exact) add(base, k.base, r.playcount)
    for (const part of creditedArtists(r.artist).slice(1)) add(credited, trackKeys(part, r.name).base, r.playcount)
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
    return 0
  }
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

let counter: { rows: Scrobble[]; count: ReturnType<typeof trackCounter> } | null = null

/** Per-song play counts from the history, or Navidrome's playCount while it can't load. Undefined while loading. */
export function useTrackPlays(): ((song: Song) => number) | undefined {
  const { rows, error } = usePlayHistory()
  return useMemo(() => {
    if (!rows) return error ? (song: Song) => song.playCount ?? 0 : undefined
    if (counter?.rows !== rows) counter = { rows, count: trackCounter(aggregate(rows, 'track')) }
    return counter.count
  }, [rows, error])
}
