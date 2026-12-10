import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { usePlaybackTime, usePlayer } from '../player/PlayerContext'
import { href, toggleNowPlaying } from '../lib/router'
import { useSwipe } from '../lib/useSwipe'
import { cx, formatPlays, formatTime } from '../lib/format'
import { useTrackStats, type TrackStat } from '../lib/playcounts'
import type { Song } from '../api/subsonic'
import { Cover } from '../components/Cover'
import { Progress, Transport, skipSwipe } from '../components/PlayerBar'
import { Lyrics, useLyrics } from '../components/Lyrics'
import { QueueList } from '../components/QueueList'
import { HeartButton } from '../components/TrackList'
import { Visualizer } from '../components/Visualizer'
import { RadioTag } from '../components/Radio'
import s from '../components/Player.module.css'
import l from '../components/Library.module.css'

export function NowPlayingView() {
  const p = usePlayer()
  const song = p.current
  const list = useRef<HTMLOListElement>(null)
  const stats = useTrackStats()
  const lyrics = useLyrics(song, p.queue[p.index + 1])
  const [tab, setTab] = useState(() => localStorage.getItem('niche.npTab') ?? 'lyrics')
  const showLyrics = !!lyrics && tab === 'lyrics'
  // On a phone the cover swipes sideways to skip and down to close.
  const view = useRef<HTMLDivElement>(null)
  const slide = useRef<HTMLDivElement>(null) // not Cover's own element: it fades itself in on load
  const swipe = useSwipe({
    x: { el: () => slide.current, ...skipSwipe(p) },
    down: { el: () => view.current, go: () => toggleNowPlaying(true) },
  })
  // On open, and on going back from the lyrics, scroll the queue (not the page) so the current
  // track is at the top and "up next" is what you see first. Played tracks sit above it.
  useLayoutEffect(() => {
    const el = list.current
    const row = el?.children[p.index] as HTMLElement | undefined
    if (el && row) el.scrollTop = row.offsetTop
  }, [!song, showLyrics])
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
      <section className={s.queue} aria-label={showLyrics ? 'Lyrics' : 'Queue'}>
        <RadioTag />
        <QueueProgress
          tabs={
            lyrics && (
              <span className={l.segmented} role="group" aria-label="Show">
                {['queue', 'lyrics'].map((t) => (
                  <button
                    key={t}
                    aria-pressed={(t === 'lyrics') === showLyrics}
                    onClick={() => {
                      localStorage.setItem('niche.npTab', t)
                      setTab(t)
                    }}
                  >
                    {t}
                  </button>
                ))}
              </span>
            )
          }
        />
        {showLyrics && <Lyrics key={song.id} lyrics={lyrics} />}
        <div className={s.queueBox} hidden={showLyrics}>
          {upNext === 0 && <p className={s.faint}>The queue ends after this track.</p>}
          <QueueList listRef={list} />
        </div>
      </section>
    </div>
  )
}

/** Format and bitrate, your plays of the track, and your first play of it. Nothing while none is known. */
function Facts({ song, stat }: { song: Song; stat: TrackStat | undefined }) {
  const facts = [
    [song.suffix, song.bitRate && `${song.bitRate} kbps`].filter(Boolean).join(' '),
    formatPlays(stat?.plays),
    stat?.first && `first played ${new Date(stat.first * 1000).toLocaleDateString('sv-SE')}`,
  ].filter(Boolean)
  // Each fact in one piece: a line breaks between them, never inside one.
  return facts.length ? <p className={s.npPlays}>{facts.map((f, i) => <span key={i}>{i < facts.length - 1 ? `${f} ·` : f}</span>)}</p> : null
}

/**
 * Track N of M, time through the whole queue, and a bar for it; `tabs` takes the place of the
 * label when there are lyrics. Its own component: it re-renders on every timeupdate.
 */
function QueueProgress({ tabs }: { tabs?: ReactNode }) {
  const { queue, index } = usePlayer()
  const { position } = usePlaybackTime()
  const sum = (songs: typeof queue) => songs.reduce((t, x) => t + (x.duration || 0), 0)
  const total = sum(queue)
  const elapsed = Math.min(total, sum(queue.slice(0, index)) + position)
  return (
    <>
      <h2 className={cx('label', s.queueHead)}>
        {tabs || 'Queue'}
        <span className={s.faint}>
          track {index + 1} of {queue.length} · {formatTime(elapsed)} / {formatTime(total)} · {formatTime(total - elapsed)} left
        </span>
      </h2>
      <div className={s.queueBar} aria-hidden>
        <div style={{ transform: `scaleX(${total ? elapsed / total : 0})` }} />
      </div>
    </>
  )
}
