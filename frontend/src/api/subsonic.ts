// Typed client for the Subsonic / OpenSubsonic API served by Navidrome.
// Everything the UI knows about the server goes through this file.
import SparkMD5 from 'spark-md5'

const API_VERSION = '1.16.1'
const CLIENT_NAME = 'niche'

export interface Credentials {
  username: string
  salt: string
  token: string
}

export interface Song {
  id: string
  title: string
  album: string
  albumId: string
  artist: string
  artistId?: string
  track?: number
  discNumber?: number
  year?: number
  duration: number
  coverArt?: string
  suffix?: string
  /** kbps. */
  bitRate?: number
  /** Navidrome's own play count. */
  playCount?: number
  /** ISO date the song was added to the library. */
  created?: string
  /** ISO date the user starred (liked) it, when they have. */
  starred?: string
  /** OpenSubsonic: loudness tags, in dB and as a share of full scale. Any part can be missing. */
  replayGain?: { trackGain?: number; albumGain?: number; trackPeak?: number; albumPeak?: number }
  /** OpenSubsonic: the album artist as tagged. */
  displayAlbumArtist?: string
  /** OpenSubsonic: every credited artist, of the song and of its album. "A & B" in one tag is one of them (lib/people.ts). */
  artists?: Array<{ id: string; name: string }>
  albumArtists?: Array<{ id: string; name: string }>
}

/** A row of getNowPlaying: what one player of one user is playing. */
export interface NowPlayingEntry extends Song {
  username: string
  /** Since the player last reported this track. */
  minutesAgo: number
  playerId?: number
  playerName?: string
}

export interface Album {
  id: string
  name: string
  artist: string
  artistId?: string
  coverArt?: string
  songCount: number
  duration: number
  year?: number
  genre?: string
  /** OpenSubsonic: every genre, where `genre` holds only the first. */
  genres?: Array<{ name: string }>
  /** OpenSubsonic: mood tags, when the files have them. */
  moods?: string[]
  /** OpenSubsonic: MusicBrainz release types as tagged: "Album", "Single", "EP", "Compilation"… */
  releaseTypes?: string[]
  /** ISO date the album was added to the library. */
  created?: string
  /** MusicBrainz release id, when tagged. */
  musicBrainzId?: string
  /** OpenSubsonic: every credited artist, and the artist line as tagged ("A & B"). */
  artists?: Array<{ id: string; name: string }>
  displayArtist?: string
  /** OpenSubsonic. Any part can be missing, or the whole object empty. */
  originalReleaseDate?: ReleaseDate
  releaseDate?: ReleaseDate
  playCount?: number
}

export interface ReleaseDate {
  year?: number
  month?: number
  day?: number
}

export interface AlbumWithSongs extends Album {
  song: Song[]
}

export interface Artist {
  id: string
  name: string
  albumCount: number
  coverArt?: string
}

/** What Navidrome's agents (Last.fm, MusicBrainz) know about an album; notes are Last.fm HTML. */
export interface AlbumInfo {
  notes?: string
  musicBrainzId?: string
  lastFmUrl?: string
}

export interface ArtistWithAlbums extends Artist {
  album: Album[]
}

export interface SearchResult {
  artist: Artist[]
  album: Album[]
  song: Song[]
}

/** OpenSubsonic songLyrics: one set of lyrics, from a `.lrc` file or the file's tags. */
export interface StructuredLyrics {
  lang: string
  synced: boolean
  /** ms; positive shows every line sooner. */
  offset?: number
  displayArtist?: string
  displayTitle?: string
  /** `start` (ms) is set when synced. */
  line?: Array<{ start?: number; value: string }>
}

export type AlbumListType = 'newest' | 'recent' | 'frequent' | 'random' | 'alphabeticalByName' | 'alphabeticalByArtist'

/**
 * kind:
 *  - "auth": credentials rejected (wrong password, user removed, password changed)
 *  - "network": server unreachable
 *  - "rate-limit": Caddy refused the request (HTTP 429)
 *  - "server": anything else the API reported
 */
