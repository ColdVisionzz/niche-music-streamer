// Where each queue entry came from, derived rather than stored: the player keeps
// the song objects it is given, so entries queued by hand are known by identity.
import type { Song } from '../api/subsonic'
import type { Player } from '../player/PlayerContext'

const manual = new WeakSet<Song>()

/** Queued by hand: play next or add to queue. */
export const isManual = (song: Song) => manual.has(song)
/** Marks an entry already in the queue, e.g. one the queue menu moves to play next. */
export const markManual = (song: Song) => void manual.add(song)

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
 * for the station's, `next from <album>` for the rest when it is all one album (else `next from queue`).
 */
export function queueSections(queue: Song[], index: number, isManual: (s: Song) => boolean, isRadio: (s: Song) => boolean, radioName?: string): QueueSection[] {
  const kind = (s: Song) => (isManual(s) ? 'manual' : isRadio(s) ? 'radio' : 'rest')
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
          : run.every((s) => s.albumId === run[0]!.albumId)
            ? `next from ${run[0]!.album}`
            : 'next from queue'
    out.push({ label, from: i, to })
    i = to
  }
  return out
}
