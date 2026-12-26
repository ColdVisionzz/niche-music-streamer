// Notes in the margin of a song: a few words at a time in it, for everyone on the server. They show
// as the song passes them. Whoever wrote one can take it away again.
import { randomUUID } from 'node:crypto'
import { ALBUM_ID, albumId, HttpError, snapshot, type Snapshot } from './albums.ts'

export interface Note extends Snapshot {
  id: string
  who: string
  albumId: string
  song: { id: string; title: string }
  /** Seconds into the song. */
  at: number
  text: string
  made: string
}

export interface NoteFile {
  version: 1
  notes: Note[]
}

export const emptyNoteFile = (): NoteFile => ({ version: 1, notes: [] })

/** What the caller sees of one. */
export type NoteView = Note & { mine: boolean }

export const TEXT_MAX = 140
/** One user's on one song: a margin, not a chat. */
export const PER_SONG = 20
/** One user's in all; the oldest go first. */
export const KEPT = 2000
/** Recent ones, for home. */
export const RECENT = 6
export const RECENT_DAYS = 30
const NOTE_ID = /^[0-9a-f-]{36}$/

/** Validates { albumId, artist, name, year?, song, at, text } and adds it. */
export function addNote(file: NoteFile, body: unknown, who: string, made: string): Note {
  const snap = snapshot(body)
  const b = body as { albumId?: unknown; song?: { id?: unknown; title?: unknown }; at?: unknown; text?: unknown }
  const album = albumId(typeof b.albumId === 'string' ? b.albumId : '')
  const { id, title } = b.song ?? {}
  if (typeof id !== 'string' || typeof title !== 'string' || !title || title.length > 1000) throw new HttpError(400, 'song must be { id, title }')
  if (typeof b.at !== 'number' || !(b.at >= 0 && b.at < 86_400)) throw new HttpError(400, 'at must be seconds into the song')
  const text = typeof b.text === 'string' ? b.text.replace(/\s+/g, ' ').trim() : ''
  if (!text || text.length > TEXT_MAX) throw new HttpError(400, `text must be 1 to ${TEXT_MAX} characters`)
  const song = { id: albumId(id), title }
  const mine = file.notes.filter((n) => n.who === who)
  if (mine.filter((n) => n.song.id === song.id).length >= PER_SONG) throw new HttpError(409, `${PER_SONG} notes of yours are on this song already`)
  const note: Note = { id: randomUUID(), who, albumId: album, ...snap, song, at: Math.round(b.at * 10) / 10, text, made }
  if (mine.length >= KEPT) {
    const old = new Set(mine.slice(0, mine.length - KEPT + 1))
    file.notes = file.notes.filter((n) => !old.has(n))
  }
  file.notes.push(note)
  return note
}

/** Takes away one of the caller's own; someone else's reads as missing. */
export function dropNote(file: NoteFile, id: string, who: string): Note {
  const note = NOTE_ID.test(id) ? file.notes.find((n) => n.id === id && n.who === who) : undefined
  if (!note) throw new HttpError(404, 'no longer here')
  file.notes = file.notes.filter((n) => n !== note)
  return note
}

const view = (me: string) => (n: Note): NoteView => ({ ...n, mine: n.who === me })

/** A song's, in the order it passes them. */
export const notesOn = (file: NoteFile, song: string, me: string) =>
  file.notes
    .filter((n) => n.song.id === song)
    .sort((a, b) => a.at - b.at)
    .map(view(me))

/** The newest by others, one per song. */
export function recentNotes(file: NoteFile, me: string, now: number): NoteView[] {
  const seen = new Set<string>()
  const out: NoteView[] = []
  for (const n of file.notes.toReversed()) {
    if (n.who === me || seen.has(n.song.id) || now - Date.parse(n.made) > RECENT_DAYS * 86_400_000) continue
    seen.add(n.song.id)
    out.push(view(me)(n))
    if (out.length === RECENT) break
  }
  return out
}

/** A removed account's: a new one with the same name must not own them. */
export function forgetNotes(file: NoteFile, who: string) {
  file.notes = file.notes.filter((n) => n.who !== who)
}

/** After rekey (albums.ts) has checked `moves`: notes follow an album to its new id. */
export function rekeyNotes(file: NoteFile, moves: unknown) {
  const to = new Map((moves as Array<{ from?: unknown; to?: unknown }>).map((m) => [m?.from, m?.to]))
  for (const n of file.notes) {
    const id = to.get(n.albumId)
    if (typeof id === 'string' && ALBUM_ID.test(id)) n.albumId = id
  }
}
