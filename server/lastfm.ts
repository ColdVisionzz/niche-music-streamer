// Album and track play counts from the owner's Last.fm profile. Read-only: Navidrome is
// the only component that submits scrobbles. Rows are stored raw; the browser
// matches them to the library.

export interface LastfmAlbum {
  name: string
  artist: string
  mbid?: string
  playcount: number
}

const API = 'https://ws.audioscrobbler.com/2.0/'
const RATE_LIMITED = 29

/** Same shape as an album row; `name` is the track title. */
export type LastfmTrack = LastfmAlbum

type Wait = (ms: number) => Promise<unknown>
const sleep: Wait = (ms) => new Promise((r) => setTimeout(r, ms))

interface TopPage {
  error?: number
  message?: string
  [list: string]: unknown
}
type TopRow = { name?: string; mbid?: string; playcount?: string | number; artist?: { name?: string } }

/** Every row of a user.getTop* list, one page of 1000 at a time, backing off when rate-limited. */
async function fetchTop(method: string, list: string, item: string, apiKey: string, user: string, fetchFn: typeof fetch, wait: Wait): Promise<LastfmAlbum[]> {
  const rows: LastfmAlbum[] = []
  for (let page = 1, pages = 1, tries = 0; page <= pages; ) {
    const q = new URLSearchParams({ method, user, period: 'overall', limit: '1000', page: String(page), api_key: apiKey, format: 'json' })
    const body = (await (await fetchFn(`${API}?${q}`)).json()) as TopPage
    if (body.error === RATE_LIMITED && tries < 3) {
      await wait(60_000 * ++tries)
      continue
    }
    const top = body[list] as { '@attr'?: { totalPages?: string } } & Record<string, TopRow[] | undefined> | undefined
    if (body.error || !top) throw new Error(`Last.fm error ${body.error ?? '?'}: ${body.message ?? 'unexpected response'}`)
    for (const a of top[item] ?? [])
      if (a.name && a.artist?.name) rows.push({ name: a.name, artist: a.artist.name, ...(a.mbid && { mbid: a.mbid }), playcount: Number(a.playcount) || 0 })
    pages = Number(top['@attr']?.totalPages) || 1
    page++
    tries = 0
  }
  return rows
}

/** Every album in the user's all-time top list. */
export const fetchTopAlbums = (apiKey: string, user: string, fetchFn: typeof fetch = fetch, wait = sleep) =>
  fetchTop('user.gettopalbums', 'topalbums', 'album', apiKey, user, fetchFn, wait)

/** Every track in the user's all-time top list (about 6 pages for the owner). */
export const fetchTopTracks = (apiKey: string, user: string, fetchFn: typeof fetch = fetch, wait = sleep): Promise<LastfmTrack[]> =>
  fetchTop('user.gettoptracks', 'toptracks', 'track', apiKey, user, fetchFn, wait)
