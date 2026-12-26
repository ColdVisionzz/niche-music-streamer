// The sleep timer: pause after some minutes, or at the end of the track or album.
// The last FADE seconds fade the volume out; after the pause the volume from before the fade is
// put back, so the next morning doesn't start at 0 %.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import type { Player } from '../player/PlayerContext'
import { positionOf } from '../player/position'

/** A time to stop at (ms since the epoch), or the end of a song or album (its id). */
export type Sleep = { at: number } | { end: 'track' | 'album'; id: string }

export const FADE = 15

let state: Sleep | null = null
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function set(next: Sleep | null) {
  state = next
  subscribers.forEach((cb) => cb())
}

export const startSleep = (s: Sleep) => set(s)
export const cancelSleep = () => set(null)
export const getSleep = () => state
export const useSleep = () => useSyncExternalStore(subscribe, getSleep)

/**
 * Seconds until the timer pauses playback; 0 means now. Infinity while it can't tell: an album
 * timer before the album's last track in the queue. `left` is what remains of the current track.
 */
export function sleepLeft(s: Sleep, now: number, t: { song?: Song; next?: Song; left: number }): number {
  if ('at' in s) return Math.max(0, (s.at - now) / 1000)
  if (!t.song) return 0
  // The track or album changed away: a gap the timer missed (a seek past the end, a skip).
  if (s.end === 'track') return t.song.id === s.id ? t.left : 0
  if (t.song.albumId !== s.id) return 0
  return t.next?.albumId === s.id ? Infinity : t.left
}

/** The volume before the fade, and the last value the fade set (NaN once the user took over). */
type Fade = { base: number; set: number }

/** One tick of the fade, `left` seconds before the pause: its next state, and a volume to set. */
export function fadeStep(f: Fade | null, left: number, volume: number, playing: boolean): { fade: Fade | null; volume?: number } {
  // Touching the volume during the fade ends the fade; the timer still pauses at the end.
  if (f && Math.abs(volume - f.set) > 0.011) return { fade: { base: volume, set: NaN } }
  // A seek back out of the fade puts the volume back; it fades again on the way in.
  if (f && left >= FADE) return { fade: null, volume: Number.isNaN(f.set) ? undefined : f.base }
  if (left < FADE && playing && (!f || !Number.isNaN(f.set))) {
    const base = f ? f.base : volume
    const v = Math.round(base * (left / FADE) * 100) / 100
    return { fade: { base, set: v }, volume: v }
  }
  return { fade: f }
}

/** Pause this close to the end of a track, before the next one starts. */
const EDGE = 0.4

/**
 * An album timer that finds another album playing: whether its album played out on its own
 * (pause) rather than the listener choosing other music (cancel). `last` is the previous tick:
 * its seconds left (finite on the album's final track), queue index and song. Decided by the
 * queue, not the time: a phone throttles the ticks to seconds apart.
 */
export const playedOut = (last: { left: number; index: number; id?: string }, queue: Song[], index: number) =>
  Number.isFinite(last.left) && index === last.index + 1 && queue[last.index]?.id === last.id

/** The same for a queue that repeats: from the album's last song (seconds from its end by the last tick) back to the first. */
export const wrapped = (last: { left: number; index: number; id?: string }, queue: Song[], index: number) =>
  last.left < 90 && index === 0 && last.index > 0 && last.index === queue.length - 1 && queue[last.index]?.id === last.id

/**
 * Runs the timer against the player and returns the whole seconds left (Infinity while unknown),
 * or null with no timer. Mount it once, where a track is loaded.
 */
export function useSleepTimer(p: Player): number | null {
  const sleep = useSleep()
  const { notify } = useApp()
  const [left, setLeft] = useState<number | null>(null)
  const latest = useRef(p)
  latest.current = p
  const fade = useRef<Fade | null>(null)

  useEffect(() => {
    if (!sleep) return
    let prev: { left: number; index: number; id?: string } = { left: Infinity, index: -1 }
    const tick = () => {
      const { audio, current, queue, index, playing, volume, setVolume, pause } = latest.current
      // The song's own length: on a gapless run the element's duration spans several tracks.
      const duration = current?.duration || audio?.duration || 0
      let l = sleepLeft(sleep, Date.now(), { song: current, next: queue[index + 1], left: duration - positionOf(latest.current) })
      if ('end' in sleep && sleep.end === 'album' && wrapped(prev, queue, index)) l = 0
      setLeft(Number.isFinite(l) ? Math.ceil(l) : Infinity)
      // a track timer checks 4 times a second, so on a track change it can miss (a skip, a
      // throttled tab) the next track plays for up to a quarter second before the pause.
      if (l < EDGE) {
        // Other music chosen before the album ended: the timer ends without pausing it.
        const chosen = 'end' in sleep && sleep.end === 'album' && current && current.albumId !== sleep.id && !playedOut(prev, queue, index) && !wrapped(prev, queue, index)
        if (chosen) notify('sleep timer cancelled')
        else pause() // also when the connection is gone: it would go on by itself later
        cancelSleep() // the cleanup below puts the volume back
        return
      }
      prev = { left: l, index, id: current?.id }
      const step = fadeStep(fade.current, l, volume, playing)
      fade.current = step.fade
      if (step.volume !== undefined) setVolume(step.volume)
    }
    tick()
    const t = setInterval(tick, 250)
    return () => {
      clearInterval(t)
      if (fade.current) latest.current.setVolume(fade.current.base)
      fade.current = null
    }
  }, [sleep, notify])
  return sleep ? left : null
}

/** "30", "end of track", "album", "off": a timer to start, 'cancel', or null when it doesn't parse. */
export function parseSleep(arg: string, current: Song | undefined, now = Date.now()): Sleep | 'cancel' | null {
  const a = arg.trim().toLowerCase()
  if (/^(cancel|off|stop|none)$/.test(a)) return 'cancel'
  const min = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes?)?$/.exec(a)
  if (min) return +min[1]! > 0 ? { at: now + +min[1]! * 60_000 } : null
  if (!current) return null
  if (/^(end of )?(the )?(track|song)$/.test(a)) return { end: 'track', id: current.id }
  if (/^(end of )?(the )?album$/.test(a) && current.albumId) return { end: 'album', id: current.albumId }
  return null
}
