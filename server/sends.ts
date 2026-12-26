// Music from one user to another: an album or a song, with a few words. It waits on the other's
// home until they put it away; when they have played it or answered, the sender's home says so.
// Each side sees only their own: what was sent to them, and what they sent.
import { randomUUID } from 'node:crypto'
import { ALBUM_ID, albumId, HttpError, snapshot, type Snapshot } from './albums.ts'

export interface Send extends Snapshot {
  id: string
  from: string
  to: string
  albumId: string
  /** One song of the album; without it, the album. */
  song?: { id: string; title: string }
  note?: string
  at: string
  /** When they first played it from here. */
  heard?: string
  reply?: string
  /** Put away by one side; gone from the file once both have. */
  away?: { from?: true; to?: true }
}

export interface SendFile {
  version: 1
  sends: Send[]
}

export const emptySendFile = (): SendFile => ({ version: 1, sends: [] })

/** What the caller sees of one. `who` is the other side. */
export type SendView = Omit<Send, 'from' | 'to' | 'away'> & { who: string; mine: boolean }

/** Unheard ones one user may have waiting with another: a gift, not a feed. */
export const WAITING = 10
/** Kept per receiver; the oldest go first. */
export const KEPT = 200
export const NOTE_MAX = 280
const SEND_ID = /^[0-9a-f-]{36}$/

function words(v: unknown, what: string): string {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string' || v.length > NOTE_MAX) throw new HttpError(400, `${what} must be text up to ${NOTE_MAX} characters`)
  return v.trim()
}

/** Validates { to, albumId, artist, name, year?, song?, note? } and adds it. `people` are the names it may go to. */
export function addSend(file: SendFile, body: unknown, from: string, people: string[], at: string): Send {
  const snap = snapshot(body)
  const b = body as { to?: unknown; albumId?: unknown; song?: { id?: unknown; title?: unknown }; note?: unknown }
  const to = typeof b.to === 'string' ? b.to.toLowerCase() : ''
  if (to === from) throw new HttpError(400, 'that is you')
  if (!people.includes(to)) throw new HttpError(404, 'nobody here has that name')
  const album = albumId(typeof b.albumId === 'string' ? b.albumId : '')
  const note = words(b.note, 'note')
  let song: Send['song']
  if (b.song !== undefined) {
    const { id, title } = b.song ?? {}
    if (typeof id !== 'string' || typeof title !== 'string' || !title || title.length > 1000) throw new HttpError(400, 'song must be { id, title }')
    song = { id: albumId(id), title }
  }
  const waiting = file.sends.filter((s) => s.from === from && s.to === to && !s.heard && !s.away?.to)
  if (waiting.some((s) => s.albumId === album && s.song?.id === song?.id)) throw new HttpError(409, `${to} already has this one waiting`)
  if (waiting.length >= WAITING) throw new HttpError(409, `${to} has ${WAITING} from you to hear first`)
  const send: Send = { id: randomUUID(), from, to, albumId: album, ...snap, ...(song && { song }), ...(note && { note }), at }
  file.sends.push(send)
  const theirs = file.sends.filter((s) => s.to === to)
  if (theirs.length > KEPT) {
    const old = new Set(theirs.slice(0, theirs.length - KEPT))
    file.sends = file.sends.filter((s) => !old.has(s))
  }
  return send
}

function find(file: SendFile, id: string, user: string): Send {
  // Someone else's reads as missing, not as forbidden.
  const send = SEND_ID.test(id) ? file.sends.find((s) => s.id === id && (s.from === user || s.to === user)) : undefined
  if (!send) throw new HttpError(404, 'no longer here')
  return send
}

/** The receiver played it, or says something back: { heard?: true, reply?: string }. */
export function answer(file: SendFile, id: string, user: string, body: unknown, at: string) {
  const send = find(file, id, user)
  if (send.to !== user) throw new HttpError(400, 'only who got it can answer')
  const b = (body ?? {}) as { heard?: unknown; reply?: unknown }
  const reply = words(b.reply, 'reply')
  if (b.heard !== true && !reply) throw new HttpError(400, 'expected { heard: true } or { reply }')
  if (b.heard === true) send.heard ??= at
  if (reply) {
    send.reply = reply
    // Something new to tell: it shows on the sender's home again, if they had put it away.
    if (send.away?.from) delete send.away.from
  }
}

/** Off the caller's home. A sender who does it before it was heard takes it back. */
export function putAway(file: SendFile, id: string, user: string) {
  const send = find(file, id, user)
  const away = (send.away ??= {})
  if (send.to === user) away.to = true
  else away.from = true
  if ((away.from && away.to) || (away.from && !send.heard && !send.reply)) file.sends = file.sends.filter((s) => s !== send)
}

/** A removed account's: a new one with the same name starts with none. */
export function forgetSends(file: SendFile, user: string) {
  file.sends = file.sends.filter((s) => s.from !== user && s.to !== user)
}

/** After rekey (albums.ts) has checked `moves`: what was sent follows an album to its new id. */
export function rekeySends(file: SendFile, moves: unknown) {
  const to = new Map((moves as Array<{ from?: unknown; to?: unknown }>).map((m) => [m?.from, m?.to]))
  for (const s of file.sends) {
    const id = to.get(s.albumId)
    if (typeof id === 'string' && ALBUM_ID.test(id)) s.albumId = id
  }
}

/** Newest first. The sender is told when it was heard or answered, never that it was put away. */
export function sendsOf(file: SendFile, user: string): SendView[] {
  return file.sends
    .filter((s) => (s.to === user && !s.away?.to) || (s.from === user && !s.away?.from))
    .map(({ from, to, away: _, ...s }) => ({ ...s, who: to === user ? from : to, mine: from === user }))
    .reverse()
}
