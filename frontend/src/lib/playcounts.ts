// "Most played" uses total album scrobbles from the owner's Last.fm profile.
// The sidecar returns Last.fm's raw rows; they are matched to the library here. Without
// Last.fm (not configured, unreachable, nothing fetched yet), Navidrome's own playCount is used.
import { useEffect, useMemo, useState } from 'react'
import type { Album } from '../api/subsonic'
import type { LastfmAlbum, LastfmAlbums, NicheClient } from '../api/niche'
import { useApp } from '../AppContext'
import { matchLibrary } from './matchLibrary'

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
    return { source: 'lastfm', ...countsFromLastfm(data.albums, albums), fetchedAt: data.fetchedAt, ...(data.error && { note: `Last refresh failed (${data.error}); showing older counts.` }) }
  }, [albums, data, enabled])
}
