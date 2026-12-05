import { useEffect } from 'react'
import type { Album } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { formatPlays, formatRating } from '../lib/format'
import { isRatable, ratingsStore } from '../lib/ratings'
import { useLibrary, warmFirst } from '../lib/library'
import { useAlbumPlays } from '../lib/playcounts'
import { Cover, coverPx, GRID_COVER } from './Cover'
import * as I from './Icons'
import { useWash } from './useWash'
import s from './Library.module.css'

// Covers that are on screen right away load eagerly: lazy loading waits for layout of the
// whole grid, which costs a few hundred ms with 500 cards. 24 covers a wide desktop window.
const EAGER = 24

export function AlbumGrid({ albums, showArtist = true }: { albums: Album[]; showArtist?: boolean }) {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  const ratings = ratingsStore.use()
  const plays = useAlbumPlays(useLibrary().albums)
  const { wash, handlers } = useWash((id) => client.coverArtUrl(id, coverPx(GRID_COVER)))
  useEffect(() => warmFirst(albums.flatMap((a) => (a.coverArt ? [a.coverArt] : []))), [albums])

  async function play(album: Album) {
    try {
      playSongs((await client.getAlbum(album.id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load album', 'error')
    }
  }

  return (
    <div className={s.gridWrap} {...handlers}>
      <svg ref={wash} className={s.wash} aria-hidden="true">
        <path />
      </svg>
      <ul className={s.grid}>
        {albums.map((a, i) => (
          <li key={a.id} className={s.card} data-cover={a.coverArt}>
            <div className={s.cardArt}>
              <a href={href('album', a.id)} tabIndex={-1} aria-hidden="true">
                <Cover id={a.coverArt} size={GRID_COVER} eager={i < EAGER} />
              </a>
              <button className={s.cardPlay} aria-label={`Play ${a.name}`} onClick={() => play(a)}>
                <I.Play />
              </button>
            </div>
            <a className={s.cardTitle} href={href('album', a.id)}>
              {a.name}
            </a>
            <span className={s.cardSub}>
              {showArtist ? a.artist : a.year}
              {showArtist && a.year ? <span className={s.faint}> · {a.year}</span> : null}
            </span>
            {ratings.albums && (
              <span className={s.cardStats}>
                {[isRatable(a) && formatRating(ratings.albums[a.id]?.rating ?? 0), formatPlays(plays?.(a.id))].filter(Boolean).join(' · ')}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
