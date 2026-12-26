// A listening history from another service, as plays of ours: Spotify's data export (the extended
// history and the short one in the account data), Last.fm exports (JSON or CSV, from the tools
// people use) and ListenBrainz. Everything is read here in the browser; only what a play is made
// of goes to the server.
import type { Play } from '../api/niche'
import { trackKeys } from './normalise'
import { artistKey } from './radio'
import type { Scrobble } from './stats'

export type Via = 'spotify' | 'lastfm' | 'listenbrainz'

export interface Brought {
  via: Via
  plays: Play[]
  /** Left out: played under 30 seconds. */
  short: number
  /** Left out: podcasts, audiobooks, rows without a song or a time. */
  other: number
}

/** Spotify's own line for what counts as a play. */
const COUNTS = 30_000

type Row = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 1000) : '')
const obj = (v: unknown): Row => (v && typeof v === 'object' ? (v as Row) : {})

/** Unix seconds from a number (s or ms) or a date as text; one without a zone is UTC, as these exports have it. NaN when it is none. */
export function timeOf(v: unknown): number {
  if (typeof v === 'number' || /^\d{9,13}$/.test(str(v))) {
    const n = Number(v)
    return Math.floor(n > 1e11 ? n / 1000 : n)
  }
  const s = str(v)
  if (!s) return NaN
  return Math.floor(Date.parse(/(Z|UTC|GMT|[+-]\d\d:?\d\d)$/i.test(s) ? s : s.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d(:\d\d)?)$/, '$1T$2') + (/^\d{4}-\d\d-\d\d/.test(s) ? 'Z' : ' UTC')) / 1000)
}

/** Rows of a CSV, quotes and all. */
export function csvRows(text: string): string[][] {
  const first = text.slice(0, text.search(/[\r\n]|$/))
  const sep = first.split(';').length > first.split(',').length ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') (cell += '"'), i++
      else quoted = false
    } else if (c === '"' && !cell) quoted = true
    else if (c === sep) row.push(cell), (cell = '')
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      if (row.length > 1 || row[0]) rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  row.push(cell)
  if (row.length > 1 || row[0]) rows.push(row)
  return rows
}

/** A CSV's rows as objects by column name; without a header, the usual artist, album, track, date. */
function csvObjects(text: string): Row[] {
  const rows = csvRows(text.replace(/^\ufeff/, ''))
  const names = rows[0]?.map((h) => h.trim().toLowerCase().replace(/#.*$/, '')) ?? []
  const col = (...any: string[]) => names.findIndex((n) => any.includes(n))
  let [artist, album, track, date] = [col('artist', 'artist name', 'artist_name'), col('album', 'album name', 'album_name'), col('track', 'song', 'title', 'track name', 'track_name'), col('date', 'uts', 'timestamp', 'time', 'utc_time')]
  const uts = col('uts')
  if (uts >= 0) date = uts
  const headed = artist >= 0 && track >= 0 && date >= 0
  if (!headed) [artist, album, track, date] = [0, 1, 2, 3]
  return rows.slice(headed ? 1 : 0).map((r) => ({ artist: r[artist], album: album < 0 ? '' : r[album], track: r[track], date: r[date] }))
}

/** What one file holds, or null when it is no history we know. */
export function parseHistory(name: string, text: string): Brought | null {
  let rows: unknown[]
  if (/\.csv$/i.test(name)) rows = csvObjects(text)
  else {
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      // One listen per line, as ListenBrainz exports them.
      try {
        data = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown)
      } catch {
        return null
      }
    }
    const root = obj(data)
    rows = Array.isArray(data) ? data.flat() : [root.scrobbles, root.listens, obj(root.payload).listens, obj(root.recenttracks).track].find(Array.isArray) ?? []
  }
  const sample = obj(rows.find((r) => r && typeof r === 'object'))
  const out: Brought = { via: 'lastfm', plays: [], short: 0, other: 0 }
  const add = (uts: number, artist: unknown, album: unknown, track: unknown) => {
    const p = { uts, artist: str(artist), album: str(album), track: str(track) }
    // Players with a wrong clock send plays from 1970.
    if (!(uts > 1e9 && uts < Date.now() / 1000 + 86400) || !p.artist || !p.track) return void out.other++
    out.plays.push(p)
  }
  if ('ms_played' in sample || 'msPlayed' in sample) {
    out.via = 'spotify'
    for (const x of rows) {
      const r = obj(x)
      const ms = Number(r.ms_played ?? r.msPlayed) || 0
      const [artist, track] = [r.master_metadata_album_artist_name ?? r.artistName, r.master_metadata_track_name ?? r.trackName]
      if (!str(artist) || !str(track)) out.other++
      else if (ms < COUNTS) out.short++
      // Spotify notes when a song stopped; a play here is when it started.
      else add(timeOf(r.ts ?? r.endTime) - Math.round(ms / 1000), artist, r.master_metadata_album_album_name, track)
    }
  } else if ('track_metadata' in sample) {
    out.via = 'listenbrainz'
    for (const x of rows) {
      const m = obj(obj(x).track_metadata)
      add(timeOf(obj(x).listened_at), m.artist_name, m.release_name, m.track_name)
    }
  } else if ('artist' in sample && ('track' in sample || 'name' in sample)) {
    // Last.fm's own shape has names in objects: { artist: { '#text' }, date: { uts } }.
    const text = (v: unknown) => (typeof v === 'object' ? (obj(v)['#text'] ?? obj(v).name) : v)
    for (const x of rows) {
      const r = obj(x)
      const d = r.date ?? r.uts ?? r.timestamp
      add(timeOf(typeof d === 'object' ? obj(d).uts : d), text(r.artist), text(r.album), text(r.track ?? r.name))
    }
  } else return null
  return out
}

