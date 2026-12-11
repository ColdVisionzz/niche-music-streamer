// A random album: the albums header's button and the `random album` commands.
import type { Album, Client } from '../api/subsonic'
import type { Player } from '../player/PlayerContext'
import { commands } from './commands'
import { resolvePlays } from './home'
import { loadedAlbums } from './library'
import { countsFor } from './playcounts'
import { loadedHistory } from './scrobbles'

const DAY = 86400
const LONG = 180 * DAY
const RECENT = 10
const KEY = 'niche.randomAlbums'

/**
 * A weighted pick: never played ×3, not in 180 days ×2, else ×1; never one of `recent` (the last
 * picks) unless that leaves nothing. `lastPlay` is unix seconds, undefined for never played.
 */
export function pickAlbum(albums: Album[], lastPlay: (a: Album) => number | undefined, recent: string[], now: number, rng = Math.random): Album | undefined {
  const fresh = albums.filter((a) => !recent.includes(a.id))
  const pool = fresh.length ? fresh : albums
  const weights = pool.map((a) => {
    const t = lastPlay(a)
    return t === undefined ? 3 : now - t > LONG ? 2 : 1
  })
  let r = rng() * weights.reduce((x, y) => x + y, 0)
  return pool.find((_, i) => (r -= weights[i]!) < 0) ?? pool.at(-1)
}

/** Picks from the library loaded so far, remembering the last ten picks for the session. */
function randomAlbum(): Album | undefined {
  const albums = loadedAlbums()
  if (!albums?.length) return undefined
  const rows = loadedHistory()
  let lastPlay = (a: Album): number | undefined => (a.playCount ? 0 : undefined) // no history: the server's counts
  if (rows) {
    // Newest first, so an album's first play here is its last. On the click, not in a render.
    const last = new Map<string, number>()
    for (const p of resolvePlays(rows, countsFor(rows, albums).ids)) if (!last.has(p.albumId)) last.set(p.albumId, p.uts)
    lastPlay = (a) => last.get(a.id)
  }
  let recent: string[] = []
  try {
    recent = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as string[]
  } catch {
    /* storage blocked: may repeat */
  }
  const album = pickAlbum(albums, lastPlay, recent, Date.now() / 1000)
  try {
    if (album) sessionStorage.setItem(KEY, JSON.stringify([album.id, ...recent].slice(0, RECENT)))
  } catch {
    /* storage blocked */
  }
  return album
}

/** Opens a random album; with `play`, plays it too. A string is a problem to show. */
export function openRandomAlbum(go: (path: string) => void, play?: { client: Client; player: Pick<Player, 'playSongs'> }): string | void {
  const album = randomAlbum()
  if (!album) return 'the library is still loading'
  // a failed load shows on the album page, which loads it again.
  if (play) play.client.getAlbum(album.id).then((a) => play.player.playSongs(a.song), () => {})
  go(`/album/${encodeURIComponent(album.id)}`)
}

commands.push(
  { id: 'random-album', title: 'random album', keywords: ['surprise me'], run: (c) => openRandomAlbum(c.go) },
  { id: 'random-album-play', title: 'random album play', run: (c) => openRandomAlbum(c.go, c) },
)
