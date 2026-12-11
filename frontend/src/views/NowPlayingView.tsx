import { useRef } from 'react'
import { usePlayer } from '../player/PlayerContext'
import { useApp } from '../AppContext'
import { href, toggleNowPlaying } from '../lib/router'
import { useSwipe } from '../lib/useSwipe'
import { useTrackStats } from '../lib/playcounts'
import { Cover } from '../components/Cover'
import { Progress, Transport, skipSwipe } from '../components/PlayerBar'
import { Facts, NowPanel } from '../components/NowPanel'
import { HeartButton } from '../components/TrackList'
import { Visualizer } from '../components/Visualizer'
import * as I from '../components/Icons'
import { Resume } from '../components/Resume'
import s from '../components/Player.module.css'

export function NowPlayingView() {
  const p = usePlayer()
  const song = p.current
  const stats = useTrackStats()
  const { openActions } = useApp()
  // On a phone the cover swipes sideways to skip and down to close.
  const view = useRef<HTMLDivElement>(null)
  const slide = useRef<HTMLDivElement>(null) // not Cover's own element: it fades itself in on load
  const swipe = useSwipe({
    x: { el: () => slide.current, ...skipSwipe(p) },
    down: { el: () => view.current, go: () => toggleNowPlaying(true) },
  })
  if (!song)
    return (
      <div className={s.npEmpty}>
        <p>nothing is playing.</p>
        <Resume />
        <a className="btn" href={href('albums')}>
          browse albums
        </a>
      </div>
    )

  return (
    <div className={s.np} ref={view}>
      <div className={s.npArt} ref={swipe}>
        <div ref={slide}>
          <Cover id={song.coverArt} albumId={song.albumId} size={560} alt={`Cover of ${song.album}`} />
        </div>
      </div>
      <div className={s.npSide}>
        <div className={s.npText}>
          <p className="label">Now playing</p>
          <div className={s.npHead}>
            <h1 className={s.npTitle}>{song.title}</h1>
            <HeartButton song={song} />
            {/* The track's sheet, with the sleep presets. */}
            <button className="icon-button" aria-label={`More actions for ${song.title}`} aria-haspopup="dialog" onClick={() => openActions([song], song.title)}>
              <I.More />
            </button>
          </div>
          <p className={s.npBy}>
            {song.artistId ? <a href={href('artist', song.artistId)}>{song.artist}</a> : song.artist}
            <span className={s.faint}> — </span>
            <a href={href('album', song.albumId)}>
              <em>{song.album}</em>
            </a>
          </p>
          <Facts song={song} stat={stats?.(song)} />
          <Progress className={s.npProgress} />
          <Transport />
          <Visualizer />
        </div>
      </div>
      <NowPanel />
    </div>
  )
}
