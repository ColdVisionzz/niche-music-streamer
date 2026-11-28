import type { Album } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { Cover } from './Cover'
import * as I from './Icons'
import s from './Library.module.css'

export function AlbumGrid({ albums, showArtist = true }: { albums: Album[]; showArtist?: boolean }) {
  const { client, notify } = useApp()
  const { playList } = usePlayer()

  async function play(album: Album) {
    try {
      playList((await client.getAlbum(album.id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load album', 'error')
    }
  }

  return (
    <ul className={s.grid}>
      {albums.map((a) => (
        <li key={a.id} className={s.card}>
          <div className={s.cardArt}>
            <a href={href('album', a.id)} tabIndex={-1} aria-hidden="true">
              <Cover id={a.coverArt} size={220} />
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
        </li>
      ))}
    </ul>
  )
}
