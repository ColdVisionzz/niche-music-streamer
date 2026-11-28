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
  if (repeat === 'all') return 0
  return null
}
