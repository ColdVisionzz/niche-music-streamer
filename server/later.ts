// Albums to hear later: a shelf per user, theirs alone.
import { ALBUM_ID, emptyAlbumFile, HttpError, rekey, type AlbumFile, type Snapshot } from './albums.ts'

export type Later = Snapshot & { at: string }
export interface LaterFile {
  version: 1
  users: Record<string, AlbumFile<Later>>
}
export const emptyLaterFile = (): LaterFile => ({ version: 1, users: {} })
export const SHELF_MAX = 500

export const shelfOf = (file: LaterFile, user: string): AlbumFile<Later> => (Object.hasOwn(file.users, user) ? file.users[user]! : emptyAlbumFile())

/**
 * One already there keeps its date, and what was heard since with it. `was`: the id the album had
 * before its tags changed; it keeps its place too.
 */
export function putLater(file: LaterFile, user: string, id: string, entry: Later, was?: unknown): Later {
  const shelf = shelfOf(file, user)
  const old = typeof was === 'string' && ALBUM_ID.test(was) && was !== id && Object.hasOwn(shelf.albums, was) ? was : undefined
  const there = Object.hasOwn(shelf.albums, id) ? shelf.albums[id] : old && shelf.albums[old]
  if (there) entry = { ...entry, at: there.at }
  if (old) delete shelf.albums[old]
  if (!there && Object.keys(shelf.albums).length >= SHELF_MAX) throw new HttpError(409, `the shelf is full: ${SHELF_MAX} albums`)
  shelf.albums[id] = entry
  file.users[user] = shelf
  return entry
}

/** The date it was put there: the one given when it is put back, else now. */
export function putAt(given: unknown, now: number): string {
  const at = typeof given === 'string' ? Date.parse(given) : NaN
  return new Date(at > 0 && at < now ? at : now).toISOString()
}

export function dropLater(file: LaterFile, user: string, id: string) {
  if (!ALBUM_ID.test(id) || !Object.hasOwn(file.users, user)) return
  delete file.users[user]!.albums[id]
}

/** Albums whose ids changed, on everyone's shelf. */
export function rekeyLater(file: LaterFile, moves: unknown) {
  for (const shelf of Object.values(file.users)) rekey(shelf, moves)
}

export function forgetLater(file: LaterFile, user: string) {
  delete file.users[user]
}
