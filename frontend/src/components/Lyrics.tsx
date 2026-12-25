import { useEffect, useRef, useState } from 'react'
import { SubsonicError, type Client, type Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { positionOf } from '../player/position'
import { activeLine, GAP, pickLyrics, type Lyrics as LyricsData } from '../lib/lrc'
import { cx } from '../lib/format'
import s from './Player.module.css'

// Per song id, for the session. Most songs have none, so "none" is kept too.
const cache = new Map<string, Promise<LyricsData | undefined>>()

function load(client: Client, id: string) {
  let p = cache.get(id)
  if (!p) {
    // The catch after the pick, so lyrics it can't read count as a failure too, not a rejection kept for good.
    p = client
      .getLyrics(id)
      .then((list) => pickLyrics(list, navigator.language.slice(0, 2)))
      .catch((e) => {
        // A server without the call means none; a network or rate-limit failure is worth a retry.
        if (!(e instanceof SubsonicError && e.kind === 'server')) cache.delete(id)
        return undefined
      })
    cache.set(id, p)
  }
  return p
}

/** The current song's lyrics, or undefined (none, or not loaded yet). Fetches the next song's too. */
export function useLyrics(song: Song | undefined, next: Song | undefined): LyricsData | undefined {
  const { client } = useApp()
  const [got, setGot] = useState<{ id: string; lyrics?: LyricsData }>()
  useEffect(() => {
    if (!song) return
    let live = true
    void load(client, song.id).then((lyrics) => {
      if (live) setGot({ id: song.id, lyrics })
      if (next) void load(client, next.id)
    })
    return () => {
      live = false
    }
  }, [client, song?.id, next?.id])
  return got && got.id === song?.id ? got.lyrics : undefined
}

const PAUSE_MS = 4000 // after the listener scrolls the box, it's left alone this long
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The synced line playing, -1 before the first and for plain lyrics. timeupdate comes about four
 * times a second, too coarse for a line; while playing, the element is read every frame (the state
 * only changes when the line does). Seeks while paused still show.
 */
export function useActiveLine(lyrics: LyricsData) {
  const { audio, playing, trackStart, waiting } = usePlayer()
  const [active, setActive] = useState(-1)
  useEffect(() => {
    if (!audio || !lyrics.synced) return
    let raf = 0
    // A gapless run puts several tracks on one timeline: the position is from this track's start.
    const update = () => setActive(activeLine(lyrics.lines, positionOf({ audio, trackStart, waiting }) * 1000))
    const tick = () => {
      update()
      raf = requestAnimationFrame(tick)
    }
    if (playing) tick()
    else update()
    const events = ['timeupdate', 'seeking', 'emptied']
    events.forEach((e) => audio.addEventListener(e, update))
    return () => {
      cancelAnimationFrame(raf)
      events.forEach((e) => audio.removeEventListener(e, update))
    }
  }, [audio, lyrics, playing, trackStart, waiting])
  return active
}

/** A synced line as a button that seeks to it; an instrumental gap reads out as one. */
export function LineButton({ line }: { line: LyricsData['lines'][number] }) {
  const { seek } = usePlayer()
  return (
    <button aria-label={line.text === GAP ? 'instrumental' : undefined} onClick={() => seek(line.start! / 1000)}>
      {line.text}
    </button>
  )
}

/**
 * Lyrics in their own scroll box. Synced lines follow the song: the line playing is
 * in the accent colour and kept a third of the way down; clicking a line seeks to it.
 */
export function Lyrics({ lyrics }: { lyrics: LyricsData }) {
  const box = useRef<HTMLOListElement>(null)
  const active = useActiveLine(lyrics)
  const pausedUntil = useRef(0)
  const scrolled = useRef(false)

  // Scrolls the box, never the page. Instantly the first time, so opening doesn't glide.
  useEffect(() => {
    const el = box.current
    if (!el || !lyrics.synced || performance.now() < pausedUntil.current) return
    const row = el.children[Math.max(0, active)] as HTMLElement | undefined
    if (!row) return
    const top = active < 0 ? 0 : row.offsetTop + row.offsetHeight / 2 - el.clientHeight / 3
    el.scrollTo({ top, behavior: scrolled.current && !reducedMotion() ? 'smooth' : 'auto' })
    scrolled.current = true
  }, [active, lyrics])

  // Only the listener's own scrolling pauses it; scrollTo fires scroll events too, so those can't.
  const pause = () => (pausedUntil.current = performance.now() + PAUSE_MS)
  return (
    <ol
      ref={box}
      className={s.lyrics}
      aria-label="Lyrics"
      tabIndex={lyrics.synced ? undefined : 0}
      onWheel={pause}
      onTouchMove={pause}
      onPointerDown={(e) => e.target === e.currentTarget && pause()}
      onKeyDown={(e) => ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key) && pause()}
    >
      {lyrics.lines.map((line, i) => (
        <li key={i} className={cx(line.text === GAP && s.lyricGap, i === active && s.lyricNow, i < active && s.lyricPast)} aria-current={i === active || undefined}>
          {line.start === undefined ? line.text : <LineButton line={line} />}
        </li>
      ))}
    </ol>
  )
}
