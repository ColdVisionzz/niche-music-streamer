import { useLayoutEffect, useRef } from 'react'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { cx, formatPlays } from '../lib/format'
import { useTrackPlays } from '../lib/playcounts'
import { Cover } from '../components/Cover'
import { Progress, Transport } from '../components/PlayerBar'
import { QueueList } from '../components/QueueList'
import { Visualizer } from '../components/Visualizer'
import s from '../components/Player.module.css'

export function NowPlayingView() {
  const p = usePlayer()
  const song = p.current
  const list = useRef<HTMLOListElement>(null)
  const plays = useTrackPlays()
  // On open, scroll the queue (not the page) so the current track is at the
  // top and "up next" is what you see first. Played tracks sit above it.
  useLayoutEffect(() => {
    const el = list.current
    const row = el?.children[p.index] as HTMLElement | undefined
    if (el && row) el.scrollTop = row.offsetTop
  }, [!song])
  if (!song)
    return (
      <div className={s.npEmpty}>
        <p>Nothing is playing.</p>
        <a className="btn" href={href('albums')}>
          Browse albums
        </a>
      </div>
    )

  const upNext = p.queue.length - p.index - 1
  return (
    <div className={s.np}>
      <Cover id={song.coverArt} albumId={song.albumId} size={560} full className={s.npArt} alt={`Cover of ${song.album}`} />
      <div className={s.npSide}>
        <div className={s.npText}>
          <p className="label">Now playing</p>
          <h1 className={s.npTitle}>{song.title}</h1>
          <p className={s.npBy}>
            {song.artistId ? <a href={href('artist', song.artistId)}>{song.artist}</a> : song.artist}
            <span className={s.faint}> — </span>
            <a href={href('album', song.albumId)}>
              <em>{song.album}</em>
            </a>
          </p>
          {plays?.(song) ? <p className={s.npPlays}>{formatPlays(plays(song))}</p> : null}
          <Progress className={s.npProgress} />
          <Transport />
        </div>
        <Visualizer />
      </div>
      <section className={s.queue} aria-label="Queue">
        <h2 className={cx('label', s.queueHead)}>
          Queue
          <span className={s.faint}>
            {p.index > 0 && `played ${p.index} · `}up next {upNext}
          </span>
        </h2>
        {upNext === 0 && <p className={s.faint}>The queue ends after this track.</p>}
        <QueueList listRef={list} />
      </section>
    </div>
  )
}
