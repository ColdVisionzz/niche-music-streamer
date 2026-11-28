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

export interface AlbumFile<E> {
  version: 1
  albums: Record<string, E>
}

export function createNicheClient(creds: Credentials, onAuthFailure?: (err: SubsonicError) => void) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetch(`/niche/${path}?${authParams(creds)}`, {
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
    if (res.status === 429) throw new SubsonicError('Too many requests right now. Wait a minute and try again.', 'rate-limit')
    if (!res.ok) throw new SubsonicError(`Server error (HTTP ${res.status})`, res.status >= 502 ? 'network' : 'server')
    return (await res.json()) as T
  }

  return {
    health: () => call<{ status: string }>('GET', 'health'),
    listened: () => call<AlbumFile<ListenedEntry>>('GET', 'listened'),
    markListened: (albumId: string, snap: AlbumSnapshot) => call<ListenedEntry>('PUT', `listened/${encodeURIComponent(albumId)}`, snap),
    unmarkListened: (albumId: string) => call<object>('DELETE', `listened/${encodeURIComponent(albumId)}`),
    /** Move stored entries from album ids that no longer exist to their new ids. */
    rekey: (moves: Array<{ from: string; to: string }>) => call<{ moved: number }>('POST', 'rekey', moves),
  }
}

export type NicheClient = ReturnType<typeof createNicheClient>
