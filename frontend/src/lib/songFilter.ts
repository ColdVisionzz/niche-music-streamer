// The songs page's chips: scene and decade (a song's are its album's) and when you last heard it.
import type { Album, Song } from '../api/subsonic'
import { albumGenres, bump, decadeOf, mostFirst, type Facet } from './facets'
import type { TrackStat } from './playcounts'

const DAY = 86_400

export const HEARD = { never: 'never', year: 'not for a year', month: 'in the last month' } as const
export type Heard = keyof typeof HEARD

export interface SongFilter {
  /** Lowercase; '' for any. Only from a link. */
  genre: string
  /** A scene's name; '' for any. */
  scene?: string
  decade?: number
  heard?: Heard
}

export function parseSongFilter(params: URLSearchParams): SongFilter {
  const decade = Number(params.get('decade'))
  const heard = params.get('heard') ?? ''
  return {
    genre: (params.get('genre') ?? '').trim().toLowerCase(),
    scene: (params.get('scene') ?? '').trim().toLowerCase(),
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
  scenes: Facet<string>[]
  decades: Facet<number>[]
  heard: Facet<Heard>[]
}

/**
 * The songs that match, in their given order, and the chips to offer. As on the albums page, each
 * chip counts the songs that match the other two, so none leads to nothing. Without `stat` (the
 * plays are still loading) the heard chip is left out, and a chosen one matches nothing yet; so with
 * the scenes, without `scenesOf` (by album id).
 */
export function facetSongs(songs: Song[], f: SongFilter, albums: Map<string, Album>, stat: ((s: Song) => TrackStat) | undefined, now: number, scenesOf?: (albumId: string) => string[]): SongFacets {
  const facts = new Map<string, { genres: string[]; decade?: number }>()
  const scenes = new Map<string, Facet<string>>()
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
    if (f.genre && !a.genres.some((g) => g.toLowerCase() === f.genre)) continue
    const own = scenesOf?.(song.albumId) ?? []
    const inScene = !f.scene || own.includes(f.scene)
    const inDecade = f.decade === undefined || decade === f.decade
    const inHeard = !f.heard || when === f.heard
    if (inDecade && inHeard) for (const x of own) bump(scenes, x, x)
    if (inScene && inHeard && decade !== undefined) bump(decades, decade, `${decade}s`)
    if (inScene && inDecade && when) heard.set(when, (heard.get(when) ?? 0) + 1)
    if (inScene && inDecade && inHeard) out.push(song)
  }
  return {
    songs: out,
    scenes: mostFirst(scenes),
    decades: [...decades.values()].sort((a, b) => a.key - b.key),
    // A chosen one stays at 0, so it keeps its words.
    heard: (Object.keys(HEARD) as Heard[]).filter((key) => heard.has(key) || key === f.heard).map((key) => ({ key, label: HEARD[key], count: heard.get(key) ?? 0 })),
  }
}
