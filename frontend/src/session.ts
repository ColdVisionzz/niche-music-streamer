// Where the token + salt live between page loads. They are replayable, so treat them like
// a password: sessionStorage (cleared with the tab) unless the user asked to stay signed in.
import type { Credentials } from './api/subsonic'
import { idbClear } from './lib/idb'
import { desktopApp } from './lib/desktop'
import { native } from './lib/native'

const KEY = 'niche.session'

export function loadSession(): Credentials | null {
  for (const store of [sessionStorage, localStorage]) {
    try {
      const raw = store.getItem(KEY)
      if (raw) return JSON.parse(raw) as Credentials
    } catch {
      /* storage unavailable or corrupt; fall through */
    }
  }
  return desktopApp?.session ?? null
}

export function saveSession(creds: Credentials, staySignedIn: boolean) {
  clearSession()
  // The desktop app keeps it where the system keeps its passwords, not in the webview's files.
  if (desktopApp && staySignedIn) return desktopApp.port.tell('session', { session: (desktopApp.session = creds) })
  ;(staySignedIn ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(creds))
}

export function clearSession() {
  sessionStorage.removeItem(KEY)
  localStorage.removeItem(KEY)
  if (desktopApp?.session) desktopApp.port.tell('session', { session: (desktopApp.session = null) })
}

/** On sign-out only (not on sign-in): covers cached by sw.js are served without auth. */
export function clearCaches() {
  // The app's own files (shell-v1) stay: nothing in them is anyone's.
  for (const name of [COVER_CACHE, 'audio-v1']) void globalThis.caches?.delete(name).catch(() => {})
  native?.clear()
  void idbClear()
  localStorage.removeItem('niche.warmedCovers')
  // The saved queue (player/persist.ts), recent search picks (SearchOverlay), skipped songs (lib/skips.ts) and the last request news seen (home) and plays not sent yet (player/outbox.ts), for every user that signed in here.
  for (const k of Object.keys(localStorage)) if (k.startsWith('niche.queue.') || k.startsWith('niche.recent.') || k.startsWith('niche.skips.') || k.startsWith('niche.wishSeen.') || k.startsWith('niche.unsent.')) localStorage.removeItem(k)
}

/** Must match the cache name in public/sw.js. */
export const COVER_CACHE = 'covers-v3'

// The app used to be called "Liner" and stored everything under `liner.*`. Move those keys
// to `niche.*` once, so an update doesn't sign anyone out or forget their settings.
export function migrateLegacyKeys(store: Storage) {
  const old: string[] = []
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i)
    if (k?.startsWith('liner.')) old.push(k)
  }
  for (const k of old) {
    const next = 'niche.' + k.slice('liner.'.length)
    const v = store.getItem(k)
    if (store.getItem(next) === null && v !== null) store.setItem(next, v)
    store.removeItem(k)
  }
}
