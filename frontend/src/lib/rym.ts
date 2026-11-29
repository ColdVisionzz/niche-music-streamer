// Import of RateYourMusic ratings. The owner's export is a JSON array of
// { artist, title, rating, format, rym_url }, with ratings already on the 0.5–5 scale.
// Parsing, matching and the preview all happen in the browser.
import type { Album } from '../api/subsonic'
import { matchLibrary } from './matchLibrary'
import { isRatable } from './ratings'

export interface RymEntry {
  artist: string
  title: string
  rating: number
  url?: string
}

/** Validates the export. Throws with a readable message on anything unexpected. */
export function parseRym(text: string): RymEntry[] {
  let data: unknown
  try {
    data = JSON.parse(text.replace(/^﻿/, ''))
  } catch {
    throw new Error('This is not a JSON file.')
  }
  if (!Array.isArray(data)) throw new Error('Expected a JSON array of ratings.')
  return data.map((x: Record<string, unknown>, i) => {
    const rating = Number(x?.rating)
    if (typeof x?.artist !== 'string' || typeof x.title !== 'string' || !x.artist.trim() || !x.title.trim())
      throw new Error(`Entry ${i + 1} has no artist or title.`)
    if (!(rating > 0 && rating <= 5 && Number.isInteger(rating * 2))) throw new Error(`Entry ${i + 1} (“${x.title}”) has rating ${String(x.rating)}; expected 0.5 to 5 in half steps.`)
    return { artist: x.artist, title: x.title, rating, ...(typeof x.rym_url === 'string' && { url: x.rym_url }) }
  })
}

export interface ImportPlan {
  /** One rating per matched album. Duplicate albums in the library each get the rating. */
  assign: Array<{ album: Album; rating: number; entry: RymEntry }>
  /** RYM entries that match no album, to fix by hand. */
  unmatched: RymEntry[]
  /** Albums that several RYM entries matched (editions); the first entry's rating is used. */
  conflicts: Array<{ album: Album; entries: RymEntry[] }>
  /** Matched on the title alone (the artist is spelled too differently); listed for a check. */
  byTitleOnly: Array<{ album: Album; entry: RymEntry }>
  /** Matches to single-track albums, which can't be rated; skipped. */
  singles: Array<{ album: Album; entry: RymEntry }>
  /** Assignments that change an existing rating. */
  overwrites: Array<{ album: Album; from: number; to: number }>
}

/** Matches the export to the library (lib/matchLibrary.ts) and plans the batch. */
export function planImport(entries: RymEntry[], albums: Album[], current: Record<string, { rating: number }> = {}): ImportPlan {
  const { pairs, unmatched, byTitleOnly } = matchLibrary(entries, albums)
  const byAlbum = new Map<string, { album: Album; entries: RymEntry[] }>()
  const singles: ImportPlan['singles'] = []
  for (const [album, e] of pairs) {
    if (!isRatable(album)) {
      singles.push({ album, entry: e })
      continue
    }
    const slot = byAlbum.get(album.id) ?? { album, entries: [] }
    if (!slot.entries.includes(e)) slot.entries.push(e)
    byAlbum.set(album.id, slot)
  }
  const assign = [...byAlbum.values()].map(({ album, entries: es }) => ({ album, rating: es[0]!.rating, entry: es[0]! }))
  return {
    assign,
    unmatched,
    conflicts: [...byAlbum.values()].filter((x) => x.entries.length > 1),
    byTitleOnly: byTitleOnly.filter(([album]) => isRatable(album)).map(([album, entry]) => ({ album, entry })),
    singles,
    overwrites: assign.filter((a) => current[a.album.id] && current[a.album.id]!.rating !== a.rating).map((a) => ({ album: a.album, from: current[a.album.id]!.rating, to: a.rating })),
  }
}
