// Blends: two users who both said yes can each make a mix from what the two of them play. One asks,
// the other agrees, either ends it. Only then does the sidecar hand out a digest of the pair's
// plays: which songs, and how often. Never when.
import { HttpError } from './albums.ts'
import type { Scrobble } from './plays.ts'

interface Pair {
  /** Who asked. */
  by: string
  with: string
  at: string
  /** When the other agreed. */
  on?: string
}

export interface BlendFile {
  version: 1
  pairs: Pair[]
}

export const emptyBlendFile = (): BlendFile => ({ version: 1, pairs: [] })

export interface BlendView {
  who: string
  /** `on` for both; until then `asked` (you did) or `asks` (they did). */
  state: 'on' | 'asked' | 'asks'
  at: string
}

/** Open questions one user may have out. */
export const ASKED = 20

const find = (file: BlendFile, a: string, b: string) => file.pairs.find((p) => (p.by === a && p.with === b) || (p.by === b && p.with === a))

/** Asks `body.with`, or agrees when they had asked. Asking twice changes nothing. */
export function askBlend(file: BlendFile, body: unknown, me: string, people: string[], at: string) {
  const raw = (body as { with?: unknown } | null)?.with
  const who = typeof raw === 'string' ? raw.toLowerCase() : ''
  if (who === me) throw new HttpError(400, 'that is you')
  if (!people.includes(who)) throw new HttpError(404, 'nobody here has that name')
  const pair = find(file, me, who)
  if (pair) {
    if (pair.with === me) pair.on ??= at
    return
  }
  if (file.pairs.filter((p) => p.by === me && !p.on).length >= ASKED) throw new HttpError(409, `you have asked ${ASKED} people already`)
  file.pairs.push({ by: me, with: who, at })
}

/** Ends it, says no, or takes the question back. */
export function endBlend(file: BlendFile, me: string, who: string) {
  const pair = find(file, me, who.toLowerCase())
  file.pairs = file.pairs.filter((p) => p !== pair)
}

export const forgetBlends = (file: BlendFile, user: string) => void (file.pairs = file.pairs.filter((p) => p.by !== user && p.with !== user))

export const blendsOf = (file: BlendFile, me: string): BlendView[] =>
  file.pairs.filter((p) => p.by === me || p.with === me).map((p) => ({ who: p.by === me ? p.with : p.by, state: p.on ? 'on' : p.by === me ? 'asked' : 'asks', at: p.on ?? p.at }))

/** Throws unless both agreed. */
export function needBlend(file: BlendFile, me: string, who: string) {
  if (!find(file, me, who.toLowerCase())?.on) throw new HttpError(404, 'no blend with them any more')
}

const DAY = 86400
const WINDOW = 180 * DAY
/** With fewer plays than this in the window, all of them count. */
const FEW = 100
export const TOP = 600

/** The songs a user played most in the last half year: [artist, album, track, plays], the most played first. */
export function digest(rows: Scrobble[], now: number): Array<[string, string, string, number]> {
  const recent = rows.filter((r) => r.uts > now - WINDOW)
  const songs = new Map<string, [string, string, string, number]>()
  for (const r of recent.length < FEW ? rows : recent) {
    const k = JSON.stringify([r.artist, r.track])
    const had = songs.get(k)
    if (had) had[3]++
    else songs.set(k, [r.artist, r.album, r.track, 1])
  }
  return [...songs.values()].sort((a, b) => b[3] - a[3]).slice(0, TOP)
}
