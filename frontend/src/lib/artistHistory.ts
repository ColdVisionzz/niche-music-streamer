// The artist page's history: your plays of them per month, and the artists close
// to them by shared sessions, then shared genres. Pure, so the tests share it.
import { albumGenres } from './facets'
import type { LibraryArtist } from './library'
import { artistKey } from './radio'

const BLOCKS = '▁▂▃▄▅▆▇█'

export interface MonthlyPlays {
  /** Oldest first, one per local calendar month, the last one `now`'s month. Level 0 is an empty month, 1–8 a block (square-root scaled to the peak). */
  levels: number[]
  /** The busiest month (the latest of a tie) as YYYY-MM, and its plays. */
  peak: { month: string; plays: number }
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

/** Plays per month over the last `months` (unix seconds in, local months), or null when none fall in the window. */
export function playsPerMonth(uts: number[], now: number, months = 24): MonthlyPlays | null {
  const end = new Date(now * 1000)
  const counts: number[] = new Array(months).fill(0)
  for (const t of uts) {
    const d = new Date(t * 1000)
    const i = months - 1 - ((end.getFullYear() - d.getFullYear()) * 12 + end.getMonth() - d.getMonth())
    if (i >= 0 && i < months) counts[i]! += 1
  }
  const max = Math.max(...counts)
  if (!max) return null
  const at = counts.lastIndexOf(max)
  return {
    // square-root scale, so a month of a few plays still shows beside a binge month.
    levels: counts.map((n) => (n ? Math.max(1, Math.ceil(Math.sqrt(n / max) * 8)) : 0)),
    peak: { month: monthKey(new Date(end.getFullYear(), end.getMonth() - (months - 1 - at), 1)), plays: max },
  }
}

/** A level as a block character, ▁ to █. */
export const block = (level: number) => BLOCKS[level - 1] ?? ''

/**
 * Up to `count` artists close to `self`: the ones you play in the same sessions (`affinity`,
 * radio's coPlayAffinity keyed by artistKey) first, then the most genres shared. Unrelated artists
 * are left out; ties keep the index order (by name).
 */
export function closeArtists(self: LibraryArtist, artists: Iterable<LibraryArtist>, affinity: (a: string, b: string) => number, count = 8): LibraryArtist[] {
  const genres = (a: LibraryArtist) => new Set(a.albums.flatMap(albumGenres).map((g) => g.toLowerCase()))
  const me = artistKey(self.name)
  const mine = genres(self)
  return [...artists]
    .filter((a) => a.id !== self.id && artistKey(a.name) !== me)
    .map((a) => ({ a, aff: affinity(me, artistKey(a.name)), shared: [...genres(a)].filter((g) => mine.has(g)).length }))
    .filter((c) => c.aff > 0 || c.shared > 0)
    .sort((x, y) => y.aff - x.aff || y.shared - x.shared)
    .slice(0, count)
    .map((c) => c.a)
}
