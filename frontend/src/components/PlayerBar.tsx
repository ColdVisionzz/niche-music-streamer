import { useEffect, useRef, type ReactNode } from 'react'
import type { Song } from '../api/subsonic'
import { usePlaybackTime, usePlayer, type Player } from '../player/PlayerContext'
import { nextIndex } from '../player/schedule'
import { href, toggleNowPlaying, useRoute } from '../lib/router'
import { cx, formatTime, tabTitle } from '../lib/format'
import { toggleMute } from '../lib/commands'
import { cancelSleep, useSleep, useSleepTimer } from '../lib/sleep'
import { useLongPress } from '../lib/useLongPress'
import { useSwipe, type Dir } from '../lib/useSwipe'
import { useApp } from '../AppContext'
import { CreditLine } from './Credit'
import { Cover } from './Cover'
import { toggleQueue, usePanelOpen, useWide } from './SidePanel'
import { HeartButton } from './TrackList'
import { canMini, MiniPlayer, toggleMini, useMiniOpen } from './MiniPlayer'
import { useLyrics } from './Lyrics'
import { openLyrics } from './LyricsFull'
import { SoundButton } from './Sound'
import { LoopBand, LoopPill } from './Loop'
import { NotePassing, NoteTicks } from './Notes'
import { TogetherButton } from './Together'
import * as I from './Icons'
import s from './Player.module.css'

export function PlayerBar() {
  const p = usePlayer()
  const route = useRoute()
  const onNow = route[0] === 'now'
  // On a wide screen the queue button opens the side panel instead.
  const side = useWide() && !onNow
  const panel = usePanelOpen()
  const mini = useMiniOpen()
  useTabTitle(p.current, p.playing)
  const text = useRef<HTMLSpanElement>(null)
  const swipe = useSwipe({ x: { el: () => text.current, ...skipSwipe(p) } })
  // Right-click or a held touch anywhere but on a control: the track's menu.
  const { openActions } = useApp()
  const press = useLongPress((el) => !!p.current && !el.closest('button, input') && (openActions([p.current], p.current.title), true))
  if (!p.current) return null
  const song = p.current

  // The whole bar opens (or closes) Now Playing; its own controls keep their clicks. The
  // cover-and-title link is the keyboard way in. On a phone a swipe skips.
  return (
    <div
      ref={swipe}
      {...press}
      className={s.bar}
      role="region"
      aria-label="Player"
      data-now={onNow || undefined}
      onClick={(e) => {
        if (!(e.target as Element).closest('a, button, input')) toggleNowPlaying(onNow)
      }}
    >
      <div className={s.left}>
        <a
          className={s.nowInfo}
          href={href('now')}
          aria-label={`${onNow ? 'Close' : 'Open'} now playing: ${song.title}, from ${song.album} by ${song.artist}`}
          aria-current={onNow ? 'page' : undefined}
          onClick={(e) => {
            e.preventDefault()
            toggleNowPlaying(onNow)
          }}
        >
          <Cover id={song.coverArt} albumId={song.albumId} size={48} className={s.barArt} />
          <span className={s.barText}>
            <span className={s.barSlide} ref={text}>
              <span className={s.barTitle}>{song.title}</span>
              <span className={s.barBy}>
                <span className={s.barAlbum}>{song.album}</span>
                <span className={s.barArtist}>
                  <CreditLine of={song} />
                </span>
              </span>
            </span>
          </span>
        </a>
        <HeartButton song={song} />
        <LoopPill />
      </div>

      <div className={s.center}>
        <Transport compact />
        <Progress className={s.barProgress} />
      </div>

      <div className={s.right}>
        <SleepTimer />
        <LyricsButton />
        <SoundButton />
        <TogetherButton />
        <VolumeControl />
        <button
          className={cx('icon-button', (onNow || (side && panel)) && 'is-on')}
          aria-label={side ? 'Side panel' : onNow ? 'Close queue' : 'Show queue'}
          // Off the side panel the label says what it does; pressed would say it twice.
          aria-pressed={side ? panel : undefined}
          title="queue"
          aria-keyshortcuts="\"
          onClick={() => toggleQueue(onNow)}
        >
          <I.Queue />
        </button>
        {canMini && (
          <button className={cx('icon-button', mini && 'is-on')} aria-label="Mini player" title="mini player" aria-pressed={mini} onClick={() => void toggleMini()}>
            <I.Mini />
          </button>
        )}
      </div>
      {/* Now Playing has it on the cover. */}
      {!onNow && <NotePassing />}
      <MiniProgress />
      <MiniPlayer />
    </div>
  )
}

/** A swipe left is Next, right is Previous; left rubber-bands at the end of the queue. */
export const skipSwipe = (p: Player) => ({
  can: (dir: Dir) => dir > 0 || nextIndex(p.queue.length, p.index, p.repeat, false) !== null,
  go: (dir: Dir) => (dir < 0 ? p.next() : p.previous()),
})

