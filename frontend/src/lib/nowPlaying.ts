// Who else is listening: Navidrome's getNowPlaying, polled every 30 s while the
// tab is visible. One poll for every reader (home and the sidebar), kept per sign-in like admin.ts.
import { useEffect, useSyncExternalStore } from 'react'
import type { Client, NowPlayingEntry } from '../api/subsonic'
import { useApp } from '../AppContext'

const POLL = 30_000
// A failed poll keeps the last answer this long, then the list clears rather than go stale.
const KEEP = 120_000

/** Everyone but `me`, one entry per user (their most recent player), most recent first. */
export function othersPlaying(entries: NowPlayingEntry[], me: string): NowPlayingEntry[] {
  const byUser = new Map<string, NowPlayingEntry>()
  for (const e of entries) {
    const key = e.username.toLowerCase()
    if (key === me.toLowerCase()) continue
    const had = byUser.get(key)
    if (!had || e.minutesAgo < had.minutesAgo) byUser.set(key, e)
  }
  return [...byUser.values()].sort((a, b) => a.minutesAgo - b.minutesAgo)
}

const EMPTY: NowPlayingEntry[] = []
let entries = EMPTY
let current: Client | null = null
let lastOk = 0
let watchers = 0
let timer: ReturnType<typeof setInterval> | undefined
const subscribers = new Set<() => void>()

function set(next: NowPlayingEntry[]) {
  entries = next.length ? next : EMPTY
  subscribers.forEach((cb) => cb())
}

async function refresh() {
  const client = current
  if (!client || document.visibilityState !== 'visible') return
  try {
    const all = await client.getNowPlaying()
    if (client !== current) return
    lastOk = Date.now()
    set(othersPlaying(all, client.credentials.username))
  } catch {
    if (client === current && entries !== EMPTY && Date.now() - lastOk > KEEP) set(EMPTY)
  }
}

// Polls only while the tab is visible; coming back refreshes at once.
function onVisibility() {
  clearInterval(timer)
  timer = undefined
  if (document.visibilityState !== 'visible') return
  void refresh()
  timer = setInterval(refresh, POLL)
}

function watch(client: Client) {
  if (client !== current) {
    current = client
    lastOk = 0
    set(EMPTY) // never show the last account's friends to the next one
  }
  if (watchers++ === 0) {
    document.addEventListener('visibilitychange', onVisibility)
    onVisibility()
  }
  return () => {
    if (--watchers > 0) return
    document.removeEventListener('visibilitychange', onVisibility)
    clearInterval(timer)
    timer = undefined
  }
}

/** Forget the last account's list, for sign-out; a poll still in flight is dropped. */
export function resetNowPlaying() {
  current = null
  lastOk = 0
  set(EMPTY)
}

/** The other users playing something now; empty while nobody is (or until the first answer). */
export function useNowPlaying(): NowPlayingEntry[] {
  const { client } = useApp()
  useEffect(() => watch(client), [client])
  return useSyncExternalStore(
    (cb) => {
      subscribers.add(cb)
      return () => subscribers.delete(cb)
    },
    () => entries,
  )
}