export class SubsonicError extends Error {
  constructor(
    message: string,
    public kind: 'auth' | 'network' | 'rate-limit' | 'server',
    public code?: number,
  ) {
    super(message)
  }
}

// Subsonic error codes that mean the credentials no longer work.
const AUTH_ERROR_CODES = new Set([40, 41, 42, 43, 44])

/** Random hex salt. Uses getRandomValues, which (unlike crypto.subtle) also works over plain HTTP on a LAN. */
export function randomSalt(bytes = 8): string {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Subsonic token auth: token = md5(password + salt). The password itself is never kept. */
export function makeCredentials(username: string, password: string, salt = randomSalt()): Credentials {
  return { username, salt, token: SparkMD5.hash(password + salt) }
}

export function authParams(creds: Credentials): URLSearchParams {
  return new URLSearchParams({ u: creds.username, t: creds.token, s: creds.salt, v: API_VERSION, c: CLIENT_NAME })
}

type Params = Record<string, string | number | boolean | string[] | undefined>

/**
 * Part of every cover URL. Browsers cache covers as immutable, keyed by URL, so bumping it makes
 * every browser fetch them again (2: WebP, 3: square). Navidrome ignores the parameter. Bump CACHE in
 * public/sw.js and COVER_CACHE in session.ts with it.
 */
export const COVER_REV = 3

export function buildUrl(creds: Credentials, endpoint: string, params: Params = {}): string {
  const q = authParams(creds)
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue
    if (Array.isArray(value)) value.forEach((v) => q.append(key, v))
    else q.set(key, String(value))
  }
  return `/rest/${endpoint}?${q.toString()}`
}

/**
 * Songs in an album's order. One without a disc number is on the first disc: Navidrome puts it
 * before disc 1, so an album where only some songs have one started with those that don't.
 */
export const albumOrder = (a: Pick<Song, 'discNumber' | 'track'>, b: Pick<Song, 'discNumber' | 'track'>) => (a.discNumber || 1) - (b.discNumber || 1) || (a.track ?? 0) - (b.track ?? 0)

