// Client for the niche sidecar (server/): storage and play history. It authenticates with the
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

/** An album an admin chose as a staff pick. */
export interface PickEntry extends AlbumSnapshot {
  /** ISO time it was picked. */
  at: string
}

export interface RatingEntry extends AlbumSnapshot {
  /** 0.5 to 5 in half steps. */
  rating: number
  at: string
}

/** Plays newer than `since`, dictionary-encoded: rows are [uts, artist, album, track] indexes. */
export interface PlayPage {
  user: string
  /** Plays in the whole log, and how many of them were brought from elsewhere. */
  total?: number
  imported?: number
  artists: string[]
  albums: string[]
  tracks: string[]
  rows: Array<[number, number, number, number]>
}

/** One play as the app reports it: the track's start time in unix seconds. */
export interface Play {
  uts: number
  artist: string
  album: string
  track: string
}

/** A user with a play log (admin only). `lastUts` is 0 when the log is empty. */
export interface Listener {
  user: string
  plays: number
  lastUts: number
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
  /** The whole machine. `cpu` (percent) and `io` (bytes per second) cover the last 10 s; null until two samples exist. */
  host: {
    load: number[]
    cpus: number
    uptime: number
    cpu: { busy: number; iowait: number; steal: number } | null
    io: { read: number; write: number } | null
    memory: { total: number; available: number; swapTotal: number; swapFree: number }
    /** Empty when the host reports no sensors (most VPSes). */
    temps: Array<{ name: string; celsius: number }>
    disk: Source<{ free: number; total: number }>
  }
  navidrome: Source<{ ms: number; version: string | null }>
  metrics: Source<Record<string, number | string>>
  scan: Source<{ scanning: boolean; count: number; folderCount: number; lastScan: string | null }>
  storage: { images: Source<{ bytes: number; files: number; limit: number | null }>; files: Source<Record<string, number>> }
}

export interface AdminSample {
  at: number
  rss: number
  loopP99: number
  load1: number
  pingMs: number | null
  rpm: number
  cpu: number | null
  memUsed: number | null
  temp: number | null
}

/** An album request on the wishlist, as the caller sees it: vote counts and their own vote only. */
export interface Wish extends AlbumSnapshot {
  id: string
  note?: string
  /** Who asked, and when (ISO). */
  by: string
  at: string
  up: number
  down: number
  mine: 1 | -1 | 0
  resolved?: { outcome: 'added' | 'declined'; by: string; at: string }
}

/** A room to listen together in (server/rooms.ts). */
export interface RoomView {
  host: string
  /** Song ids: what plays, and what comes next. */
  song: string
  next: string[]
  /** Seconds into the song, as of the answer. */
  position: number
  playing: boolean
  /** Seconds since the host's app last reported. */
  age: number
  guests: string[]
}

/** An album or a song one user sent another (server/sends.ts), as the caller sees it. */
export interface Send extends AlbumSnapshot {
  id: string
  /** The other side: who sent it, or for your own (`mine`) who got it. */
  who: string
  mine: boolean
  albumId: string
  /** One song of the album; without it, the album. */
  song?: { id: string; title: string }
  note?: string
  at: string
  heard?: string
  reply?: string
}

export interface GuessDays {
  /** `marks`: one character per song, right (1) or wrong (0). */
  days: Record<string, Array<{ who: string; score: number; marks: string }>>
}

export interface SendPage {
  /** Newest first. */
  sends: Send[]
  /** Everyone else here, lowercased. */
  people: string[]
}

/** A few words at a time in a song, for everyone here (server/notes.ts). */
export interface Note extends AlbumSnapshot {
  id: string
  who: string
  mine: boolean
  albumId: string
  song: { id: string; title: string }
  /** Seconds into the song. */
  at: number
  text: string
  made: string
}

/** Your queue on the last device that played it (server/handoff.ts). */
export interface Handoff {
  device: string
  name: string
  /** Song ids. */
  songs: string[]
  index: number
  position: number
  playing: boolean
  /** Seconds since it said so. */
  age: number
}

/** Who you blend with (server/blends.ts): `on` once both said yes; until then you `asked`, or they do. */
export interface BlendPage {
  blends: Array<{ who: string; state: 'on' | 'asked' | 'asks'; at: string }>
  /** Everyone else here, lowercased. */
  people: string[]
}

