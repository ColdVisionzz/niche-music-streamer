// The queue survives a reload: the queue, track and position are kept in
// localStorage per user, and put back, paused, the next time the app starts.
import { useEffect, useRef, useState } from 'react'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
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
}

/** Loads a queue without playing it. Comes from the player session; until it lands, nothing is restored. */
type Restore = (songs: Song[], index: number, position: number) => void

// Songs arrive as raw API objects with paths, sizes, bit rates; keep what the app reads.
export const FIELDS = ['id', 'title', 'album', 'albumId', 'artist', 'artistId', 'track', 'discNumber', 'year', 'duration', 'coverArt', 'suffix', 'bitRate', 'replayGain', 'displayAlbumArtist'] as const

export function snapshot(user: string, queue: Song[], index: number, position: number, shuffle: boolean, repeat: Repeat, at: number): SavedQueue {
  // A window of MAX_SONGS around the current track.
  const start = Math.max(0, Math.min(index - MAX_SONGS / 2, queue.length - MAX_SONGS))
  const songs = queue.slice(start, start + MAX_SONGS).map((s) => {
    const out: Record<string, unknown> = {}
    for (const k of FIELDS) if (s[k] !== undefined) out[k] = s[k]
    return out as unknown as Song
  })
  return { v: 1, user, songs, index: index - start, position: Math.max(0, position || 0), shuffle, repeat, at }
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

/** Puts a saved queue back. Returns false when the player can't restore yet. */
export function applySaved(player: Player, saved: SavedQueue): boolean {
  const restore = (player as Player & { restore?: Restore }).restore
  if (!restore) return false
  restore(saved.songs, saved.index, saved.position)
  // cycleRepeat steps off → all → one → off; the updates compose, so step until it matches.
  const steps = (REPEATS.indexOf(saved.repeat) - REPEATS.indexOf(player.repeat) + 3) % 3
  for (let i = 0; i < steps; i++) player.cycleRepeat()
  // shuffle is not restored. toggleShuffle would shuffle the saved (already shuffled)
  // order again and remember that as the order to return to. The order itself is kept.
  return true
}

/**
 * The saved queue, offered as "resume" while the player can't restore by itself: read once,
 * at mount (the save moves on as soon as something plays), and gone once the player has a queue.
 */
export function useSavedQueue(): SavedQueue | null {
  const player = usePlayer()
  const user = useApp().client.credentials.username
  const [saved] = useState(() => {
    try {
      return parseSaved(localStorage.getItem(QUEUE_KEY + user), user, Date.now())
    } catch {
      return null
    }
  })
  const had = useRef(false)
  if (player.queue.length) had.current = true // a queue emptied after this shows no stale save
  return had.current || (player as Player & { restore?: Restore }).restore ? null : saved
}

/** The resumed track and where to seek in it once it sounds (PersistQueue does). */
let resumeAt: { id: string; position: number } | null = null

/** Plays a saved queue from its track, then seeks to where it was: restore's job, until the player can. */
export function resume(player: Player, saved: SavedQueue) {
  const id = saved.songs[saved.index]?.id
  resumeAt = id && saved.position > 0 ? { id, position: saved.position } : null
  player.playSongs(saved.songs, saved.index)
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
  /** The restored track and position, until it plays: its element may not have seeked yet. */
  const pending = useRef<{ id: string; position: number } | null>(null)
  const tried = useRef(false)
  const had = useRef(false)
  const lastId = useRef<string>(undefined)

  const save = useRef((position?: number) => {
    const p = latest.current
    if (!p.current) return
    const at = (p.audio?.currentTime ?? 0) - p.trackStart // from this track's start, on a gapless timeline too
    const held = pending.current ?? resumeAt
    const pos = held?.id === p.current.id && !(at > 0) ? held.position : (position ?? at)
    try {
      localStorage.setItem(key, JSON.stringify(snapshot(user, p.queue, p.index, pos, p.shuffle, p.repeat, Date.now())))
    } catch {
      /* quota or storage unavailable: the queue just won't survive this reload */
    }
  }).current

  // Once, as soon as the player can restore (it may gain that later) and while nothing plays.
  const canRestore = !!(player as Player & { restore?: Restore }).restore
  useEffect(() => {
    if (tried.current || !canRestore || latest.current.queue.length) return
    tried.current = true
    let raw: string | null = null
    try {
      raw = localStorage.getItem(key)
    } catch {
      return
    }
    const saved = parseSaved(raw, user, Date.now())
    if (saved && applySaved(latest.current, saved)) pending.current = { id: saved.songs[saved.index]?.id ?? '', position: saved.position }
  }, [key, user, canRestore])

  const { queue, index, playing, shuffle, repeat, current } = player
  useEffect(() => {
    if (playing) pending.current = null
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

  // Resume: the seek waits for the track to sound, on whichever element plays it (the
  // standby one, if it had the track warmed). Before that, the load playSongs starts would undo it.
  const { audio } = player
  useEffect(() => {
    const want = resumeAt
    if (!audio || !want) return
    const go = () => {
      if (resumeAt !== want || latest.current.current?.id !== want.id) return
      resumeAt = null
      latest.current.seek(want.position)
    }
    if (!audio.paused) go() // swapped in and already started
    audio.addEventListener('playing', go)
    return () => audio.removeEventListener('playing', go)
  }, [audio, current])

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
