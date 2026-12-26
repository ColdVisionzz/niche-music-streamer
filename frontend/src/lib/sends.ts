// What people here sent each other (server/sends.ts): an album or a song with a few words. Asked for
// once a minute while the page is visible; a change answers with the whole list.
import { useSyncExternalStore } from 'react'
import type { NicheClient, Send, SendPage } from '../api/niche'
import type { Song } from '../api/subsonic'

const EMPTY: SendPage = { sends: [], people: [] }
let page: SendPage | undefined
let current: NicheClient | null = null
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function set(next: SendPage | undefined) {
  page = next
  subscribers.forEach((cb) => cb())
}

/** Undefined until the first answer. */
export const useSends = () => useSyncExternalStore(subscribe, () => page)
export const getSends = () => page ?? EMPTY

/** Starts over for a sign-in, or with null for a sign-out. */
export function setSends(niche: NicheClient | null) {
  current = niche
  set(undefined)
}

/** Runs a call and takes over its answer. Changes keep their order; a poll that a change overtook is dropped. */
let latest = 0
export async function updateSends(call: (niche: NicheClient) => Promise<SendPage>) {
  const niche = current
  if (!niche) return
  const n = ++latest
  const next = await call(niche)
  if (niche === current && n === latest) set(next)
}

/** Received ones that arrived between two answers; none the first time, when home shows them anyway. */
export function arrived(before: SendPage | undefined, after: SendPage): Send[] {
  if (!before) return []
  const had = new Set(before.sends.map((s) => s.id))
  return after.sends.filter((s) => !s.mine && !had.has(s.id))
}

/** For home: all you got, and of what you sent only what has news. */
export const forHome = (sends: Send[]) => sends.filter((s) => !s.mine || s.heard || s.reply)

/** Received ones a song now playing counts as hearing: that song, or any of the album. */
export const heardBy = (sends: Send[], song: Pick<Song, 'id' | 'albumId'>) => sends.filter((s) => !s.mine && !s.heard && (s.song ? s.song.id === song.id : s.albumId === song.albumId))
