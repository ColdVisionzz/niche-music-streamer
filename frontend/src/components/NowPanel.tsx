import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { usePlaybackTime, usePlayer } from '../player/PlayerContext'
import { nextIndex } from '../player/schedule'
import { cx, formatPlays, formatTime } from '../lib/format'
import type { TrackStat } from '../lib/playcounts'
import type { Song } from '../api/subsonic'
import { Lyrics, useLyrics } from './Lyrics'
import { openLyrics } from './LyricsFull'
import { QueueList } from './QueueList'
import { RadioTag } from './Radio'
import { NoteList } from './Notes'
import { TogetherTag } from './Together'
import { useNotes } from '../lib/notes'
import * as I from './Icons'
import s from './Player.module.css'

/** Four corners: full screen. */
const Expand = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
  </svg>
)

/**
 * The queue / lyrics panel under the playing track: on Now Playing, and in the wide
 * screen's side panel. `className` sizes it for its place.
 */
export function NowPanel({ className }: { className?: string }) {
  const p = usePlayer()
  const song = p.current
  const list = useRef<HTMLOListElement>(null)
  const lyrics = useLyrics(song, p.queue[p.index + 1])
  const [tab, setTab] = useState(() => localStorage.getItem('niche.npTab') ?? 'lyrics')
  // The notes are a look aside: the next visit opens on the queue or the lyrics again.
  const [notesOpen, setNotesOpen] = useState(false)
  const notes = useNotes(song?.id)
  const showLyrics = !!lyrics && tab === 'lyrics' && !notesOpen
  const shown = notesOpen ? 'notes' : showLyrics ? 'lyrics' : 'queue'
  // On open, on each new track, and on going back from the lyrics, scroll the queue (not the
  // page) so the current track is at the top and "up next" is what you see first. Played tracks
  // sit above it. A reorder keeps the track, so a drag isn't yanked.
  useLayoutEffect(() => {
    const el = list.current
    const row = el?.querySelector<HTMLElement>(`:scope > [data-i="${p.index}"]`)
    // From its "now playing" label, the row before it that isn't a track.
    const label = row?.previousElementSibling as HTMLElement | null | undefined
    if (el && row) el.scrollTop = (label && !label.dataset.i ? label : row).offsetTop
  }, [song?.id, shown])
  if (!song) return null

  // After this track, as the player sees it: repeat-all loops, repeat-one plays it again.
  const after = nextIndex(p.queue.length, p.index, p.repeat, true)
  return (
    <section className={cx(s.queue, className)} aria-label={shown}>
      <TogetherTag />
      <RadioTag />
      <QueueProgress
        meta={shown === 'queue'}
        tabs={
          <>
            <span className={s.tabs} role="group" aria-label="Show">
              {(lyrics ? ['queue', 'lyrics', 'notes'] : ['queue', 'notes']).map((t) => (
                <button
                  key={t}
                  className="chip"
                  aria-pressed={t === shown}
                  onClick={() => {
                    setNotesOpen(t === 'notes')
                    if (t === 'notes') return
                    localStorage.setItem('niche.npTab', t)
                    setTab(t)
                  }}
                >
                  {t === 'queue' ? <I.Queue /> : t === 'lyrics' ? <I.Lyrics /> : <I.Note />}
                  {t === 'notes' && notes.length ? `notes ${notes.length}` : t}
                </button>
              ))}
            </span>
            {lyrics && (
              <button className="icon-button" aria-haspopup="dialog" aria-label="Full screen lyrics" title="full screen" onClick={openLyrics}>
                <Expand />
              </button>
            )}
          </>
        }
      />
      {showLyrics && <Lyrics key={song.id} lyrics={lyrics} />}
      {notesOpen && <NoteList song={song} />}
      <div className={s.queueBox} hidden={shown !== 'queue'}>
        {after === null ? (
          <p className={s.queueNote}>the queue ends after this track.</p>
        ) : after === p.index ? (
          <p className={s.queueNote}>this track repeats.</p>
        ) : (
          after === 0 && <p className={s.queueNote}>after this track, the queue plays again from the top.</p>
        )}
        <QueueList listRef={list} />
      </div>
    </section>
  )
}

/** Format and bitrate, your plays of the track, and your first play of it. Nothing while none is known. */
export function Facts({ song, stat }: { song: Song; stat: TrackStat | undefined }) {
  const facts = [
    [song.suffix, song.bitRate && `${song.bitRate} kbps`].filter(Boolean).join(' '),
    formatPlays(stat?.plays),
    stat?.first && `first played ${new Date(stat.first * 1000).toLocaleDateString('sv-SE')}`,
  ].filter(Boolean)
  // Each fact in one piece: a line breaks between them, never inside one.
  return facts.length ? <p className={cx('dots', s.npPlays)}>{facts.map((f, i) => <span key={i}>{f}</span>)}</p> : null
}

/**
 * What the panel shows (`tabs`), track N of M, time through the whole queue, and a bar for it; the counts show on the queue tab only (`meta`). Its own
 * component: it re-renders on every timeupdate.
 */
function QueueProgress({ tabs, meta }: { tabs: ReactNode; meta: boolean }) {
  const { queue, index } = usePlayer()
  const { position } = usePlaybackTime()
  const sum = (songs: typeof queue) => songs.reduce((t, x) => t + (x.duration || 0), 0)
  const total = sum(queue)
  const elapsed = Math.min(total, sum(queue.slice(0, index)) + position)
  return (
    <>
      <div className={s.queueHead}>
        <div className={s.queueTitle}>{tabs}</div>
        {meta && (
          <p className={cx('dots', s.queueMeta)}>
            <span>
              track {index + 1} of {queue.length}
            </span>
            <span>
              {formatTime(elapsed)} / {formatTime(total)}
            </span>
            <span>{formatTime(total - elapsed)} left</span>
          </p>
        )}
      </div>
      <div className={s.queueBar} aria-hidden>
        <div style={{ transform: `scaleX(${total ? elapsed / total : 0})` }} />
      </div>
    </>
  )
}
