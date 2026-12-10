// Lyrics as Navidrome serves them (OpenSubsonic songLyrics), made ready to show.
import type { StructuredLyrics } from '../api/subsonic'

export interface LyricLine {
  /** ms into the song, offset applied; absent when the lyrics aren't synced. */
  start?: number
  text: string
}

export interface Lyrics {
  synced: boolean
  lines: LyricLine[]
}

/** Shown for a blank synced line: an instrumental gap. */
export const GAP = '♪'

/**
 * The set to show: synced over plain, then the preferred language (`en` matches `eng`; 
 * a prefix match, a 639-1 to 639-2 table if `es`/`spa`-style pairs matter), then the server's order.
 * Lines are in time order with the offset applied (positive offset = sooner). Undefined when
 * there are no lines with words.
 */
export function pickLyrics(list: StructuredLyrics[], lang?: string): Lyrics | undefined {
  const usable = list.filter((l) => l.line?.some((x) => x.value.trim()))
  const score = (l: StructuredLyrics) => (l.synced ? 2 : 0) + (lang && l.lang?.startsWith(lang) ? 1 : 0)
  const best = usable.reduce<StructuredLyrics | undefined>((a, l) => (!a || score(l) > score(a) ? l : a), undefined)
  if (!best) return undefined
  if (!best.synced) return { synced: false, lines: best.line!.map((x) => ({ text: x.value })) }
  const lines = best
    .line!.map((x) => ({ start: Math.max(0, (x.start ?? 0) - (best.offset ?? 0)), text: x.value.trim() || GAP }))
    .sort((a, b) => a.start - b.start)
  return { synced: true, lines }
}

/** Index of the line playing at `ms`: the last one started. -1 before the first. Binary search. */
export function activeLine(lines: LyricLine[], ms: number): number {
  let lo = 0
  let hi = lines.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((lines[mid]!.start ?? 0) <= ms) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}
