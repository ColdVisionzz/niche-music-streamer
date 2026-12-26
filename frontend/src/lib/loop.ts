// A stretch of the playing song over and over, and the speed it plays at. Both are for now: the
// loop goes with its song, the speed with the visit.
import { useSyncExternalStore } from 'react'

/** `b` null: started with `[`, not ended yet. */
export interface Loop {
  songId: string
  a: number
  b: number | null
}
/** `tape`: the pitch goes with the speed. */
export interface Speed {
  rate: number
  tape: boolean
}

const NORMAL: Speed = { rate: 1, tape: false }
let state: { loop: Loop | null; speed: Speed } = { loop: null, speed: NORMAL }
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function set(next: Partial<typeof state>) {
  state = { ...state, ...next }
  subscribers.forEach((cb) => cb())
}
export const getLoop = () => state.loop
export const setLoop = (loop: Loop | null) => set({ loop })
export const setSpeed = (speed: Speed) => set({ speed })
export const resetLoop = () => set({ loop: null, speed: NORMAL })
export const useLoop = () => useSyncExternalStore(subscribe, () => state)

/** The shortest, in seconds: under it a loop is a stutter. */
export const SHORTEST = 1
/** Kept clear of the song's end, where the next one takes over. */
const END = 0.5
/** Further past the end than this, the listener went there: they are out of it until they come back. */
const LEFT = 1.5

/** From `a` to `b` in a song of `duration` seconds, or what is wrong with that. */
export function makeLoop(songId: string, a: number, b: number, duration: number): Loop | string {
  const end = duration ? Math.min(b, duration - END) : b
  return end - a < SHORTEST ? 'a loop is at least a second, start before end' : { songId, a, b: end }
}

export const wraps = ({ b }: Loop, position: number) => b !== null && position >= b && position < b + LEFT

const TIME = String.raw`(?:(\d+):)?(\d+(?:\.\d+)?)`
/** "1:10 1:40", "70-100" to seconds; 'off'; null when it doesn't parse. */
export function parseLoop(arg: string): [number, number] | 'off' | null {
  const x = arg.trim().toLowerCase()
  if (/^(off|stop|end|cancel|none)$/.test(x)) return 'off'
  const m = new RegExp(`^${TIME}(?:\\s*[-–]\\s*|\\s+(?:to\\s+)?)${TIME}$`).exec(x)
  return m && [Number(m[1] ?? 0) * 60 + Number(m[2]), Number(m[3] ?? 0) * 60 + Number(m[4])]
}

/** "1.25", "80%", "0.8x tape", "normal"; null when it doesn't parse or is out of reach. */
export function parseSpeed(arg: string): Speed | null {
  const x = arg.trim().toLowerCase()
  if (/^(normal|off|reset)$/.test(x)) return NORMAL
  const m = /^(\d*\.?\d+)\s*(%|x|×)?(\s+tape)?$/.exec(x)
  if (!m) return null
  const rate = Math.round(Number(m[1]) * (m[2] === '%' ? 1 : 100)) / 100
  return rate >= 0.5 && rate <= 2 ? { rate, tape: !!m[3] && rate !== 1 } : null
}
