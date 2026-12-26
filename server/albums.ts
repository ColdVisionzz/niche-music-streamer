// Per-album state kept by the sidecar (listened, ratings). Entries are keyed by Navidrome album
// id and carry a snapshot of { artist, name, year }, so an id that changes after a retag can be
// matched again by the client and moved with a rekey.

export interface Snapshot {
  artist: string
  name: string
  year?: number
}

export interface AlbumFile<E extends Snapshot> {
  version: 1
  albums: Record<string, E>
}

export const emptyAlbumFile = <E extends Snapshot>(): AlbumFile<E> => ({ version: 1, albums: {} })

// Navidrome ids are base62. Requiring an alphanumeric first character also rules out
// "__proto__" and friends as object keys.
export const ALBUM_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function albumId(raw: string): string {
  if (!ALBUM_ID.test(raw)) throw new HttpError(400, 'invalid album id')
  return raw
}

const text = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 1000

export function snapshot(body: unknown): Snapshot {
  const b = body as Partial<Snapshot> | null
  if (!b || !text(b.artist) || !text(b.name) || (b.year !== undefined && !Number.isInteger(b.year)))
    throw new HttpError(400, 'expected { artist, name, year? }')
  return { artist: b.artist!, name: b.name!, ...(b.year !== undefined && { year: b.year }) }
}

/** Moves entries from old ids to new ones, in place. Skips unknown ids and targets that already have an entry. */
export function rekey<E extends Snapshot>(file: AlbumFile<E>, moves: unknown): number {
  if (!Array.isArray(moves)) throw new HttpError(400, 'expected [{ from, to }]')
  let moved = 0
  for (const m of moves as Array<{ from?: unknown; to?: unknown }>) {
    if (typeof m?.from !== 'string' || typeof m.to !== 'string' || !ALBUM_ID.test(m.from) || !ALBUM_ID.test(m.to)) continue
    if (!Object.hasOwn(file.albums, m.from) || Object.hasOwn(file.albums, m.to)) continue
    file.albums[m.to] = file.albums[m.from]!
    delete file.albums[m.from]
    moved++
  }
  return moved
}

/** A rating from 0.5 to 5 in half steps, or 0 (or missing) to clear it. */
export function rating(v: unknown): number {
  const r = v ?? 0
  if (typeof r !== 'number' || r < 0 || r > 5 || !Number.isInteger(r * 2)) throw new HttpError(400, 'rating must be 0 to 5 in steps of 0.5')
  return r
}

export interface RatingChange {
  id: string
  rating: number
  snap: Snapshot
}

/** Validates a batch [{ albumId, rating, artist, name, year }] before anything is written. */
export function ratingBatch(body: unknown): RatingChange[] {
  if (!Array.isArray(body)) throw new HttpError(400, 'expected [{ albumId, rating, artist, name, year? }]')
  return body.map((b: { albumId?: unknown; rating?: unknown }) => ({ id: albumId(String(b?.albumId ?? '')), rating: rating(b?.rating), snap: snapshot(b) }))
}

export function applyRating<E extends Snapshot & { rating: number; at: string }>(file: AlbumFile<E>, { id, rating, snap }: RatingChange, at: string) {
  if (rating === 0) delete file.albums[id]
  else file.albums[id] = { ...snap, rating, at } as E
}
