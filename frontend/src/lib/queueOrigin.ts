// Where each queue entry came from, derived rather than stored: the player keeps
// the song objects it is given, so entries queued by hand are known by identity.
import type { Song } from '../api/subsonic'
import type { Player } from '../player/PlayerContext'

const manual = new WeakSet<Song>()

/** Queued by hand: play next or add to queue. */
export const isManual = (song: Song) => manual.has(song)

/** What put an entry in the queue: why it was picked, and the heading its run goes under. */
export interface Note {
  why?: string
  label?: string
}
const notes = new WeakMap<Song, Note>()
/** The note on an entry the radio or a journey queued. */
export const noteOf = (song: Song): Note | undefined => notes.get(song)
/** A copy of `song` that carries `note`; the library's own object stays clean. */
export function noted(song: Song, note: Note): Song {
  const copy = { ...song }
  notes.set(copy, note)
  return copy
}

/** What is known of a queue's entries beside the songs, by index, to be kept over a reload (player/persist.ts). */
export interface Origins {
  manual?: number[]
  notes?: Array<[number, Note]>
}
export const originsOf = (songs: Song[]): Origins => ({
  manual: songs.flatMap((s, i) => (manual.has(s) ? [i] : [])),
  notes: songs.flatMap((s, i): Array<[number, Note]> => (notes.has(s) ? [[i, notes.get(s)!]] : [])),
})
export function putOrigins(songs: Song[], o: Origins) {
  for (const i of o.manual ?? []) if (songs[i]) manual.add(songs[i])
  for (const [i, note] of o.notes ?? []) if (songs[i]) notes.set(songs[i], note)
}

// Copies, so a song of the album playing, queued again, doesn't mark its album entry too.
// An empty queue just plays the songs: they are the music, not an addition to it.
const mark = (p: Player, songs: Song[]) =>
  p.queue.length
    ? songs.map((song) => {
        const copy = { ...song }
        manual.add(copy)
        return copy
      })
    : songs

export const playNextFrom = (p: Player, songs: Song[]) => p.playNext(mark(p, songs))
export const enqueueFrom = (p: Player, songs: Song[]) => p.enqueue(mark(p, songs))

export interface QueueSection {
  label: string
  /** Queue indexes, inclusive. */
  from: number
  to: number
}

/**
 * The upcoming part of the queue in runs: `next up` for entries queued by hand, `radio · name`
 * for the station's, a journey's own heading (`labelOf`), `next from <album>` for the rest when it is all one album (else `next from queue`).
 */
export function queueSections(queue: Song[], index: number, isManual: (s: Song) => boolean, isRadio: (s: Song) => boolean, radioName?: string, labelOf: (s: Song) => string | undefined = (s) => noteOf(s)?.label): QueueSection[] {
  const kind = (s: Song) => (isManual(s) ? 'manual' : isRadio(s) ? 'radio' : (labelOf(s) ?? 'rest'))
  const out: QueueSection[] = []
  for (let i = index + 1; i < queue.length; i++) {
    const k = kind(queue[i]!)
    let to = i
    while (to + 1 < queue.length && kind(queue[to + 1]!) === k) to++
    const run = queue.slice(i, to + 1)
    const label =
      k === 'manual'
        ? 'next up'
        : k === 'radio'
          ? radioName
            ? `radio · ${radioName}`
            : 'radio'
          : k !== 'rest'
            ? k
            : run.every((s) => s.albumId === run[0]!.albumId)
              ? `next from ${run[0]!.album}`
              : 'next from queue'
    out.push({ label, from: i, to })
    i = to
  }
  return out
}
