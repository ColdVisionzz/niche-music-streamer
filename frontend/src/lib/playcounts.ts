// Album and track scrobble counts from the owner's Last.fm profile.
// The sidecar returns Last.fm's raw rows; they are matched to the library here. Without
// Last.fm (not configured, unreachable, nothing fetched yet), Navidrome's own playCount is used.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Album, Song } from '../api/subsonic'
import type { LastfmAlbum, LastfmAlbums, LastfmTrack, LastfmTracks, NicheClient } from '../api/niche'
import { useApp } from '../AppContext'
import { matchLibrary } from './matchLibrary'
import { creditedArtists, trackKeys } from './normalise'

export interface PlayCounts {
  source: 'lastfm' | 'navidrome'
  /** album id -> scrobbles; editions that match one album are added up. */
  counts: Map<string, number>
  /** Last.fm albums not found in the library (shown, not dropped silently). */
  unmatched: LastfmAlbum[]
  fetchedAt: string | null
  /** Why Last.fm isn't used, or a refresh problem. */
  note?: string
}

export function countsFromLastfm(rows: LastfmAlbum[], albums: Album[]): Pick<PlayCounts, 'counts' | 'unmatched'> {
  const items = rows.map((r) => ({ artist: r.artist, title: r.name, mbid: r.mbid, r }))
  const { pairs, unmatched } = matchLibrary(items, albums, true)
  const counts = new Map<string, number>()
  for (const [album, { r }] of pairs) counts.set(album.id, (counts.get(album.id) ?? 0) + r.playcount)
  return { counts, unmatched: unmatched.map((u) => u.r) }
}

let cache: { niche: NicheClient; data: Promise<LastfmAlbums | Error> } | null = null
// Matching 1,000+ rows against the library is not free, and several views show the counts.
let matched: { rows: LastfmAlbum[]; albums: Album[]; result: Pick<PlayCounts, 'counts' | 'unmatched'> } | null = null
function countsFor(rows: LastfmAlbum[], albums: Album[]) {
  if (matched?.rows !== rows || matched.albums !== albums) matched = { rows, albums, result: countsFromLastfm(rows, albums) }
  return matched.result
}

/** Play counts for `albums`, or undefined while Last.fm is still loading. */
export function usePlayCounts(albums: Album[] | undefined, enabled: boolean): PlayCounts | undefined {
  const { niche } = useApp()
  const [data, setData] = useState<LastfmAlbums | Error>()
  useEffect(() => {
    if (!enabled) return
    if (cache?.niche !== niche) cache = { niche, data: niche.lastfmAlbums().catch((e: Error) => e) }
    let live = true
    void cache.data.then((d) => live && setData(d))
    return () => {
      live = false
    }
  }, [niche, enabled])

  return useMemo(() => {
    if (!enabled || !albums || !data) return undefined
    const fromServer = (note: string): PlayCounts => ({ source: 'navidrome', counts: new Map(albums.map((a) => [a.id, a.playCount ?? 0])), unmatched: [], fetchedAt: null, note })
    if (data instanceof Error) return fromServer(`Last.fm counts unavailable (${data.message}); using this server's play counts.`)
    if (!data.configured) return fromServer('Last.fm is not configured; using this server’s play counts.')
    if (!data.albums.length) return fromServer(data.error ? `Last.fm unreachable (${data.error}); using this server’s play counts.` : 'Last.fm counts not fetched yet; using this server’s play counts.')
    return { source: 'lastfm', ...countsFor(data.albums, albums), fetchedAt: data.fetchedAt, ...(data.error && { note: `Last refresh failed (${data.error}); showing older counts.` }) }
  }, [albums, data, enabled])
}

/**
 * Scrobble count lookup for songs. Last.fm rows are keyed by artist and title (see trackKeys).
 * A song tries its own artist, then its album artist, then each credited artist on either side
 * ("Bladee & Ecco2k" locally, "Bladee" on Last.fm, or the other way round). Rows of one key are added up.
 */
export function trackCounter(rows: LastfmTrack[]): (song: Pick<Song, 'artist' | 'title' | 'displayAlbumArtist'>) => number {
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

// Scrobbles sent during this session, so counts move without waiting for the 6-hour refresh.
let local = { songs: new Map<string, number>(), albums: new Map<string, number>() }
const localSubs = new Set<() => void>()
const subscribeLocal = (cb: () => void) => (localSubs.add(cb), () => void localSubs.delete(cb))
export function addLocalScrobble(song: Pick<Song, 'id' | 'albumId'>) {
  const bump = (m: Map<string, number>, k: string) => new Map(m).set(k, (m.get(k) ?? 0) + 1)
  local = { songs: bump(local.songs, song.id), albums: bump(local.albums, song.albumId) }
  localSubs.forEach((cb) => cb())
}
const useLocal = () => useSyncExternalStore(subscribeLocal, () => local)
/** On sign-out. */
export function resetLocalScrobbles() {
  local = { songs: new Map(), albums: new Map() }
  localSubs.forEach((cb) => cb())
}

/** Total listening time in seconds: each song's scrobble count times its duration. */
export function listenedSeconds<S extends Pick<Song, 'duration'>>(songs: S[], count: (s: S) => number): number {
  return songs.reduce((sum, s) => sum + count(s) * (s.duration || 0), 0)
}

/** Album scrobble totals including this session's plays, or undefined while loading. */
export function useAlbumPlays(albums: Album[] | undefined): ((id: string) => number) | undefined {
  const plays = usePlayCounts(albums, true)
  const extra = useLocal()
  return useMemo(() => plays && ((id: string) => (plays.counts.get(id) ?? 0) + (extra.albums.get(id) ?? 0)), [plays, extra])
}

let tracksCache: { niche: NicheClient; data: Promise<LastfmTracks | Error> } | null = null
let counter: { rows: LastfmTrack[]; count: ReturnType<typeof trackCounter> } | null = null

/** Per-song scrobble counts: Last.fm, or Navidrome's playCount when Last.fm is off. Undefined while loading. */
export function useTrackPlays(): ((song: Song) => number) | undefined {
  const { niche } = useApp()
  const [data, setData] = useState<LastfmTracks | Error>()
  const extra = useLocal()
  useEffect(() => {
    if (tracksCache?.niche !== niche) tracksCache = { niche, data: niche.lastfmTracks().catch((e: Error) => e) }
    let live = true
    void tracksCache.data.then((d) => live && setData(d))
    return () => {
      live = false
    }
  }, [niche])
  return useMemo(() => {
    if (!data) return undefined
    const rows = data instanceof Error || !data.configured || !data.tracks.length ? null : data.tracks
    if (rows && counter?.rows !== rows) counter = { rows, count: trackCounter(rows) }
    const count = rows ? counter!.count : (song: Song) => song.playCount ?? 0
    return (song: Song) => count(song) + (extra.songs.get(song.id) ?? 0)
  }, [data, extra])
}
