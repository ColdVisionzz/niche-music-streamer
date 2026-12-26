// A stretch of the song over and over, and the speed (lib/loop.ts): `[` and `]` or `>loop`, and
// `>speed`. The keeper runs them against the player, mounted once in App.tsx.
import { useEffect } from 'react'
import { usePlaybackTime, usePlayer, type Player } from '../player/PlayerContext'
import { positionOf } from '../player/position'
import { commands } from '../lib/commands'
import { formatTime } from '../lib/format'
import { getLoop, makeLoop, parseLoop, parseSpeed, resetLoop, setLoop, setSpeed, useLoop, wraps } from '../lib/loop'
import { useTogether } from './Together'
import * as I from './Icons'
import n from './Notes.module.css'
import s from './Player.module.css'

/** `[` starts one where the song is; `]` ends it there, and a second `]` lets go of it. */
export function loopKey(key: '[' | ']', p: Player) {
  const song = p.current
  if (!song) return
  const at = positionOf(p)
  const now = getLoop()
  if (key === '[') return setLoop({ songId: song.id, a: at, b: null })
  if (now?.b != null) return setLoop(null)
  const made = makeLoop(song.id, now?.a ?? 0, at, song.duration)
  if (typeof made !== 'string') setLoop(made)
}

commands.push(
  {
    id: 'loop',
    title: 'loop',
    args: '<1:10 1:40|off>',
    keywords: ['repeat', 'section', 'practice', 'a-b'],
    run: ({ player: p }, arg) => {
      const x = parseLoop(arg)
      const song = p.current
      if (x === 'off') return setLoop(null)
      if (!song) return 'nothing is playing'
      if (!x) return 'loop takes a start and an end, like 1:10 1:40, or off'
      const made = makeLoop(song.id, ...x, song.duration)
      if (typeof made === 'string') return made
      setLoop(made)
      const at = positionOf(p)
      if (at < made.a || at > made.b!) p.seek(made.a)
    },
  },
  {
    id: 'speed',
    title: 'speed',
    args: '<0.5–2|0.8 tape|normal>',
    keywords: ['tempo', 'slow', 'faster', 'slowed', 'rate'],
    run: (_, arg) => {
      const x = parseSpeed(arg)
      if (!x) return 'speed takes a number from 0.5 to 2; with “tape” behind it the pitch goes along'
      setSpeed(x)
    },
  },
)

export function LoopKeeper() {
  const p = usePlayer()
  const { audio, current, playing, trackStart, waiting, seek } = p
  const { loop, speed } = useLoop()
  // In a room everyone is at the same place in the song: at the song's own speed.
  const together = useTogether()
  const rate = together ? 1 : speed.rate

  useEffect(() => resetLoop, [])
  useEffect(() => {
    if (!audio) return
    // A new src goes back to the default.
    audio.defaultPlaybackRate = audio.playbackRate = rate
    audio.preservesPitch = !speed.tape
  }, [audio, rate, speed.tape])

  const id = current?.id
  useEffect(() => {
    if (getLoop() && getLoop()!.songId !== id) setLoop(null)
  }, [id])
  useEffect(() => {
    if (!audio || !loop || loop.b === null || loop.songId !== id || !playing) return
    let raf = 0
    const check = () => {
      if (wraps(loop, positionOf({ audio, trackStart, waiting }))) seek(loop.a)
    }
    const tick = () => {
      check()
      raf = requestAnimationFrame(tick)
    }
    tick()
    // No frames in a tab out of sight.
    audio.addEventListener('timeupdate', check)
    return () => {
      cancelAnimationFrame(raf)
      audio.removeEventListener('timeupdate', check)
    }
  }, [audio, loop, id, playing, trackStart, waiting, seek])
  return null
}

/** The stretch, over the seek bar. */
export function LoopBand() {
  const { current } = usePlayer()
  const { loop } = useLoop()
  const { duration } = usePlaybackTime()
  if (!loop || !duration || loop.songId !== current?.id) return null
  const pct = (t: number) => `${Math.min(100, (t / duration) * 100)}%`
  return (
    <span className={n.ticks} aria-hidden="true">
      <span className={s.loopBand} style={{ left: pct(loop.a), right: loop.b === null ? undefined : `calc(100% - ${pct(loop.b)})` }} />
    </span>
  )
}

/** What is on, in the bar beside the sleep timer; a click puts both back. */
export function LoopPill() {
  const { loop, speed } = useLoop()
  const together = useTogether()
  const parts = [loop && (loop.b === null ? `${formatTime(loop.a)}–` : `${formatTime(loop.a)}–${formatTime(loop.b)}`), speed.rate !== 1 && !together && `${speed.rate}×${speed.tape ? ' tape' : ''}`].filter(Boolean)
  if (!parts.length) return null
  const what = parts.join(' · ')
  return (
    <button className={s.sleep} data-loop aria-label={loop?.b === null ? `Loop from ${what}, ] ends it: cancel` : `${loop ? 'Loop' : 'Speed'} ${what}: back to normal`} title={loop?.b === null ? '] ends the loop here' : 'back to normal'} onClick={resetLoop}>
      <I.Repeat />
      {what}
    </button>
  )
}
