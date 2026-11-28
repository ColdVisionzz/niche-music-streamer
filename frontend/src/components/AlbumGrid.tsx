import type { Album } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useListened } from '../lib/listened'
import { cx } from '../lib/format'
import { href } from '../lib/router'
import { Cover, GRID_COVER } from './Cover'
import * as I from './Icons'
import s from './Library.module.css'

// Covers that are on screen right away load eagerly: lazy loading waits for layout of the
// whole grid, which costs a few hundred ms with 500 cards. 24 covers a wide desktop window.
const EAGER = 24

export function AlbumGrid({ albums, showArtist = true }: { albums: Album[]; showArtist?: boolean }) {
  const { client, notify } = useApp()
  const { playList } = usePlayer()
  const listened = useListened()

  async function play(album: Album) {
    try {
      playList((await client.getAlbum(album.id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load album', 'error')
    }
  }

  return (
    <ul className={s.grid}>
      {albums.map((a, i) => (
        <li key={a.id} className={s.card}>
          <div className={s.cardArt}>
            <a href={href('album', a.id)} tabIndex={-1} aria-hidden="true">
              <Cover id={a.coverArt} size={GRID_COVER} eager={i < EAGER} />
            </a>
            <button className={s.cardPlay} aria-label={`Play ${a.name}`} onClick={() => play(a)}>
              <I.Play />
            </button>
            {listened.albums && (
              <ListenedToggle
                className={cx(s.cardListened, listened.isListened(a.id) && s.isListened)}
                pressed={listened.isListened(a.id)}
                label={a.name}
                onToggle={() => listened.toggle(a)}
              />
            )}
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

/** "[x] listened" / "[ ] listened": a toggle button, so its label stays the same in both states. */
export function ListenedToggle({ pressed, label, onToggle, className, short = true }: { pressed: boolean; label: string; onToggle: () => void; className?: string; short?: boolean }) {
  return (
    <button className={cx('link-button', className)} aria-pressed={pressed} aria-label={`Listened: ${label}`} title={pressed ? 'Listened. Click to unmark.' : 'Mark as listened'} onClick={onToggle}>
      {pressed ? '[x]' : '[ ]'}
      {short ? null : pressed ? ' listened' : ' mark as listened'}
    </button>
  )
}
