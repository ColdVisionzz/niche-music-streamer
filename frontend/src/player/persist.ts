// The queue survives a reload: the queue, track and position are kept in
// localStorage per user, and put back, paused, the next time the app starts.
import { useEffect, useRef } from 'react'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { originsOf, putOrigins, type Origins } from '../lib/queueOrigin'
import { ownRepeat } from '../lib/together'
import { positionOf } from './position'
import { usePlayer, type Player, type Repeat } from './PlayerContext'

export const QUEUE_KEY = 'niche.queue.'
const MAX_SONGS = 500
const MAX_AGE = 30 * 24 * 3600_000
const EVERY = 5000

export interface SavedQueue {
  v: 1
  user: string
  songs: Song[]
  index: number
  position: number
  shuffle: boolean
  repeat: Repeat
  at: number
  /** Which were queued by hand, and why the others were picked. */
  origins?: Origins
  /** When it last played: a paused queue is saved again and again. */
  played?: number
}

// Songs arrive as raw API objects with paths, sizes, bit rates; keep what the app reads.
export const FIELDS = ['id', 'title', 'album', 'albumId', 'artist', 'artistId', 'track', 'discNumber', 'year', 'duration', 'coverArt', 'suffix', 'bitRate', 'replayGain', 'displayAlbumArtist', 'artists', 'albumArtists'] as const

export function snapshot(user: string, queue: Song[], index: number, position: number, shuffle: boolean, repeat: Repeat, at: number): SavedQueue {
  // A window of MAX_SONGS around the current track.
  const start = Math.max(0, Math.min(index - MAX_SONGS / 2, queue.length - MAX_SONGS))
  const window = queue.slice(start, start + MAX_SONGS)
  const songs = window.map((s) => {
    const out: Record<string, unknown> = {}
    for (const k of FIELDS) if (s[k] !== undefined) out[k] = s[k]
    return out as unknown as Song
  })
  return { v: 1, user, songs, index: index - start, position: Math.max(0, position || 0), shuffle, repeat, at, origins: originsOf(window) }
}

/** The saved queue, if it is ours, current and well formed. */
export function parseSaved(raw: string | null, user: string, now: number): SavedQueue | null {
  try {
    const s = JSON.parse(raw ?? 'null') as SavedQueue | null
    if (!s || s.v !== 1 || s.user !== user || !(now - s.at < MAX_AGE)) return null
    if (!Array.isArray(s.songs) || !s.songs.every((x) => typeof x?.id === 'string')) return null
    if (!Number.isInteger(s.index) || s.index < 0 || s.index >= s.songs.length) return null
    return { ...s, position: Number.isFinite(s.position) && s.position > 0 ? s.position : 0 }
  } catch {
    return null
  }
}

const REPEATS: Repeat[] = ['off', 'all', 'one']

/** Puts a saved queue back, paused where it was. */
export function applySaved(player: Pick<Player, 'restore' | 'repeat' | 'cycleRepeat'>, saved: SavedQueue) {
  if (saved.origins) putOrigins(saved.songs, saved.origins)
  player.restore(saved.songs, saved.index, saved.position)
  // cycleRepeat steps off → all → one → off; the updates compose, so step until it matches.
  const steps = (REPEATS.indexOf(saved.repeat) - REPEATS.indexOf(player.repeat) + 3) % 3
  for (let i = 0; i < steps; i++) player.cycleRepeat()
  // shuffle is not restored. toggleShuffle would shuffle the saved (already shuffled)
  // order again and remember that as the order to return to. The order itself is kept.
}

/** The player as of PersistQueue's last render: it is always mounted, so this never goes stale. */
let live: Player | null = null
/** The player now, for work done seconds later from a component that may be gone (an undo). */
export const latestPlayer = () => live

/** Saves the queue while it changes and restores it once after sign-in. Renders nothing. */
export function PersistQueue(): null {
  const player = usePlayer()
  const user = useApp().client.credentials.username
  const key = QUEUE_KEY + user
  const latest = useRef(player)
  latest.current = live = player
  /** The queue as it was put back. Until it changes or plays there is nothing new to save: another tab may be playing. */
  const restored = useRef<Song[]>(undefined)
  const tried = useRef(false)
  const had = useRef(false)
  const lastId = useRef<string>(undefined)
  const played = useRef<number>(undefined)

  const save = useRef((position?: number) => {
    const p = latest.current
    if (!p.current || (p.waiting !== null && p.queue === restored.current)) return
    const now = Date.now()
    if (p.playing) played.current = now
    try {
      localStorage.setItem(key, JSON.stringify({ ...snapshot(user, p.queue, p.index, position ?? positionOf(p), p.shuffle, ownRepeat() ?? p.repeat, now), played: played.current }))
    } catch {
      /* quota or storage unavailable: the queue just won't survive this reload */
    }
  }).current

  // Once, at the start, while nothing plays.
  useEffect(() => {
    if (tried.current || latest.current.queue.length) return
    tried.current = true
    let saved: SavedQueue | null = null
    try {
      saved = parseSaved(localStorage.getItem(key), user, Date.now())
    } catch {
      return
    }
    if (!saved) return
    restored.current = saved.songs
    played.current = saved.played ?? saved.at
    lastId.current = saved.songs[saved.index]?.id
    applySaved(latest.current, saved)
  }, [key, user])

  const { queue, index, playing, shuffle, repeat, current } = player
  useEffect(() => {
    if (!queue.length) {
      // Only a queue emptied in this session clears the save; at start it is empty until restored.
      if (had.current) {
        try {
          localStorage.removeItem(key)
        } catch {
          /* ignore */
        }
      }
      had.current = false
      return
    }
    had.current = true
    const changed = current?.id !== lastId.current
    lastId.current = current?.id
    // A new track starts at 0; the element may still report the old one's position.
    save(changed ? 0 : undefined)
  }, [queue, index, playing, shuffle, repeat, current, key, save])

  useEffect(() => {
    if (!playing) return
    const t = setInterval(() => save(), EVERY)
    return () => clearInterval(t)
  }, [playing, save])

  useEffect(() => {
    // Never save on unmount: sign-out clears the key, then unmounts this.
    const hide = () => document.visibilityState === 'hidden' && save()
    const leave = () => save()
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', leave)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', leave)
    }
  }, [save])

  return null
}
