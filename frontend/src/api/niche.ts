// Client for the niche sidecar (server/): storage and Last.fm reads. It authenticates with the
// same Subsonic parameters as /rest and reports failures as the same SubsonicError kinds, so
// the UI handles both alike.
import { authParams, SubsonicError, type Credentials } from './subsonic'

/** What the sidecar stores with every per-album entry, so a changed album id can be matched again. */
export interface AlbumSnapshot {
  artist: string
  name: string
  year?: number
}

export interface ListenedEntry extends AlbumSnapshot {
  /** ISO time the album was marked. */
  at: string
}

export interface RatingEntry extends AlbumSnapshot {
  /** 0.5 to 5 in half steps. */
  rating: number
  at: string
}

export interface LastfmAlbum {
  name: string
  artist: string
  mbid?: string
  playcount: number
}

export interface LastfmAlbums {
  /** false: no LASTFM_APIKEY or LASTFM_USER on the server. */
  configured: boolean
  user?: string
  fetchedAt: string | null
  albums: LastfmAlbum[]
  /** The last refresh failed; `albums` may be stale. */
  error?: string
}

/** Same shape as LastfmAlbum; `name` is the track title. */
export type LastfmTrack = LastfmAlbum

export interface LastfmTracks {
  configured: boolean
  user?: string
  fetchedAt: string | null
  tracks: LastfmTrack[]
  error?: string
}

export interface LastfmRecent {
  name: string
  artist: string
  album: string
  mbid?: string
  /** Unix seconds; missing while the track is still playing. */
  date?: number
  nowPlaying?: true
}

export interface LastfmRecentTracks {
  configured: boolean
  fetchedAt: string | null
  tracks: LastfmRecent[]
  error?: string
}

export interface HistoryStatus {
  newestUts: number
  oldestUts: number
  /** The backfill reached the start of the history. */
  complete: boolean
  total: number
  syncedAt: string | null
  error: string | null
  running: 'backfill' | 'update' | null
}

/** Scrobbles newer than `since`, dictionary-encoded: rows are [uts, artist, album, track] indexes. */
export interface ScrobblePage {
  configured: boolean
  user?: string
  artists: string[]
  albums: string[]
  tracks: string[]
  rows: Array<[number, number, number, number]>
  state: HistoryStatus
}

/** A source the sidecar may fail to read; it then says why. */
export type Source<T> = { ok: true; value: T } | { ok: false; reason: string }

export interface RouteStats {
  route: string
  count: number
  p50: number | null
  p95: number | null
  errors4xx: number
  errors5xx: number
}

export interface AdminStatus {
  at: string
  sidecar: { uptime: number; node: string; rss: number; heapUsed: number; heapTotal: number; loopP50: number; loopP99: number }
  requests: { perMinute: number; total: number; routes: RouteStats[] }
  /** Users the sidecar has seen: this hour's busiest first, then the rest with 0 requests. */
  users: Array<{ user: string; requests: number; lastSeen: string }>
  host: { load: number[]; cpus: number; totalmem: number; freemem: number; disk: Source<{ free: number; total: number }> }
  navidrome: Source<{ ms: number; version: string | null }>
  metrics: Source<Record<string, number | string>>
  scan: Source<{ scanning: boolean; count: number; folderCount: number; lastScan: string | null }>
  storage: { images: Source<{ bytes: number; files: number; limit: number | null }>; files: Source<Record<string, number>> }
  lastfm: {
    configured: { apiKey: boolean; user: boolean }
    counts: { startedAt: string | null; running: boolean; nextAt: string | null; error: string | null }
    recent: { fetchedAt: string | null }
    history: HistoryStatus & { nextAt: string | null }
  }
}

export interface AdminSample {
  at: number
  rss: number
  loopP99: number
  load1: number
  pingMs: number | null
  rpm: number
}

export interface AlbumFile<E> {
  version: 1
  albums: Record<string, E>
}