export function createClient(creds: Credentials, onAuthFailure?: (err: SubsonicError) => void) {
  const coverUrls = new Map<string, string>()
  async function call<T>(endpoint: string, params: Params = {}): Promise<T> {
    let res: Response
    try {
      res = await fetch(buildUrl(creds, endpoint, { ...params, f: 'json' }))
    } catch {
      throw new SubsonicError('cannot reach the server', 'network')
    }
    if (res.status === 429) throw new SubsonicError('too many requests right now. wait a minute and try again.', 'rate-limit')
    if (!res.ok) throw new SubsonicError(`server error (HTTP ${res.status})`, res.status >= 502 ? 'network' : 'server')

    const body = (await res.json())['subsonic-response']
    if (body?.status !== 'ok') {
      const code: number | undefined = body?.error?.code
      const err = AUTH_ERROR_CODES.has(code ?? -1)
        ? new SubsonicError('your session is no longer valid. please sign in again.', 'auth', code)
        : new SubsonicError(body?.error?.message ?? 'Unexpected server response', 'server', code)
      if (err.kind === 'auth') onAuthFailure?.(err)
      throw err
    }
    return body as T
  }

  return {
    credentials: creds,

    ping: () => call<object>('ping'),

    /** Authenticated health check. Not /rest/ping, so it stays outside Caddy's sign-in rate limit. */
    checkServer: () => call<object>('getLicense'),

    /** The signed-in user's roles; `adminRole` decides whether the perf tab shows. */
    getUser: async (username: string) => (await call<{ user: { username: string; adminRole?: boolean } }>('getUser', { username })).user,

    /** Rescans the music folder for new, changed and removed files (admins only; Navidrome refuses others). */
    startScan: () => call<object>('startScan'),

    getArtist: async (id: string) => {
      const { artist } = await call<{ artist: ArtistWithAlbums }>('getArtist', { id })
      return { ...artist, album: artist.album ?? [] }
    },

    /** Biography and links, fetched by Navidrome from its agents (Last.fm). Image URLs are third-party, so they aren't used. */
    getArtistInfo: async (id: string) =>
      (await call<{ artistInfo2: { biography?: string; lastFmUrl?: string } }>('getArtistInfo2', { id })).artistInfo2 ?? {},

    /** Songs like an artist's, from Navidrome's agents (Last.fm). Empty when it has none or can't ask. */
    getSimilarSongs2: (artistId: string, count = 50) =>
      call<{ similarSongs2?: { song?: Song[] } }>('getSimilarSongs2', { id: artistId, count }).then(
        (r) => r.similarSongs2?.song ?? [],
        () => [] as Song[],
      ),

    getAlbum: async (id: string) => {
      const { album } = await call<{ album: AlbumWithSongs }>('getAlbum', { id })
      return { ...album, song: [...(album.song ?? [])].sort(albumOrder) }
    },

    getAlbumInfo2: async (id: string) => (await call<{ albumInfo?: AlbumInfo }>('getAlbumInfo2', { id })).albumInfo ?? {},

    getAlbumList: async (type: AlbumListType, size = 60, offset = 0) =>
      (await call<{ albumList2: { album?: Album[] } }>('getAlbumList2', { type, size, offset })).albumList2.album ?? [],

    search: async (query: string, counts = { artist: 8, album: 12, song: 30 }, songOffset = 0): Promise<SearchResult> => {
      const { searchResult3: r } = await call<{ searchResult3: Partial<SearchResult> }>('search3', {
        query,
        artistCount: counts.artist,
        albumCount: counts.album,
        songCount: counts.song,
        songOffset,
      })
      return { artist: r.artist ?? [], album: r.album ?? [], song: r.song ?? [] }
    },

    /** Navidrome returns the whole library for an empty search3 query; used for the Songs view. */
    getSongs: async (size: number, offset: number) =>
      (await call<{ searchResult3: { song?: Song[] } }>('search3', {
        query: '',
        artistCount: 0,
        albumCount: 0,
        songCount: size,
        songOffset: offset,
      })).searchResult3.song ?? [],

    /**
     * Every set of lyrics Navidrome has for a song (OpenSubsonic; synced `.lrc` files and embedded
     * tags alike, so the older artist-and-title getLyrics adds nothing). None is an empty list.
     */
    getLyrics: async (id: string) =>
      (await call<{ lyricsList?: { structuredLyrics?: StructuredLyrics[] } }>('getLyricsBySongId', { id })).lyricsList?.structuredLyrics ?? [],

    /** Hearts are Navidrome's per-user stars, so every listener has their own. */
    star: (id: string) => call<object>('star', { id }),
    unstar: (id: string) => call<object>('unstar', { id }),
    /** The signed-in user's starred songs. Starred albums and artists aren't used. */
    getStarred2: async () => (await call<{ starred2?: { song?: Song[] } }>('getStarred2')).starred2?.song ?? [],

    /** What every user is playing now, the signed-in one included. Nobody is an empty list. */
    getNowPlaying: async () => (await call<{ nowPlaying?: { entry?: NowPlayingEntry[] } }>('getNowPlaying')).nowPlaying?.entry ?? [],

    /** submission=false marks "now playing"; submission=true records a play. */
    scrobble: (id: string, submission: boolean, time?: number) =>
      call<object>('scrobble', { id, submission, time }),

    /**
     * `size` 0 is the original image, unresized. Resized ones ask for `square`: without it,
     * Navidrome passes an original that already fits through as is (PNGs of 300+ KB); with it,
     * every one is re-encoded as WebP. A non-square cover gets transparent padding.
     */
    // Each cover asks twice per render: a grid of 500 built 1,000 query strings every time.
    coverArtUrl: (id: string | undefined, size: number) => {
      if (!id) return undefined
      const k = `${id}\0${size}`
      let url = coverUrls.get(k)
      if (url === undefined) coverUrls.set(k, (url = buildUrl(creds, 'getCoverArt', { id, size, ...(size > 0 && { square: true }), rev: COVER_REV })))
      return url
    },
  }
}

export type Client = ReturnType<typeof createClient>
