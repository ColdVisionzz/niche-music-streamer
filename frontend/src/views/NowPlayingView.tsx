import { useRef } from 'react'
import { usePlayer } from '../player/PlayerContext'
import { useApp } from '../AppContext'
import { href, toggleNowPlaying } from '../lib/router'
import { useLongPress } from '../lib/useLongPress'
import { useSwipe } from '../lib/useSwipe'
import { cx } from '../lib/format'
import { useTrackStats } from '../lib/playcounts'
import { Cover } from '../components/Cover'
import { Progress, Transport, skipSwipe } from '../components/PlayerBar'
import { Facts, NowPanel } from '../components/NowPanel'
import { LoopPill } from '../components/Loop'
import { NotePassing } from '../components/Notes'
import { HeartButton } from '../components/TrackList'
import { Visualizer } from '../components/Visualizer'
import * as I from '../components/Icons'
import { useRadio } from '../components/Radio'
import n from '../components/Notes.module.css'
import s from '../components/Player.module.css'

export function NowPlayingView() {
  const p = usePlayer()
  const song = p.current
  const stats = useTrackStats()
  const { openActions } = useApp()
  const radio = useRadio()
  // On a phone the cover swipes sideways to skip and down to close.
  const view = useRef<HTMLDivElement>(null)
  const slide = useRef<HTMLDivElement>(null) // not Cover's own element: it fades itself in on load
  const swipe = useSwipe({
    x: { el: () => slide.current, ...skipSwipe(p) },
    down: { el: () => view.current, go: () => toggleNowPlaying(true) },
  })
  // Right-click or a held touch on the cover: the track's menu.
  const press = useLongPress(() => !!song && (openActions([song], song.title), true))
  if (!song)
    return (
      <div className={s.npEmpty}>
        <span className={s.npEmptyIcon} aria-hidden>
          <I.Disc />
        </span>
        <h1 className="section-title">nothing is playing</h1>
        <p className={s.faint}>pick an album to start.</p>
        <a className="btn btn-primary" href={href('albums')}>
          <I.Albums /> browse albums
        </a>
      </div>
    )

  // On a wide screen the view fills the window: the cover as large as the height allows with the
  // spectrum under it, and the track over the queue or lyrics beside them; the player bar has the
  // controls. On a narrow one: cover, track, controls, spectrum, then the queue or lyrics.
  return (
    <div className={s.np} ref={view}>
      <div className={s.npHero}>
        <div className={s.npTop}>
          <button className="icon-button" aria-label="Close now playing" onClick={() => toggleNowPlaying(true)}>
            <I.Down />
          </button>
          <p className={s.npContext}>
            <span className="label">playing from</span>
            {radio ? (
              <span>radio · {radio.seed.name}</span>
            ) : (
              <a href={href('album', song.albumId)}>{song.album}</a>
            )}
          </p>
          {/* The track's sheet, with the sleep presets. */}
          <button className="icon-button" aria-label={`More actions for ${song.title}`} aria-haspopup="dialog" onClick={() => openActions([song], song.title)}>
            <I.More />
          </button>
        </div>
        <div className={s.npArt} ref={swipe} {...press}>
          <div ref={slide}>
            <Cover id={song.coverArt} albumId={song.albumId} size={560} alt={`Cover of ${song.album}`} />
          </div>
          <NotePassing className={n.onCover} />
        </div>
        <div className={s.npHead}>
          <div className={s.npText}>
            <h1 className={s.npTitle}>{song.title}</h1>
            <p className={s.npAlbum}>
              <a href={href('album', song.albumId)}>{song.album}</a>
              {song.year ? <span className={s.npYear}>{song.year}</span> : null}
            </p>
            <p className={s.npBy}>{song.artistId ? <a href={href('artist', song.artistId)}>{song.artist}</a> : song.artist}</p>
          </div>
          <HeartButton song={song} />
          <button className={cx('icon-button', s.npMore)} aria-label={`More actions for ${song.title}`} aria-haspopup="dialog" onClick={() => openActions([song], song.title)}>
            <I.More />
          </button>
        </div>
        <Facts song={song} stat={stats?.(song)} />
        <Progress className={s.npProgress}>
          <LoopPill />
        </Progress>
        <Transport />
      </div>
      <Visualizer />
      <NowPanel className={s.npPanel} />
    </div>
  )
}
