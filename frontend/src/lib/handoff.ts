// Going on with the queue on another device (server/handoff.ts): what this one is called, and
// whether another has something newer to pick up. The keeper is in components/Handoff.tsx.
import { useSyncExternalStore } from 'react'
import type { Handoff } from '../api/niche'
import type { Song } from '../api/subsonic'

const DEVICE_KEY = 'niche.device'
let memory: string | undefined
/** A random name for this browser, kept in it; nothing about the machine. */
export function deviceId(): string {
  try {
    const had = localStorage.getItem(DEVICE_KEY)
    if (had) return had
  } catch {
    /* storage blocked: for this visit */
  }
  memory ??= Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('')
  try {
    localStorage.setItem(DEVICE_KEY, memory)
  } catch {
    /* as above */
  }
  return memory
}

/** "iphone", "android phone", "mac": what to call it to its own listener. An iPad says it is a Mac, with fingers. */
export function deviceName(ua: string, touchPoints = 0): string {
  if (/iPhone/.test(ua)) return 'iphone'
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return 'ipad'
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'android phone' : 'android tablet'
  if (/Windows/.test(ua)) return 'windows pc'
  if (/Macintosh/.test(ua)) return 'mac'
  if (/CrOS/.test(ua)) return 'chromebook'
  if (/Linux/.test(ua)) return 'linux pc'
  return 'device'
}

/** Seconds between a playing device's reports. */
export const EVERY = 15
const FRESH = 14 * 86_400

export interface Offer {
  device: string
  /** With whose it is: "your iphone", or "another mac" from a mac. */
  where: string
  songs: Song[]
  index: number
  /** Seconds into the song when the answer came. */
  position: number
  /** Still going there. */
  live: boolean
}

const whose = (name: string, mine: string) => (name === mine ? `another ${name}` : `your ${name}`)

/**
 * What there is to pick up: another device's queue, newer than what this one last played (`playedAt`,
 * ms), with the songs still in the library.
 */
export function offerFrom(last: Handoff | undefined, me: { device: string; name: string; playedAt: number }, songs: Map<string, Song>, now: number): Offer | null {
  if (!last || last.device === me.device || last.age > FRESH || now - last.age * 1000 <= me.playedAt) return null
  const at = last.songs[last.index]
  const here = last.songs.flatMap((id) => songs.get(id) ?? [])
  // By place, not by id: a queue can hold a song twice.
  const index = last.songs.slice(0, last.index).filter((id) => songs.has(id)).length
  const song = here[index]
  if (!at || song?.id !== at) return null
  const live = last.playing && last.age < EVERY * 2.5
  // Stopped at the end of a song: on with the next, and after the last there is nothing to go on with.
  if (!last.playing && song.duration && last.position > song.duration - 3) {
    if (index === here.length - 1) return null
    return { device: last.device, where: whose(last.name, me.name), songs: here, index: index + 1, position: 0, live }
  }
  const position = Math.min(last.position + (last.playing ? Math.min(last.age, EVERY) : 0), Math.max(0, (song.duration || Infinity) - 2))
  return { device: last.device, where: whose(last.name, me.name), songs: here, index, position, live }
}

let offer: (Offer & { at: number }) | null = null
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
export function setOffer(next: Offer | null) {
  if (!next && !offer) return
  offer = next && { ...next, at: Date.now() }
  subscribers.forEach((cb) => cb())
}
export const getOffer = () => offer
export const useOffer = () => useSyncExternalStore(subscribe, () => offer)
/** Where it is by now: a song or more further on when it still plays there. */
export function offerNow(o: Pick<Offer, 'songs' | 'index' | 'position' | 'live'> & { at: number }, now = Date.now()): { index: number; position: number } {
  let { index } = o
  let position = o.position + (o.live ? (now - o.at) / 1000 : 0)
  for (let d = o.songs[index]!.duration; d && position >= d; d = o.songs[index]!.duration) {
    if (index === o.songs.length - 1) return { index, position: 0 }
    position -= d
    index++
  }
  return { index, position }
}
