// The queue follows its listener from device to device: the last one that played says what, where
// in it and how far; another can pick it up there, and then the first is told to stop. One entry
// per user, theirs alone.
import { ALBUM_ID, HttpError } from './albums.ts'

export interface Handoff {
  /** The app's own random id for the browser it runs in, and what to call it. */
  device: string
  name: string
  songs: string[]
  index: number
  /** Seconds into the song at `at`. */
  position: number
  playing: boolean
  at: string
  /** The device this was picked up from, until it has heard so. */
  from?: string
}

export interface HandoffFile {
  version: 1
  users: Record<string, Handoff>
}

export const emptyHandoffFile = (): HandoffFile => ({ version: 1, users: {} })

export const SONGS_MAX = 500
const DEVICE = /^[A-Za-z0-9-]{8,64}$/

/** A report as the app sends it; `take` when the listener picked the queue up from another device, `started` when they pressed play on this one since its last report. */
export function report(body: unknown, at: string): { now: Handoff; take: boolean; started: boolean } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const { device, name, songs, index, position, playing, take, started } = b
  if (typeof device !== 'string' || !DEVICE.test(device)) throw new HttpError(400, 'invalid device')
  if (typeof name !== 'string' || !name.trim() || name.length > 60) throw new HttpError(400, 'name must be text up to 60 characters')
  if (!Array.isArray(songs) || !songs.length || songs.length > SONGS_MAX || !songs.every((s) => typeof s === 'string' && ALBUM_ID.test(s))) throw new HttpError(400, `songs must be 1 to ${SONGS_MAX} ids`)
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= songs.length) throw new HttpError(400, 'index must point into songs')
  if (typeof position !== 'number' || !(position >= 0 && position < 86_400)) throw new HttpError(400, 'position must be seconds')
  return { now: { device, name: name.trim(), songs: songs as string[], index, position: Math.round(position * 10) / 10, playing: playing === true, at }, take: take === true, started: started === true }
}

/**
 * Stores a report. A device whose queue was picked up elsewhere is told so once, by name and id, in place
 * of being stored: it stops, and what it plays after that counts again. One that was closed
 * before it could hear isn't stopped when someone starts playing on it later.
 */
export function store(file: HandoffFile, user: string, { now, take, started }: { now: Handoff; take: boolean; started?: boolean }): { moved?: string; to?: string } {
  const had = Object.hasOwn(file.users, user) ? file.users[user] : undefined
  if (had && had.from === now.device && had.device !== now.device && !take && !started) {
    delete had.from
    return { moved: had.name, to: had.device }
  }
  const from = take && had && had.device !== now.device ? had.device : had?.device === now.device ? had.from : undefined
  file.users[user] = { ...now, ...(from && { from }) }
  return {}
}

/** The user's own, with its age in seconds: the devices' clocks need not agree. */
export function handoffOf(file: HandoffFile, user: string, now: number) {
  const h = Object.hasOwn(file.users, user) ? file.users[user]! : undefined
  if (!h) return {}
  const { from: _, at, ...rest } = h
  return { last: { ...rest, age: Math.max(0, (now - Date.parse(at)) / 1000) } }
}

export function forgetHandoff(file: HandoffFile, user: string) {
  delete file.users[user]
}
