import { useLayoutEffect, useRef } from 'react'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { cx, formatPlays, formatTime } from '../lib/format'
import { useTrackPlays } from '../lib/playcounts'
import { Cover } from '../components/Cover'
import { Progress, Transport } from '../components/PlayerBar'
import { Bars } from '../components/TrackList'
import { Visualizer } from '../components/Visualizer'
import * as I from '../components/Icons'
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
      <Cover id={song.coverArt} size={560} className={s.npArt} alt={`Cover of ${song.album}`} />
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

        <section className={s.queue} aria-label="Queue">
          <h2 className={cx('label', s.queueHead)}>
            Queue
            <span className={s.faint}>
              {p.index > 0 && `played ${p.index} · `}up next {upNext}
            </span>
          </h2>
          {upNext === 0 && <p className={s.faint}>The queue ends after this track.</p>}
          <ol className={s.queueList} ref={list}>
            {p.queue.map((q, i) => (
              <li key={`${q.id}-${i}`} className={cx(s.queueItem, i === p.index && s.queueCurrent, i < p.index && s.queuePlayed)}>
                <button className={s.queueMain} onClick={() => (i === p.index ? p.toggle() : p.playAt(i))}>
                  <Cover id={q.coverArt} size={40} className={s.queueArt} />
                  <span className={s.queueText}>
                    <span>{q.title}</span>
                    <span className={s.faint}>{q.artist}</span>
                  </span>
                  <span className={s.queuePlays}>{formatPlays(plays?.(q))}</span>
                  <span className={s.time}>{i === p.index && p.playing ? <Bars /> : formatTime(q.duration)}</span>
                </button>
                {i !== p.index && (
                  <button className="icon-button" aria-label={`Remove ${q.title} from queue`} onClick={() => p.removeAt(i)}>
                    <I.Close />
                  </button>
                )}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}
