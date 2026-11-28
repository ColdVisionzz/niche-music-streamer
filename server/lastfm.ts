// Album play counts from the owner's Last.fm profile. Read-only: Navidrome is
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

interface TopAlbumsPage {
  error?: number
  message?: string
  topalbums?: {
    album?: Array<{ name?: string; mbid?: string; playcount?: string | number; artist?: { name?: string } }>
    '@attr'?: { totalPages?: string }
  }
}

/** Every album in the user's all-time top list, one page of 1000 at a time, backing off when rate-limited. */
export async function fetchTopAlbums(apiKey: string, user: string, fetchFn: typeof fetch = fetch, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<LastfmAlbum[]> {
  const rows: LastfmAlbum[] = []
  for (let page = 1, pages = 1, tries = 0; page <= pages; ) {
    const q = new URLSearchParams({ method: 'user.gettopalbums', user, period: 'overall', limit: '1000', page: String(page), api_key: apiKey, format: 'json' })
    const body = (await (await fetchFn(`${API}?${q}`)).json()) as TopAlbumsPage
    if (body.error === RATE_LIMITED && tries < 3) {
      await wait(60_000 * ++tries)
      continue
    }
    if (body.error || !body.topalbums) throw new Error(`Last.fm error ${body.error ?? '?'}: ${body.message ?? 'unexpected response'}`)
    for (const a of body.topalbums.album ?? [])
      if (a.name && a.artist?.name) rows.push({ name: a.name, artist: a.artist.name, ...(a.mbid && { mbid: a.mbid }), playcount: Number(a.playcount) || 0 })
    pages = Number(body.topalbums['@attr']?.totalPages) || 1
    page++
    tries = 0
  }
  return rows
}
