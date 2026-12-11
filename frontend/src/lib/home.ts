// Home's rows: what to put on next, from the play log, the library, ratings and
// staff picks. Pure; the view passes `now` (unix seconds) and the plays already matched to albums.
// Rows may share albums (an album you just started is in "jump back in" and "unfinished"): each
// row answers its own question. Every row holds at most ROW albums and is left out when empty.
import type { Album } from '../api/subsonic'
import type { Wish } from '../api/niche'
import { formatRating, plural } from './format'
import type { AlbumIds } from './playcounts'
import { albumScore, artistKey, seededRng } from './radio'
import { dayStart, type Scrobble } from './stats'

/** One play of an album in the library. */
export interface AlbumPlay {
  uts: number
  albumId: string
  track: string
}

export interface HomeItem {
  album: Album
  /** A short line under the artist: "2 days ago", "3/12 tracks". */
  note: string
  /** "unfinished": the titles played (trackKey), so ▶ starts at the first one that wasn't (firstUnplayed). */
  played?: Set<string>
}

export interface HomeRow {
  key: string
  label: string
  items: HomeItem[]
}

export const ROW = 12
const DAY = 86400
const UNFINISHED_DAYS = 14
const UNFINISHED_SHARE = 0.6
const REDISCOVER_DAYS = 90
const FRESH_DAYS = 90

let resolved: { rows: Scrobble[]; ids: AlbumIds; plays: AlbumPlay[] } | null = null
/** Drop the cached plays, for sign-out. */
export const resetResolvedPlays = () => void (resolved = null)
/**
 * The rows whose album matched the library (`ids`, from playcounts' countsFor), newest first.
 * Kept per history and match like countsFor: home and every artist page ask for it. Don't mutate it.
 */
export function resolvePlays(rows: Scrobble[], ids: AlbumIds): AlbumPlay[] {
  if (resolved?.rows !== rows || resolved.ids !== ids) {
    const plays: AlbumPlay[] = []
    for (const r of rows) {
      const albumId = r.album ? ids.get(r.artist)?.get(r.album) : undefined
      if (albumId) plays.push({ uts: r.uts, albumId, track: r.track })
    }
    resolved = { rows, ids, plays }
  }
  return resolved.plays
}