/** One song within this of a play in another file, or here already, is that play. In one file it is the next one. */
const SAME = 120

/** The files' plays without repeats among them and without those in `have`, oldest first. */
export function onlyNew<P extends Play>(files: P[][], have: Scrobble[]): P[] {
  const times = new Map<string, number[]>()
  const keyOf = (p: Pick<Play, 'artist' | 'track'>) => trackKeys(p.artist, p.track).base
  const note = (p: Play) => {
    const k = keyOf(p)
    const t = times.get(k)
    if (t) t.push(p.uts)
    else times.set(k, [p.uts])
  }
  have.forEach(note)
  const out: P[] = []
  const bare = (list: P[]) => list.filter((p) => !p.album).length / (list.length || 1)
  // Files with albums first: the short Spotify history has none.
  for (const list of [...files].sort((a, b) => bare(a) - bare(b))) {
    const own = new Map<string, P>()
    for (const p of list) if (!times.get(keyOf(p))?.some((u) => Math.abs(u - p.uts) < SAME)) own.set(keyOf(p) + '\0' + p.uts, p)
    for (const p of own.values()) {
      note(p)
      out.push(p)
    }
  }
  return out.sort((a, b) => a.uts - b.uts)
}

/** The albums played most that `has` doesn't know, for the wishlist: a song on repeat isn't an album. */
export function missingAlbums(plays: Play[], has: (artist: string, album: string) => boolean, n: number): Array<{ artist: string; album: string; plays: number }> {
  const by = new Map<string, { artist: string; album: string; plays: number; tracks: Set<string> }>()
  for (const p of plays) {
    if (!p.album) continue
    const k = artistKey(p.artist) + '\0' + p.album.toLowerCase()
    let x = by.get(k)
    if (!x) by.set(k, (x = { artist: p.artist, album: p.album, plays: 0, tracks: new Set() }))
    x.plays++
    x.tracks.add(p.track)
  }
  const out = []
  for (const { tracks, ...x } of [...by.values()].filter((x) => x.tracks.size >= 4).sort((a, b) => b.plays - a.plays)) {
    if (out.length >= n) break
    if (!has(x.artist, x.album)) out.push(x)
  }
  return out
}
