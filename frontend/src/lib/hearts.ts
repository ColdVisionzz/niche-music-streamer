// Hearts: the songs a listener loves. They are Navidrome's own per-user stars, so
// every account keeps its own and the sidecar stores nothing. Loaded once per sign-in.
import { useEffect, useSyncExternalStore } from 'react'
import type { Song } from '../api/subsonic'
import { useApp, type AppContextValue } from '../AppContext'
import { commands, type Command } from './commands'
import { idbGet, idbSet } from './idb'

interface HeartsState {
  /** By id; the songs as getStarred2 (or the heart) gave them. */
  songs?: Record<string, Song>
  error?: Error
}

type App = Pick<AppContextValue, 'client' | 'notify'>

let state: HeartsState = {}
/** The sign-in the hearts belong to: its client, and its toasts for a failed change. */
let loadedFor: App | null = null
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function set(next: HeartsState) {
  state = next
  subscribers.forEach((cb) => cb())
}
function put(song: Song, on: boolean) {
  const songs = { ...state.songs }
  // Liked now, for the songs page's "recently liked" order.
  if (on) songs[song.id] = { ...song, starred: new Date().toISOString() }
  else delete songs[song.id]
  set({ ...state, songs })
}

export async function loadHearts(app: App) {
  loadedFor = app
  const key = 'hearts:' + app.client.credentials.username
  try {
    const songs = Object.fromEntries((await app.client.getStarred2()).map((x) => [x.id, x]))
    if (loadedFor !== app) return
    set({ songs })
    void idbSet(key, songs)
  } catch (error) {
    // The ones from last time, as when offline. Without them hearts still work; they just don't show.
    const saved = await idbGet<Record<string, Song>>(key)
    if (loadedFor === app) set({ songs: state.songs ?? saved ?? {}, error: error as Error })
  }
}

export const getHearts = () => state

/** Hearts or unhearts at once; the server follows, and a failure puts it back with a toast. */
export async function setHeart(song: Song, on: boolean) {
  const app = loadedFor
  if (!app || !state.songs || !!state.songs[song.id] === on) return
  put(song, on)
  try {
    await (on ? app.client.star(song.id) : app.client.unstar(song.id))
  } catch (err) {
    if (loadedFor !== app) return
    put(song, !on)
    const what = `Couldn’t ${on ? 'like' : 'unlike'} “${song.title}”`
    app.notify(err instanceof Error ? `${what}: ${err.message}` : what, 'error')
  }
}

export function useHearts() {
  const app = useApp()
  useEffect(() => {
    if (loadedFor !== app) void loadHearts(app)
  }, [app])
  const snapshot = useSyncExternalStore(subscribe, () => state)
  return {
    ...snapshot,
    isHearted: (id: string) => !!snapshot.songs?.[id],
    toggle: (song: Song) => setHeart(song, !snapshot.songs?.[song.id]),
  }
}

/** Forget them, for sign-out. */
export function resetHearts() {
  loadedFor = null
  set({})
}

const heart = (on: boolean): Command => ({
  id: on ? 'like' : 'unlike',
  title: on ? 'like' : 'unlike',
  keywords: on ? ['heart', 'love', 'star'] : ['unheart', 'unstar'],
  run: ({ player: p }) => (p.current ? void setHeart(p.current, on) : 'nothing is playing'),
})
commands.push(heart(true), heart(false))