export function createNicheClient(creds: Credentials, onAuthFailure?: (err: SubsonicError) => void) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetch(`/niche/${path}${path.includes('?') ? '&' : '?'}${authParams(creds)}`, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch {
      throw new SubsonicError('Cannot reach the server', 'network')
    }
    if (res.status === 401) {
      const err = new SubsonicError('Your session is no longer valid. Please sign in again.', 'auth', 40)
      onAuthFailure?.(err)
      throw err
    }
    if (res.status === 403) throw new SubsonicError('Admins only.', 'server', 403)
    if (res.status === 429) throw new SubsonicError('Too many requests right now. Wait a minute and try again.', 'rate-limit')
    if (!res.ok) throw new SubsonicError(`Server error (HTTP ${res.status})`, res.status >= 502 ? 'network' : 'server')
    return (await res.json()) as T
  }

  return {
    /** The original file without its ID3 tag, relayed from Navidrome; seeking works through ranges. */
    streamUrl: (id: string) => `/niche/stream?${new URLSearchParams({ id })}&${authParams(creds)}`,
    health: () => call<{ status: string }>('GET', 'health'),
    listened: () => call<AlbumFile<ListenedEntry>>('GET', 'listened'),
    markListened: (albumId: string, snap: AlbumSnapshot) => call<ListenedEntry>('PUT', `listened/${encodeURIComponent(albumId)}`, snap),
    unmarkListened: (albumId: string) => call<object>('DELETE', `listened/${encodeURIComponent(albumId)}`),
    lastfmAlbums: () => call<LastfmAlbums>('GET', 'lastfm/albums'),
    lastfmTracks: () => call<LastfmTracks>('GET', 'lastfm/tracks'),
    lastfmRecent: (limit = 50) => call<LastfmRecentTracks>('GET', `lastfm/recent?limit=${limit}`),
    lastfmScrobbles: (since = 0) => call<ScrobblePage>('GET', `lastfm/scrobbles?since=${since}`),
    /** Ask the sidecar to fetch new scrobbles now (waits up to 10 s). */
    lastfmSync: () => call<{ configured: boolean; state: HistoryStatus }>('POST', 'lastfm/sync'),
    lastfmRefresh: () => call<{ fetchedAt: string | null; error: string | null }>('POST', 'lastfm/refresh'),
    /** Admin only: one snapshot of the server's state. */
    adminStatus: () => call<AdminStatus>('GET', 'admin/status'),
    /** Admin only: one sample per 10 s for the last hour. */
    adminHistory: () => call<{ samples: AdminSample[] }>('GET', 'admin/history'),
    ratings: () => call<AlbumFile<RatingEntry>>('GET', 'ratings'),
    /** A rating of 0 clears it. */
    setRating: (albumId: string, rating: number, snap: AlbumSnapshot) =>
      call<RatingEntry | Record<string, never>>('PUT', `ratings/${encodeURIComponent(albumId)}`, { rating, ...snap }),
    /** Batch update (the RYM import). The sidecar backs up ratings.json first. */
    setRatings: (batch: Array<AlbumSnapshot & { albumId: string; rating: number }>) => call<{ applied: number; backup: string }>('PUT', 'ratings', batch),
    /** Cover id -> data URI of a tiny version, shown blurred while the cover loads. */
    placeholders: () => call<{ covers: Record<string, string> }>('GET', 'placeholders'),
    /** Admin only: send every cover id the library has; the sidecar adds a batch of missing placeholders. */
    buildPlaceholders: (ids: string[]) => call<{ covers: Record<string, string>; remaining: number }>('POST', 'placeholders', { ids }),
    /** Move stored entries from album ids that no longer exist to their new ids. */
    rekey: (moves: Array<{ from: string; to: string }>) => call<{ moved: number }>('POST', 'rekey', moves),
  }
}

export type NicheClient = ReturnType<typeof createNicheClient>