/** The songs someone plays most: artist, album, title, plays. */
export type Digest = Array<[string, string, string, number]>
export interface BlendData {
  mine: Digest
  theirs: Digest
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
      throw new SubsonicError('cannot reach the server', 'network')
    }
    if (res.status === 401) {
      const err = new SubsonicError('your session is no longer valid. please sign in again.', 'auth', 40)
      onAuthFailure?.(err)
      throw err
    }
    if (res.status === 403) throw new SubsonicError('admins only.', 'server', 403)
    // A refused write (a duplicate album request, a bad field) says why.
    if (res.status === 400 || res.status === 404 || res.status === 409) {
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null
      throw new SubsonicError(typeof body?.error === 'string' ? body.error : `server error (HTTP ${res.status})`, 'server', res.status)
    }
    if (res.status === 429) throw new SubsonicError('too many requests right now. wait a minute and try again.', 'rate-limit')
    if (!res.ok) throw new SubsonicError(`server error (HTTP ${res.status})`, res.status >= 502 ? 'network' : 'server')
    return (await res.json()) as T
  }

  return {
    /** The original file without its ID3 tag, relayed from Navidrome; seeking works through ranges. */
    streamUrl: (id: string) => `/niche/stream?${new URLSearchParams({ id })}&${authParams(creds)}`,
    health: () => call<{ status: string }>('GET', 'health'),
    listened: () => call<AlbumFile<ListenedEntry>>('GET', 'listened'),
    markListened: (albumId: string, snap: AlbumSnapshot) => call<ListenedEntry>('PUT', `listened/${encodeURIComponent(albumId)}`, snap),
    unmarkListened: (albumId: string) => call<object>('DELETE', `listened/${encodeURIComponent(albumId)}`),
    /** The signed-in user's plays newer than `since` (unix seconds). */
    plays: (since = 0) => call<PlayPage>('GET', `plays?since=${since}`),
    /** Record a play that counted, in the signed-in user's own log. */
    addPlay: (play: Play) => call<{ added: boolean }>('POST', 'plays', play),
    /** Plays from another service, into the signed-in user's own log; those already there are skipped. */
    importPlays: (via: string, plays: Play[]) => call<{ added: number }>('POST', 'plays/import', { via, plays }),
    /** Takes every imported play out again. */
    dropImported: () => call<{ removed: number }>('DELETE', 'plays/import'),
    /** Admin only: every user with a play log. */
    adminListeners: () => call<{ users: Listener[] }>('GET', 'admin/listeners'),
    /** Admin only: one user's plays. */
    adminPlays: (user: string, since = 0) => call<PlayPage>('GET', `admin/plays?${new URLSearchParams({ user, since: String(since) })}`),
    /** Admin only: a new regular account. `adminPassword` is the caller's own; the sidecar signs in to Navidrome with it. */
    adminCreateUser: (adminPassword: string, user: string, password: string) => call<{ user: string }>('POST', 'admin/users', { adminPassword, user, password }),
    /** Admin only: removes an account (never the caller's own). Its play log is kept on disk. */
    adminRemoveUser: (adminPassword: string, user: string) => call<{ user: string }>('DELETE', 'admin/users', { adminPassword, user }),
    /** Admin only: one snapshot of the server's state. */
    adminStatus: () => call<AdminStatus>('GET', 'admin/status'),
    /** Admin only: one sample per 10 s for the last hour. */
    adminHistory: () => call<{ samples: AdminSample[] }>('GET', 'admin/history'),
    picks: () => call<AlbumFile<PickEntry>>('GET', 'picks'),
    /** Admin only. */
    addPick: (albumId: string, snap: AlbumSnapshot) => call<PickEntry>('PUT', `picks/${encodeURIComponent(albumId)}`, snap),
    /** Admin only. */
    removePick: (albumId: string) => call<object>('DELETE', `picks/${encodeURIComponent(albumId)}`),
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
    /** Every wishlist call answers with the whole list. */
    wishlist: () => call<{ wishes: Wish[] }>('GET', 'wishlist'),
    addWish: (wish: AlbumSnapshot & { note?: string }) => call<{ wishes: Wish[] }>('POST', 'wishlist', wish),
    /** 1 up, -1 down, 0 clears. */
    voteWish: (id: string, vote: 1 | -1 | 0) => call<{ wishes: Wish[] }>('PUT', `wishlist/${encodeURIComponent(id)}/vote`, { vote }),
    /** Your own, while it is open. */
    withdrawWish: (id: string) => call<{ wishes: Wish[] }>('DELETE', `wishlist/${encodeURIComponent(id)}`),
    /** Admin only; null reopens. */
    resolveWish: (id: string, outcome: 'added' | 'declined' | null) => call<{ wishes: Wish[] }>('PUT', `admin/wishlist/${encodeURIComponent(id)}`, { outcome }),
    /** Every sends call answers with the whole page. */
    sends: () => call<SendPage>('GET', 'sends'),
    send: (what: AlbumSnapshot & { to: string; albumId: string; song?: { id: string; title: string }; note?: string }) => call<SendPage>('POST', 'sends', what),
    answerSend: (id: string, answer: { heard: true } | { reply: string }) => call<SendPage>('PUT', `sends/${encodeURIComponent(id)}`, answer),
    /** Off your home; one you sent that was not heard yet is taken back. */
    putAwaySend: (id: string) => call<SendPage>('DELETE', `sends/${encodeURIComponent(id)}`),
    /** The albums on your shelf to hear later. */
    later: () => call<AlbumFile<PickEntry>>('GET', 'later'),
    /** `was`: its id before a retag; it keeps its place. `at`: when it was put there, for one put back. */
    addLater: (albumId: string, snap: AlbumSnapshot & { was?: string; at?: string }) => call<PickEntry>('PUT', `later/${encodeURIComponent(albumId)}`, snap),
    dropLater: (albumId: string) => call<object>('DELETE', `later/${encodeURIComponent(albumId)}`),
    /** The past week's scores at guessing songs, by date. */
    guesses: () => call<GuessDays>('GET', 'guess'),
    /** Your result of a day; the first one counts. */
    putGuess: (result: { day: string; score: number; marks: string }) => call<GuessDays>('PUT', 'guess', result),
    handoff: () => call<{ last?: Handoff }>('GET', 'handoff'),
    /** `take`: picked up from the device before. `started`: someone pressed play here since the last one. `moved`: another device took it from this one. */
    reportHandoff: (now: Omit<Handoff, 'age'> & { take?: boolean; started?: boolean }) => call<{ moved?: string; to?: string }>('PUT', 'handoff', now),
    /** A song's notes; writing one or taking one away answers with them too. */
    notes: (song: string) => call<{ notes: Note[] }>('GET', `notes?${new URLSearchParams({ song })}`),
    /** The newest by others, one per song. */
    recentNotes: () => call<{ notes: Note[] }>('GET', 'notes'),
    addNote: (note: AlbumSnapshot & Pick<Note, 'albumId' | 'song' | 'at' | 'text'>) => call<{ notes: Note[] }>('POST', 'notes', note),
    dropNote: (id: string) => call<{ notes: Note[] }>('DELETE', `notes/${encodeURIComponent(id)}`),
    /** These three answer with the whole page. Asking someone who asked you is a yes. */
    blends: () => call<BlendPage>('GET', 'blends'),
    askBlend: (who: string) => call<BlendPage>('POST', 'blends', { with: who }),
    endBlend: (who: string) => call<BlendPage>('DELETE', `blends?${new URLSearchParams({ with: who })}`),
    blend: (who: string) => call<BlendData>('GET', `blend?${new URLSearchParams({ with: who })}`),
    /** Every open room. */
    rooms: () => call<{ rooms: RoomView[] }>('GET', 'rooms'),
    /** Your own room: opens with the first report. `ack` is the last added song you have queued. */
    reportRoom: (now: { song: string; position: number; playing: boolean; next: string[]; ack: number }) => call<{ guests: string[]; added: Array<{ n: number; id: string; by: string }> }>('PUT', 'room', now),
    closeRoom: () => call<object>('DELETE', 'room'),
    /** Asking is being there: stop, and the room forgets you. */
    followRoom: (host: string) => call<RoomView>('GET', `room?${new URLSearchParams({ host })}`),
    leaveRoom: (host: string) => call<object>('DELETE', `room/guest?${new URLSearchParams({ host })}`),
    addToRoom: (host: string, ids: string[]) => call<object>('POST', `room/songs?${new URLSearchParams({ host })}`, { ids }),
    /** Move stored entries from album ids that no longer exist to their new ids. */
    rekey: (moves: Array<{ from: string; to: string }>) => call<{ moved: number }>('POST', 'rekey', moves),
  }
}

export type NicheClient = ReturnType<typeof createNicheClient>
