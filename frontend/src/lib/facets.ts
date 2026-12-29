// The albums page's filter: a scene (lib/scenes.ts) and a decade, all over the cached library. A
// link can carry text and a genre tag too; the page offers neither, as the search does the one
// and the scenes tell more than the other.
import type { Album } from '../api/subsonic'
import { fuzzy } from './fuzzy'
import { releaseKey } from './sort'

/** A genre tag as written: "Shoegaze; Dream Pop" is two. */
export const splitGenres = (genre?: string) => (genre ? genre.split(/\s*[;,/]\s*/).filter(Boolean) : [])

/** Every genre an album carries: OpenSubsonic's list and the genre tag, merged ignoring case. */
export function albumGenres(a: Pick<Album, 'genre' | 'genres'>): string[] {
  const seen = new Map<string, string>()
  for (const g of [...(a.genres ?? []).flatMap((x) => splitGenres(x.name)), ...splitGenres(a.genre)]) if (!seen.has(g.toLowerCase())) seen.set(g.toLowerCase(), g)
  return [...seen.values()]
}

const LONG = 30 * 60
/**
 * A full album, not a single or an EP. The release type decides when the files carry one; without
 * it the title ("… - Single", "… EP"), then the stores' usual line: seven tracks or half an hour.
 */
export function isFullAlbum(a: Pick<Album, 'name' | 'songCount' | 'duration' | 'releaseTypes'>): boolean {
  const types = (a.releaseTypes ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean)
  if (types.includes('single') || types.includes('ep')) return false
  if (types.includes('album')) return true
  if (/(\s[-–—]\s*|\s[([])(single|e\.?p\.?)[)\]]?\s*$/i.test(a.name)) return false
  // "Glider EP", but not a twelve-track album called "The EP" or "Every Single".
  if (/\S\s+e\.?p\.?\s*$/i.test(a.name) && a.songCount < 9) return false
  return a.songCount >= 7 || a.duration >= LONG
}

/** The decade of the release year the year sort uses (1990 for 1997); undefined when undated. */
export function decadeOf(a: Album): number | undefined {
  const y = Number(releaseKey(a).slice(0, 4))
  return y ? y - (y % 10) : undefined
}

export interface AlbumFilter {
  q: string
  /** Lowercase; '' for any. */
  genre: string
  /** A scene's name; '' for any. */
  scene?: string
  decade?: number
}

export interface Facet<K> {
  key: K
  label: string
  count: number
}

export function bump<K>(m: Map<K, Facet<K>>, key: K, label: string) {
  const e = m.get(key)
  if (e) e.count++
  else m.set(key, { key, label, count: 1 })
}

export const mostFirst = (m: Map<string, Facet<string>>) => [...m.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))

/**
 * The albums that match, in their given order, and the chips to offer. Each row counts the
 * albums that match everything else (a genre's count already has the decade applied), so a
 * chip never leads to nothing. Scenes are most common first, decades in order. A chosen
 * chip stays in its row at 0, so it can be turned off. Without `scenesOf` (nobody has asked for
 * the scenes yet) none are offered.
 */
export function facetAlbums(albums: Album[], f: AlbumFilter, scenesOf?: (id: string) => string[]): { albums: Album[]; scenes: Facet<string>[]; decades: Facet<number>[] } {
  const q = f.q.trim()
  const rows = albums.flatMap((a) => {
    const genres = albumGenres(a)
    return !q || fuzzy(q, `${a.name} ${a.artist} ${genres.join(' ')}`) ? [{ a, genres, decade: decadeOf(a) }] : []
  })
  const scenes = new Map<string, Facet<string>>()
  const decades = new Map<number, Facet<number>>()
  const out: Album[] = []
  for (const r of rows) {
    if (f.genre && !r.genres.some((g) => g.toLowerCase() === f.genre)) continue
    const own = scenesOf?.(r.a.id) ?? []
    const inScene = !f.scene || own.includes(f.scene)
    const inDecade = f.decade === undefined || r.decade === f.decade
    if (inDecade) for (const x of own) bump(scenes, x, x)
    if (inScene && r.decade !== undefined) bump(decades, r.decade, `${r.decade}s`)
    if (inScene && inDecade) out.push(r.a)
  }
  if (f.scene && !scenes.has(f.scene)) scenes.set(f.scene, { key: f.scene, label: f.scene, count: 0 })
  if (f.decade !== undefined && !decades.has(f.decade)) decades.set(f.decade, { key: f.decade, label: `${f.decade}s`, count: 0 })
  return {
    albums: out,
    scenes: mostFirst(scenes),
    decades: [...decades.values()].sort((a, b) => a.key - b.key),
  }
}

/** The filter in a `#/albums?scene=…&decade=…` query; anything unreadable means "any". */
export function parseAlbumFilter(params: URLSearchParams): AlbumFilter {
  const decade = Number(params.get('decade'))
  return { q: params.get('q') ?? '', genre: (params.get('genre') ?? '').trim().toLowerCase(), scene: (params.get('scene') ?? '').trim().toLowerCase(), decade: Number.isInteger(decade) && decade > 0 ? decade - (decade % 10) : undefined }
}
