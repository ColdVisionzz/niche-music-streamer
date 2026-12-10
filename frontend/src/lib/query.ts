// Filters typed into search: `year:1997`, `year:1990-1995`, `year:90s`,
// `genre:shoegaze`, `genre:"dream pop"`, `artist:slowdive`, mixed with free text. search3
// knows none of them, so it gets only the free text and its results are filtered here.
// Also the recent picks an empty search lists.
import type { Album, Song } from '../api/subsonic'
import { albumGenres } from './facets'
import { fuzzy, searchLocal, type Hit } from './fuzzy'
import { clean } from './normalise'
import { releaseKey } from './sort'

export const FILTER_KEYS = ['year', 'genre', 'artist'] as const
export type FilterKey = (typeof FILTER_KEYS)[number]

export interface Filter {
  key: FilterKey
  /** As typed, without quotes. */
  value: string
  /** Where the token sits in the input, to take it out again. */
  start: number
  end: number
  /** For `year`: the first and last year, inclusive. */
  years?: [number, number]
}

/** `1997`, `1990-1995`, `90s`, `'90s`, `1990s`; undefined for anything else. Two-digit decades below 30 are 2000s. */
export function parseYears(v: string): [number, number] | undefined {
  let m = v.match(/^(\d{4})$/)
  if (m) return [+m[1]!, +m[1]!]
  m = v.match(/^(\d{4})\s*[-–]\s*(\d{4})$/)
  if (m) return [Math.min(+m[1]!, +m[2]!), Math.max(+m[1]!, +m[2]!)]
  m = v.match(/^'?(\d{2}|\d{4})s$/)
  if (!m || +m[1]! % 10) return undefined
  const y = m[1]!.length === 4 ? +m[1]! : +m[1]! + (+m[1]! < 30 ? 2000 : 1900)
  return [y, y + 9]
}

const TOKEN = /(?<=^|\s)(year|genre|artist):("[^"]*"?|\S*)/gi

/**
 * The free text and the filters in a search. A known key with no usable value yet
 * (`genre:`, `year:19`) is taken out of the text and ignored, so half-typed filters don't
 * search for "year:19". Any other `word:word` is plain text.
 */
export function parseQuery(input: string): { text: string; filters: Filter[] } {
  const filters: Filter[] = []
  const text = input.replace(TOKEN, (raw, key: string, v: string, start: number) => {
    const value = v.replace(/^"|"$/g, '').trim()
    const k = key.toLowerCase() as FilterKey
    const years = k === 'year' ? parseYears(value) : undefined
    if (value && (k !== 'year' || years)) filters.push({ key: k, value, start, end: start + raw.length, ...(years && { years }) })
    return ' '
  })
  return { text: text.replace(/\s+/g, ' ').trim(), filters }
}

/** The input without this filter's token. */
export const removeFilter = (input: string, f: Filter) => (input.slice(0, f.start) + input.slice(f.end)).replace(/\s{2,}/g, ' ').trim()

/** The keys the last word could be the start of (two letters or more), or every key for an empty input. */
export function partialKeys(input: string): FilterKey[] {
  if (!input.trim()) return [...FILTER_KEYS]
  const last = input.match(/(?:^|\s)([a-z]{2,})$/i)?.[1]?.toLowerCase()
  return last ? FILTER_KEYS.filter((k) => k.startsWith(last)) : []
}

/** The input with `key:` in place of the half-typed key at its end, or added after it. */
export function withKey(input: string, key: FilterKey): string {
  const last = input.match(/(?:^|\s)([a-z]{2,})$/i)?.[1]
  if (last && key.startsWith(last.toLowerCase())) return input.slice(0, -last.length) + key + ':'
  return input + (input && !/\s$/.test(input) ? ' ' : '') + key + ':'
}

const fold = (s: string) => clean(s).replace(/ /g, '')
/** From the start of any word: `pop` finds "Dream Pop", `rock` doesn't find "Krautrock". */
const genreStarts = (genre: string, value: string) => {
  const words = clean(genre).split(' ')
  return words.some((_, i) => words.slice(i).join('').startsWith(value))
}

/** Whether an album passes every filter: release year in range, a genre starting with the value, the artist matching. */
export function albumMatches(filters: Filter[], a: Album): boolean {
  return filters.every((f) => {
    if (f.key === 'year') {
      const y = Number(releaseKey(a).slice(0, 4))
      return !!y && y >= f.years![0] && y <= f.years![1]
    }
    if (f.key === 'genre') return albumGenres(a).some((g) => genreStarts(g, fold(f.value)))
    return !!fuzzy(f.value, a.artist)
  })
}

/**
 * Local hits for a parsed search. With filters, only the albums that pass them are searched,
 * and their artists. Filters alone (no text) list those artists and albums in library order.
 */
export function searchFiltered(albums: Album[], { text, filters }: { text: string; filters: Filter[] }): Hit[] {
  if (!filters.length) return text ? searchLocal(albums, text) : []
  const ok = albums.filter((a) => albumMatches(filters, a))
  if (text) return searchLocal(ok, text)
  const artists = new Map<string, string>()
  for (const a of ok) if (a.artistId && !artists.has(a.artistId)) artists.set(a.artistId, a.artist)
  // capped, the row scrolls sideways; narrow with text for the rest.
  return [
    ...[...artists].slice(0, 12).map(([id, name]): Hit => ({ kind: 'artist', id, title: name })),
    ...ok.slice(0, 40).map((a): Hit => ({ kind: 'album', id: a.id, title: a.name, sub: a.artist, album: a })),
  ]
}

/**
 * Hits (search3's too) that pass the filters. Songs carry no genre, so a song passes when
 * its album does; an artist passes when one of their albums does.
 */
export function filterHits(hits: Hit[], filters: Filter[], albums: Album[]): Hit[] {
  if (!filters.length) return hits
  const ok = albums.filter((a) => albumMatches(filters, a))
  const ids = new Set(ok.map((a) => a.id))
  const artists = new Set(ok.map((a) => a.artistId))
  return hits.filter((h) => (h.kind === 'album' ? albumMatches(filters, h.album) : h.kind === 'song' ? ids.has(h.song.albumId) : artists.has(h.id)))
}

/** Something opened or played from search, listed when the search is empty. */
export type Recent = { id: string; title: string; sub?: string; coverArt?: string } & ({ kind: 'artist' | 'album' } | { kind: 'song'; song: Song })

export const MAX_RECENT = 8

/** `item` first, without its older copy, at most MAX_RECENT. */
export const pushRecent = (list: Recent[], item: Recent) => [item, ...list.filter((x) => x.kind !== item.kind || x.id !== item.id)].slice(0, MAX_RECENT)

/** Stored picks, dropping anything malformed. */
export function readRecent(raw: string | null): Recent[] {
  try {
    const xs: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(xs)) return []
    return xs
      .filter((x): x is Recent => typeof x?.id === 'string' && typeof x.title === 'string' && (x.kind === 'artist' || x.kind === 'album' || (x.kind === 'song' && typeof x.song?.id === 'string')))
      .slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

/** A search that found no album, as a wishlist request: "artist - album", else all of it is the album. */
export function wishFromSearch(text: string): { artist: string; album: string } {
  const m = text.trim().match(/^(.+?)\s+[-–—]\s+(.+)$/)
  return m ? { artist: m[1]!, album: m[2]! } : { artist: '', album: text.trim() }
}