const APP_NAME = document.title
/** The tab names the track, and goes back to the app's name with nothing loaded or on sign-out. */
function useTabTitle(song: Song | undefined, playing: boolean) {
  useEffect(() => {
    document.title = tabTitle(song, playing, APP_NAME)
    return () => void (document.title = APP_NAME)
  }, [song, playing])
}

/** The sleep timer's countdown while a timer runs, first in the bar's right cluster, on a
 * phone a tab on its top edge; a click cancels it. Without one, on a wide screen, the moon opens
 * the track's sheet at its presets; a phone has ⋯ on Now Playing. */
function SleepTimer() {
  const p = usePlayer()
  const left = useSleepTimer(p)
  const timer = useSleep()
  const { openActions } = useApp()
  if (left === null || !timer)
    return (
      p.current && (
        <button className="icon-button" aria-label="Sleep timer" title="sleep timer" aria-haspopup="dialog" onClick={() => openActions([p.current!], p.current!.title)}>
          <I.Moon />
        </button>
      )
    )
  const what = 'at' in timer ? formatTime(left) : `end of ${timer.end}`
  return (
    <button className={s.sleep} title={'at' in timer ? 'sleep timer: cancel' : `sleep at the ${what}: cancel`} aria-label={`Sleep timer, ${'at' in timer ? `${what} left` : what}: cancel`} onClick={cancelSleep}>
      <I.Moon />
      <span className={'at' in timer ? undefined : s.sleepEnd}>{what}</span>
    </button>
  )
}

/** Full screen lyrics, when the track has them. */
function LyricsButton() {
  const p = usePlayer()
  const lyrics = useLyrics(p.current, p.queue[p.index + 1])
  return (
    lyrics && (
      <button className="icon-button" aria-label="Full screen lyrics" title="lyrics" aria-haspopup="dialog" onClick={openLyrics}>
        <I.Lyrics />
      </button>
    )
  )
}

export function Transport({ compact }: { compact?: boolean }) {
  const p = usePlayer()
  return (
    <div className={cx(s.transport, compact && s.compact)}>
      <button className={cx('icon-button', s.secondary, p.shuffle && 'is-on')} aria-label="Shuffle" aria-pressed={p.shuffle} onClick={p.toggleShuffle}>
        <I.Shuffle />
      </button>
      <button className="icon-button" aria-label="Previous" onClick={p.previous}>
        <I.Prev />
      </button>
      <button className={cx(s.play, p.buffering && s.buffering)} aria-label={p.playing ? 'Pause' : 'Play'} onClick={p.toggle}>
        {p.playing ? <I.Pause /> : <I.Play />}
      </button>
      <button className="icon-button" aria-label="Next" onClick={p.next}>
        <I.Next />
      </button>
      <button
        className={cx('icon-button', s.secondary, p.repeat !== 'off' && 'is-on')}
        aria-label={`Repeat: ${p.repeat}`}
        onClick={p.cycleRepeat}
      >
        <I.Repeat one={p.repeat === 'one'} />
      </button>
    </div>
  )
}

/** `children` go between the times. */
export function Progress({ className, children }: { className?: string; children?: ReactNode }) {
  const p = usePlayer()
  const { position, duration } = usePlaybackTime()
  const pct = duration ? (position / duration) * 100 : 0
  return (
    <div className={cx(s.progress, className)}>
      <span className={s.time}>{formatTime(position)}</span>
      <input
        type="range"
        className="slider"
        min={0}
        max={duration || 1}
        step={0.1}
        value={Math.min(position, duration || 1)}
        style={{ ['--pct' as string]: `${pct}%` }}
        aria-label="Seek"
        aria-valuetext={`${formatTime(position)} of ${formatTime(duration)}`}
        onChange={(e) => p.seek(Number(e.target.value))}
        onKeyDown={(e) => {
          // Its own step is a tenth of a second.
          const by = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key]
          if (!by || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return
          e.preventDefault()
          p.seekBy(by)
        }}
      />
      <LoopBand />
      <NoteTicks />
      {children}
      <span className={s.time}>{formatTime(duration)}</span>
    </div>
  )
}

// Thin progress line shown on phones, where the full seek bar is hidden.
function MiniProgress() {
  const { position, duration } = usePlaybackTime()
  return <div className={s.mini} style={{ transform: `scaleX(${duration ? position / duration : 0})` }} />
}

function VolumeControl() {
  const p = usePlayer()
  return (
    <div className={s.volume}>
      <button className="icon-button" aria-label={p.volume ? 'Mute' : 'Unmute'} onClick={() => toggleMute(p)}>
        <I.Volume muted={!p.volume} />
      </button>
      <input
        type="range"
        className="slider"
        min={0}
        max={1}
        step={0.01}
        value={p.volume}
        style={{ ['--pct' as string]: `${p.volume * 100}%` }}
        aria-label="Volume"
        aria-valuetext={`${Math.round(p.volume * 100)}%`}
        onChange={(e) => p.setVolume(Number(e.target.value))}
      />
    </div>
  )
}
