// Listening together: what a guest's player does about where the host is. Pure; the keeper in
// components/Together.tsx asks every couple of seconds and acts on the answer.
import type { RoomView } from '../api/niche'
import type { Repeat } from '../player/PlayerContext'

/** Farther apart than this is heard as an echo between two rooms; closer isn't worth a seek, which costs a moment of silence. */
export const DRIFT = 1.5
/** Near a song's end each player moves on by itself: the one behind gets this long to catch up. */
export const EDGE = 6
/** A host's app reports every few seconds; when it goes quiet the guests play on by themselves. */
export const QUIET = 15

export interface Local {
  song?: string
  /** The next song in the guest's queue. */
  next?: string
  position: number
  duration: number
  playing: boolean
}

export type Step = 'none' | 'load' | 'seek' | 'play' | 'pause'

export function follow(room: RoomView, me: Local): Step {
  if (room.playing && room.age > QUIET) return 'none'
  const left = me.duration - me.position
  if (me.song !== room.song) {
    // The host has moved on and this player is about to; or this one was first.
    if (room.playing && me.playing && me.next === room.song && left < EDGE) return 'none'
    if (room.playing && me.playing && room.next[0] === me.song && me.position < EDGE) return 'none'
    return 'load'
  }
  const apart = Math.abs(room.position - me.position)
  // On repeat-one, one of the two has started the song again already.
  if (room.playing && me.playing && room.next[0] === room.song && me.duration && apart > me.duration - EDGE) return 'none'
  if (!room.playing) return me.playing ? 'pause' : apart > DRIFT ? 'seek' : 'none'
  if (!me.playing) return 'play'
  // The host's place is worked out from its last report, so past the end it means nothing.
  if (me.duration && room.position > me.duration - 1) return 'none'
  return apart > DRIFT ? 'seek' : 'none'
}

/** Song ids after the one playing, as the player will get to them: repeat-one is the song again, repeat-all wraps. */
export function comingUp(queue: { id: string }[], index: number, repeat: 'off' | 'all' | 'one', max = 50): string[] {
  const now = queue[index]
  if (!now) return []
  // Two are enough: the list is told afresh at every turn.
  const next = repeat === 'one' ? [now, now] : [...queue.slice(index + 1), ...(repeat === 'all' ? queue.slice(0, index + 1) : [])]
  return next.slice(0, max).map((x) => x.id)
}

/** "bob", "bob and kit", "bob, kit and 2 more". */
export function names(list: string[]): string {
  if (list.length > 3) return `${list.slice(0, 2).join(', ')} and ${list.length - 2} more`
  return list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
}

// Repeating is the host's to do. A guest's own setting waits here, and is what gets saved meanwhile.
let lent: Repeat | undefined
export const ownRepeat = () => lent
/** Keeps the first one given until undefined clears it: a second room must not take the first one's "off" for it. */
export const lentRepeat = (r: Repeat | undefined) => void (lent = r && (lent ?? r))
/** The player only cycles: off, all, one. */
export function turnRepeat(p: { repeat: Repeat; cycleRepeat: () => void }, to: Repeat) {
  const order: Repeat[] = ['off', 'all', 'one']
  for (let n = (order.indexOf(to) - order.indexOf(p.repeat) + 3) % 3; n > 0; n--) p.cycleRepeat()
}
