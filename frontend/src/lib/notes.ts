// Notes in the margin of songs (server/notes.ts): a few words at a time in one, for everyone here.
// The playing song's are fetched when it starts and kept for the session, so a song heard again
// shows its notes at once and then asks for new ones.
import { useSyncExternalStore } from 'react'
import type { NicheClient, Note } from '../api/niche'
import type { Song } from '../api/subsonic'

const NONE: Note[] = []
const songs = new Map<string, Note[]>()
let recent: Note[] | undefined
/** Home asked before the sign-in was known here. */
let asked = false
let current: NicheClient | null = null
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
const emit = () => subscribers.forEach((cb) => cb())

/** A song's, in the order it passes them; none until they are in. */
export const useNotes = (songId: string | undefined) => useSyncExternalStore(subscribe, () => (songId && songs.get(songId)) || NONE)
/** The newest by others, for home. */
export const useRecentNotes = () => useSyncExternalStore(subscribe, () => recent ?? NONE)

/** Starts over for a sign-in, or with null for a sign-out. */
export function setNotes(niche: NicheClient | null) {
  current = niche
  songs.clear()
  recent = undefined
  emit()
  if (niche && asked) void loadRecentNotes()
}

async function take(songId: string, call: (niche: NicheClient) => Promise<{ notes: Note[] }>) {
  const niche = current
  if (!niche) return
  const { notes } = await call(niche)
  if (niche !== current) return
  songs.set(songId, notes)
  emit()
}

/** Asks for a song's; without a connection it has the ones it had. */
export const loadNotes = (songId: string) => take(songId, (n) => n.notes(songId)).catch(() => {})
export const dropNote = (note: Note) => take(note.song.id, (n) => n.dropNote(note.id))

export async function loadRecentNotes() {
  const niche = current
  asked = !niche
  if (!niche) return
  try {
    const { notes } = await niche.recentNotes()
    if (niche !== current) return
    recent = notes
    emit()
  } catch {
    /* the last answer stands */
  }
}

/** Writes one and answers with it. */
export async function addNote(song: Song, at: number, text: string): Promise<Note | undefined> {
  const had = new Set(songs.get(song.id)?.map((n) => n.id))
  await take(song.id, (n) => n.addNote({ albumId: song.albumId, artist: song.artist, name: song.album, year: song.year, song: { id: song.id, title: song.title }, at, text }))
  return songs.get(song.id)?.find((n) => n.mine && !had.has(n.id) && n.text === text.replace(/\s+/g, ' ').trim())
}

/** How long one stays up after the song reaches it, in seconds. */
export const STAYS = 6
/** The one the song just passed; of several, the last. */
export const passing = (notes: Note[], position: number) => notes.filter((n) => n.at <= position && position < n.at + STAYS).at(-1)

/** "2:14 this bass" pins it there; without a time, null for where the song is. */
export function parseNote(arg: string): { at: number | null; text: string } {
  const m = /^(\d+):([0-5]\d)(?:\s+|$)(.*)$/s.exec(arg.trim())
  return m ? { at: Number(m[1]) * 60 + Number(m[2]), text: m[3]!.trim() } : { at: null, text: arg.trim() }
}
