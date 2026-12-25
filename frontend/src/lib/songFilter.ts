// The songs page's chips: genre and decade (a song's are its album's) and when you last heard it.
import type { Album, Song } from '../api/subsonic'
import { albumGenres, decadeOf, type Facet } from './facets'
import type { TrackStat } from './playcounts'

const DAY = 86_400

export const HEARD = { never: 'never', year: 'not for a year', month: 'in the last month' } as const
export type Heard = keyof typeof HEARD

export interface SongFilter {
  /** Lowercase; '' for any. */
  genre: string
  decade?: number
  heard?: Heard
}

export function parseSongFilter(params: URLSearchParams): SongFilter {
  const decade = Number(params.get('decade'))
  const heard = params.get('heard') ?? ''
  return {
    genre: (params.get('genre') ?? '').trim().toLowerCase(),
    decade: Number.isInteger(decade) && decade > 0 ? decade - (decade % 10) : undefined,
    heard: Object.hasOwn(HEARD, heard) ? (heard as Heard) : undefined,
  }
}

/** Which of the three a song is, if any; one played with no date known (Navidrome's counts) is none. */
function heardOf({ plays, last }: TrackStat, now: number): Heard | undefined {
  if (!plays) return 'never'
  if (last === undefined) return undefined
  return last > now - 30 * DAY ? 'month' : last < now - 365 * DAY ? 'year' : undefined
}

export interface SongFacets {
  songs: Song[]
  genres: Facet<string>[]
  decades: Facet<number>[]
  heard: Facet<Heard>[]
}

/**
 * The songs that match, in their given order, and the chips to offer. As on the albums page, each
 * chip counts the songs that match the other two, so none leads to nothing. Without `stat` (the
 * plays are still loading) the heard chip is left out, and a chosen one matches nothing yet.
 */
export function facetSongs(songs: Song[], f: SongFilter, albums: Map<string, Album>, stat: ((s: Song) => TrackStat) | undefined, now: number): SongFacets {
  const facts = new Map<string, { genres: string[]; decade?: number }>()
  const genres = new Map<string, Facet<string>>()
  const decades = new Map<number, Facet<number>>()
  const heard = new Map<Heard, number>()
  const out: Song[] = []
  for (const song of songs) {
    let a = facts.get(song.albumId)
    if (!a) {
      const album = albums.get(song.albumId)
      facts.set(song.albumId, (a = { genres: album ? albumGenres(album) : [], decade: album && decadeOf(album) }))
    }
    const decade = a.decade ?? (song.year ? song.year - (song.year % 10) : undefined)
    const when = stat && heardOf(stat(song), now)
    const inGenre = !f.genre || a.genres.some((g) => g.toLowerCase() === f.genre)
    const inDecade = f.decade === undefined || decade === f.decade
    const inHeard = !f.heard || when === f.heard
    if (inDecade && inHeard)
      for (const label of a.genres) {
        const key = label.toLowerCase()
        const hit = genres.get(key)
        if (hit) hit.count++
        else genres.set(key, { key, label, count: 1 })
      }
    if (inGenre && inHeard && decade !== undefined) {
      const hit = decades.get(decade)
      if (hit) hit.count++
      else decades.set(decade, { key: decade, label: `${decade}s`, count: 1 })
    }
    if (inGenre && inDecade && when) heard.set(when, (heard.get(when) ?? 0) + 1)
    if (inGenre && inDecade && inHeard) out.push(song)
  }
  return {
    songs: out,
    genres: [...genres.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    decades: [...decades.values()].sort((a, b) => a.key - b.key),
    // A chosen one stays at 0, so it keeps its words.
    heard: (Object.keys(HEARD) as Heard[]).filter((key) => heard.has(key) || key === f.heard).map((key) => ({ key, label: HEARD[key], count: heard.get(key) ?? 0 })),
  }
}
