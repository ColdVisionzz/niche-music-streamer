import type { Repeat } from './PlayerContext'

/**
 * The queue index that plays after `index`, or null when playback should stop.
 * `auto` is true when the track ended on its own: only then does repeat-one replay it.
 * The player preloads this index into the standby element.
 */
export function nextIndex(length: number, index: number, repeat: Repeat, auto: boolean): number | null {
  if (index < 0 || index >= length) return null
  if (auto && repeat === 'one') return index
  if (index < length - 1) return index + 1
  if (repeat !== 'off') return 0
  return null
}

/** The queue index that a press of Previous plays, or null to rewind the current track. Repeat wraps to the last track. */
export function prevIndex(length: number, index: number, repeat: Repeat): number | null {
  if (index < 0 || index >= length) return null
  if (index > 0) return index - 1
  if (repeat !== 'off' && length > 1) return length - 1
  return null
}

/**
 * Whether the standby element may start buffering the next track. Over Funnel a
 * listener has ~0.6 MB/s in all, so the preload waits until the current track has enough: the
 * browser paused its download (`suspend`), or 20 s of playing went by (Firefox may keep reading
 * ahead in small steps), or under 30 s are left, so short tracks still preload in time.
 * Times in seconds; NaN never triggers.
 */
export function shouldPreload({ suspended, sincePlaying, remaining }: { suspended: boolean; sincePlaying: number; remaining: number }): boolean {
  return suspended || sincePlaying >= 20 || remaining < 30
}
