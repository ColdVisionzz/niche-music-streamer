// Even loudness: records mastered loud are turned down and quiet ones up to one level, from the
// ReplayGain tags in the files (Navidrome passes them on). It sets the element's own volume, so it
// needs no audio graph and works on phones (iOS leaves a page's volume to its buttons, so not there).
import { useSyncExternalStore } from 'react'
import type { Song } from '../api/subsonic'

/**
 * How much to turn `song` up or down, in dB; null when it carries no tags. Next to a song of its own
 * album in the queue, the album's gain: a quiet song on a record stays quiet beside its neighbours.
 * Never so far up that its peak would clip; with no peak known, never up.
 */
export function gainDb(song: Song | undefined, prev?: Song, next?: Song): number | null {
  const r = song?.replayGain
  if (!song || !r) return null
  const inAlbum = [prev, next].some((x) => x && x.albumId === song.albumId && x.id !== song.id)
  const [first, second] = inAlbum ? ([['albumGain', 'albumPeak'], ['trackGain', 'trackPeak']] as const) : ([['trackGain', 'trackPeak'], ['albumGain', 'albumPeak']] as const)
  const [gainKey, peakKey] = Number.isFinite(r[first[0]]) ? first : second
  const gain = r[gainKey]
  if (typeof gain !== 'number' || !Number.isFinite(gain)) return null
  // No tags at all come as zeros from some servers.
  if (!gain && !r[peakKey]) return null
  const peak = r[peakKey]
  return Math.max(-30, Math.min(gain, peak ? -20 * Math.log10(peak) : 0))
}

/** The volume for the element: what the listener set, times the gain; 1 is as loud as it goes. */
export const evened = (volume: number, db: number | null) => Math.min(1, Math.max(0, volume * 10 ** ((db ?? 0) / 20)))

const KEY = 'niche.loudness'
let on = typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1'
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
export const useEven = () => useSyncExternalStore(subscribe, () => on)
export function setEven(next: boolean) {
  on = next
  localStorage.setItem(KEY, on ? '1' : '')
  subscribers.forEach((cb) => cb())
}