/** "today", "yesterday", "5 days ago", "3 weeks ago", "4 months ago", "2 years ago". By local days. */
export function ago(uts: number, now: number): string {
  const days = Math.round((dayStart(now) - dayStart(uts)) / DAY)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.round(days / 7)} weeks ago`
  if (days < 365) return `${Math.round(days / 30.44)} months ago`
  return `${plural(Math.floor(days / 365), 'year')} ago`
}

/** The last distinct albums played, newest first. */
export function jumpBackIn(plays: AlbumPlay[], byId: Map<string, Album>, now: number): HomeItem[] {
  const out = new Map<string, HomeItem>()
  for (const p of plays) {
    if (out.size >= ROW) break
    const album = byId.get(p.albumId)
    if (album && !out.has(p.albumId)) out.set(p.albumId, { album, note: ago(p.uts, now) })
  }
  return [...out.values()]
}

const trackKey = (t: string) => t.trim().toLowerCase()

/**
 * Albums started in the last 14 days and not played through: of the album's tracks, fewer than
 * 60 % distinct titles were played in that window. At least 2 of them, so a song that came up in
 * a shuffle of all songs doesn't count as starting its album, and albums of 4 tracks or more, so
 * a single or a 2-track EP never shows. Most recently played first.
 * by title, so two songs of one name on an album count once; a few % off at most.
 */
export function unfinished(plays: AlbumPlay[], byId: Map<string, Album>, now: number): HomeItem[] {
  const since = now - UNFINISHED_DAYS * DAY
  const played = new Map<string, Set<string>>()
  for (const p of plays) {
    if (p.uts < since) break
    let set = played.get(p.albumId)
    if (!set) played.set(p.albumId, (set = new Set()))
    set.add(trackKey(p.track))
  }
  const out: HomeItem[] = []
  for (const [id, tracks] of played) {
    const album = byId.get(id)
    if (!album || album.songCount < 4 || tracks.size < 2 || tracks.size >= album.songCount * UNFINISHED_SHARE) continue
    out.push({ album, note: `${tracks.size}/${album.songCount} tracks`, played: tracks })
    if (out.length >= ROW) break
  }
  return out
}

/** Where "unfinished" picks up: the album's first song not among the titles played, else the first. */
export function firstUnplayed(songs: { title: string }[], played: Set<string>): number {
  return Math.max(0, songs.findIndex((s) => !played.has(trackKey(s.title))))
}

/**
 * Albums not played in the last 90 days that you played a lot (at least twice through: plays of
 * 2 × its track count) or that are rated 4 stars or more. Most played (per track) first, then
 * the rating.
 * the same albums every day until you play them; rotate by day if it feels stale.
 */
export function rediscover(plays: AlbumPlay[], albums: Album[], ratings: Record<string, { rating: number }>, now: number): HomeItem[] {
  const last = new Map<string, number>()
  const count = new Map<string, number>()
  for (const p of plays) {
    if (!last.has(p.albumId)) last.set(p.albumId, p.uts)
    count.set(p.albumId, (count.get(p.albumId) ?? 0) + 1)
  }
  const cutoff = now - REDISCOVER_DAYS * DAY
  return albums
    .flatMap((album) => {
      const listens = (count.get(album.id) ?? 0) / Math.max(1, album.songCount)
      const rating = ratings[album.id]?.rating ?? 0
      const at = last.get(album.id)
      if ((at ?? 0) >= cutoff || (listens < 2 && rating < 4)) return []
      return [{ album, listens, rating, note: at ? ago(at, now) : formatRating(rating) }]
    })
    .sort((a, b) => b.listens - a.listens || b.rating - a.rating)
    .slice(0, ROW)
    .map(({ album, note }) => ({ album, note }))
}

/**
 * Albums played on this day of the month in earlier months, by local date. Earlier years come
 * first (a year ago today, then two…), then earlier months, most recent first; an album played
 * on several such days shows once, at its best match.
 */
export function onThisDay(plays: AlbumPlay[], byId: Map<string, Album>, now: number): HomeItem[] {
  const today = new Date(now * 1000)
  const month = today.getFullYear() * 12 + today.getMonth()
  const best = new Map<string, number>() // album id -> months ago
  const rank = (months: number) => (months % 12 === 0 ? months : 10_000 + months)
  // Plays come a day at a time (newest first): one Date per day, not per play.
  let from = Infinity
  let to = -Infinity
  let d = today
  for (const p of plays) {
    if (p.uts < from || p.uts >= to) {
      d = new Date(p.uts * 1000)
      from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000
      to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() / 1000
    }
    if (d.getDate() !== today.getDate()) continue
    const months = month - (d.getFullYear() * 12 + d.getMonth())
    if (months <= 0 || !byId.has(p.albumId)) continue
    const was = best.get(p.albumId)
    if (was === undefined || rank(months) < rank(was)) best.set(p.albumId, months)
  }
  return [...best]
    .sort(([, a], [, b]) => rank(a) - rank(b))
    .slice(0, ROW)
    .map(([id, months]) => ({ album: byId.get(id)!, note: months % 12 === 0 ? `${plural(months / 12, 'year')} ago` : `${plural(months, 'month')} ago` }))
}

/** Albums added in the last 90 days that nobody's play count or your history has touched, newest first. */
export function freshInLibrary(plays: AlbumPlay[], albums: Album[], now: number): HomeItem[] {
  const played = new Set(plays.map((p) => p.albumId))
  const since = (now - FRESH_DAYS * DAY) * 1000
  return albums
    .flatMap((album) => {
      const at = album.created ? Date.parse(album.created) : NaN
      return at >= since && !played.has(album.id) && !album.playCount ? [{ album, at }] : []
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, ROW)
    .map(({ album, at }) => ({ album, note: `added ${ago(at / 1000, now)}` }))
}

/** Staff picks in the library, latest pick first. */
export function staffPicks(picks: Record<string, { at: string }>, byId: Map<string, Album>): HomeItem[] {
  return Object.entries(picks)
    .sort(([, a], [, b]) => b.at.localeCompare(a.at))
    .flatMap(([id]) => {
      const album = byId.get(id)
      return album ? [{ album, note: album.year ? String(album.year) : '' }] : []
    })
    .slice(0, ROW)
}

/** The last 7 days: plays, distinct albums, and the time, from each album's average track length. */
export function lastWeek(plays: AlbumPlay[], byId: Map<string, Album>, now: number) {
  const since = now - 7 * DAY
  const albums = new Set<string>()
  let seconds = 0
  let count = 0
  for (const p of plays) {
    if (p.uts < since) break
    const a = byId.get(p.albumId)
    count++
    albums.add(p.albumId)
    if (a) seconds += a.duration / Math.max(1, a.songCount)
  }
  return { plays: count, albums: albums.size, seconds }
}

const SEEDS = 5
const SEED_DAYS = 90

/**
 * Albums you have no plays of (in the log or Navidrome's count), closest first to the albums you
 * played most in the last 90 days (all time when those are empty): radio's albumScore summed
 * over those five, an album by one of their artists counted as full affinity. Only albums
 * related to one of them (sessions or genre); two per artist. `day` (mixes' dayNumber) seeds a
 * small jitter, so near-ties change by the day and not by the visit.
 */
export function unheard(plays: AlbumPlay[], albums: Album[], affinity: (a: string, b: string) => number, now: number, day: number): HomeItem[] {
  const byId = new Map(albums.map((a) => [a.id, a]))
  const count = (from: AlbumPlay[]) => {
    const n = new Map<string, number>()
    for (const p of from) n.set(p.albumId, (n.get(p.albumId) ?? 0) + 1)
    return [...n].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).flatMap(([id]) => byId.get(id) ?? []).slice(0, SEEDS)
  }
  const since = now - SEED_DAYS * DAY
  let seeds = count(plays.filter((p) => p.uts >= since))
  if (!seeds.length) seeds = count(plays)
  const played = new Set(plays.map((p) => p.albumId))
  const rng = seededRng(day)
  const scored = albums
    .filter((a) => !played.has(a.id) && !a.playCount)
    .sort((x, y) => (x.id < y.id ? -1 : 1))
    .flatMap((a) => {
      let score = 0
      let best: { seed: Album; score: number } | undefined
      for (const seed of seeds) {
        const me = artistKey(seed.artist)
        const them = artistKey(a.artist)
        const s = albumScore(seed, a, me === them ? 1 : affinity(me, them))
        if (!s.related) continue
        score += s.score
        if (!best || s.score > best.score) best = { seed, score: s.score }
      }
      return best ? [{ album: a, score: score + rng() * 0.3, note: `like ${best.seed.name}` }] : []
    })
    .sort((x, y) => y.score - x.score)
  const out: HomeItem[] = []
  const perArtist = new Map<string, number>()
  for (const { album, note } of scored) {
    const k = artistKey(album.artist)
    if ((perArtist.get(k) ?? 0) >= 2) continue
    perArtist.set(k, (perArtist.get(k) ?? 0) + 1)
    if (out.push({ album, note }) >= ROW) break
  }
  return out
}

const NEWS_DAYS = 14

/**
 * Your wishlist requests an admin marked added after `seen` (ms; null before the first ×: the
 * last 14 days then), latest first.
 */
export function wishNews(wishes: Wish[], me: string, seen: number | null, now: number): Wish[] {
  const after = seen ?? (now - NEWS_DAYS * DAY) * 1000
  return wishes
    .filter((w) => w.by.toLowerCase() === me.toLowerCase() && w.resolved?.outcome === 'added' && Date.parse(w.resolved.at) > after)
    .sort((a, b) => b.resolved!.at.localeCompare(a.resolved!.at))
}

export function greeting(hour: number): string {
  return hour < 5 ? 'good night' : hour < 12 ? 'good morning' : hour < 18 ? 'good afternoon' : 'good evening'
}

/** The rows that have albums, in order; with `upTo`, only that many (the rest aren't worked out). */
export function homeRows(plays: AlbumPlay[], albums: Album[], ratings: Record<string, { rating: number }>, picks: Record<string, { at: string }>, now: number, upTo = Infinity): HomeRow[] {
  const byId = new Map(albums.map((a) => [a.id, a]))
  const rows: Array<[key: string, label: string, items: () => HomeItem[]]> = [
    ['recent', 'jump back in', () => jumpBackIn(plays, byId, now)],
    ['unfinished', 'unfinished', () => unfinished(plays, byId, now)],
    ['day', 'on this day', () => onThisDay(plays, byId, now)],
    ['fresh', 'new in the library', () => freshInLibrary(plays, albums, now)],
    ['rediscover', 'rediscover', () => rediscover(plays, albums, ratings, now)],
    ['picks', 'staff picks', () => staffPicks(picks, byId)],
  ]
  const out: HomeRow[] = []
  for (const [key, label, items] of rows) {
    if (out.length >= upTo) break
    const list = items()
    if (list.length) out.push({ key, label, items: list })
  }
  return out
}
