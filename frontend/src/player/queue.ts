/**
 * Moves the queue entry at `from` so it ends up at `to`. `index` follows the
 * current track, so playback never restarts. Anything else in the state (the pre-shuffle
 * `original` order) is left alone: a move applies to the order that is shown.
 */
export function moveInQueue<S extends { queue: unknown[]; index: number }>(state: S, from: number, to: number): S {
  const n = state.queue.length
  if (from === to || from < 0 || to < 0 || from >= n || to >= n) return state
  const queue = [...state.queue]
  queue.splice(to, 0, ...queue.splice(from, 1))
  let { index } = state
  if (from === index) index = to
  else if (from < index && to >= index) index--
  else if (from > index && to <= index) index++
  return { ...state, queue, index }
}

/**
 * The queue rows drawn, [start, end): a queue can hold the whole library, so
 * from `played` rows before the current track to `ahead` after it.
 */
export const queueWindow = (n: number, index: number, played: number, ahead: number) => ({ start: Math.max(0, index - played), end: Math.min(n, index + 1 + ahead) })

/**
 * Where an undone removal goes back in, with the current track now at `index` in
 * a queue of `n`: `offset` places from the current track, as it was when removed, so a track that
 * ended meanwhile doesn't misplace it. Removing a played row moved `index` up one, hence the +1.
 */
export const restoreAt = (index: number, offset: number, n: number) => Math.max(0, Math.min(n, index + offset + (offset < 0 ? 1 : 0)))

/**
 * Where an undone removal goes back in: before the entry that followed it, if that is still
 * in `queue` (the occurrence nearest the fallback, for a song queued twice), else `restoreAt`'s place.
 */
export function undoAt<T>(queue: T[], index: number, next: T | undefined, offset: number): number {
  const at = restoreAt(index, offset, queue.length)
  let best = -1
  queue.forEach((x, j) => x === next && (best < 0 || Math.abs(j - at) < Math.abs(best - at)) && (best = j))
  return best < 0 ? at : best
}

/**
 * What the listener queued by hand and has not heard yet, for when other music takes over: `next`
 * are the ones right after the current track (play next), `later` those further on (add to queue).
 */
export function queuedByHand<T>(queue: T[], index: number, byHand: (x: T) => boolean): { next: T[]; later: T[] } {
  const ahead = queue.slice(index + 1)
  const n = ahead.findIndex((x) => !byHand(x))
  // Nothing but queued ones left: they were next anyway.
  if (n < 0) return { next: ahead, later: [] }
  return { next: ahead.slice(0, n), later: ahead.slice(n).filter(byHand) }
}

/** The index of the row a key names (`id#2`: the second of that song), -1 when it is gone. */
export function nthOf(queue: { id: string }[], key: string): number {
  const cut = key.lastIndexOf('#')
  const id = key.slice(0, cut)
  let n = Number(key.slice(cut + 1))
  return queue.findIndex((x) => x.id === id && --n === 0)
}
