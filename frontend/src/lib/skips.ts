// Songs you skip: pressed Next on within their first half minute. The radio and journeys hold them
// back for a while, and a song heard through is forgiven. Kept in this browser, per user, and
// cleared on sign-out: nothing is sent anywhere.
import type { Song } from '../api/subsonic'

export interface Skip {
  /** Times skipped since it was last heard through. */
  n: number
  /** The latest, in seconds since the epoch. */
  at: number
  /** artistKey of its artist. */
  artist: string
}
export type Skips = Record<string, Skip>

/** Under this it was a pass on the way to something else, over EARLY it was given a chance. */
const HEARD = 2
const EARLY = 30
const HALF_LIFE = 45 * 86400
const FRESH = 3 * 86400
const MAX = 400

/** Whether Next after `heard` seconds of a song of `duration` means "not this one". */
export const isSkip = (heard: number, duration: number) => heard >= HEARD && heard < Math.min(EARLY, duration / 2)

/** `skips` with one more of `song`, the oldest dropped past MAX. */
export function withSkip(skips: Skips, song: Pick<Song, 'id' | 'artist'>, now: number): Skips {
  const next = { ...skips, [song.id]: { n: (skips[song.id]?.n ?? 0) + 1, at: now, artist: song.artist.trim().toLowerCase() } }
  const ids = Object.keys(next)
  if (ids.length > MAX) for (const id of ids.sort((a, b) => next[a]!.at - next[b]!.at).slice(0, ids.length - MAX)) delete next[id]
  return next
}

/**
 * What to take off a song's score: up to 5 for the song itself, fading by half every 45 days, and,
 * once two of an artist's songs were skipped in the last three days, up to 2 for all of theirs.
 */
export function skipPenalty(skips: Skips, now: number): (id: string, artist: string) => number {
  const artists = new Map<string, number>()
  for (const s of Object.values(skips)) if (now - s.at < FRESH) artists.set(s.artist, (artists.get(s.artist) ?? 0) + 1)
  return (id, artist) => {
    const s = skips[id]
    const own = s ? Math.min(5, 2 + s.n) * 0.5 ** ((now - s.at) / HALF_LIFE) : 0
    const n = artists.get(artist) ?? 0
    return own + (n >= 2 ? Math.min(2, n / 2) : 0)
  }
}

// The store.
export const SKIPS_KEY = 'niche.skips.'
let state: { user: string; skips: Skips } | null = null
export function getSkips(user: string): Skips {
  if (state?.user === user) return state.skips
  let skips: Skips = {}
  try {
    const raw = JSON.parse(localStorage.getItem(SKIPS_KEY + user) ?? '{}') as Skips
    for (const [id, s] of Object.entries(raw)) if (s?.n > 0 && s.at > 0 && typeof s.artist === 'string') skips[id] = s
  } catch {
    skips = {}
  }
  state = { user, skips }
  return skips
}
function save(user: string, skips: Skips) {
  state = { user, skips }
  try {
    localStorage.setItem(SKIPS_KEY + user, JSON.stringify(skips))
  } catch {
    /* storage unavailable: remembered until the reload */
  }
}
const subscribers = new Set<(song: Song) => void>()
/** Called with each song as it is skipped. */
export const onSkip = (cb: (song: Song) => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
export function recordSkip(user: string, song: Song) {
  save(user, withSkip(getSkips(user), song, Date.now() / 1000))
  subscribers.forEach((cb) => cb(song))
}
/** Heard: whatever was held against it is dropped. */
export function forgive(user: string, id: string) {
  const { [id]: gone, ...rest } = getSkips(user)
  if (gone) save(user, rest)
}
