// Where the token + salt live between page loads. They are replayable, so treat them like
// a password: sessionStorage (cleared with the tab) unless the user asked to stay signed in.
import type { Credentials } from './api/subsonic'

const KEY = 'liner.session'

export function loadSession(): Credentials | null {
  for (const store of [sessionStorage, localStorage]) {
    try {
      const raw = store.getItem(KEY)
      if (raw) return JSON.parse(raw) as Credentials
    } catch {
      /* storage unavailable or corrupt; fall through */
    }
  }
  return null
}

export function saveSession(creds: Credentials, staySignedIn: boolean) {
  clearSession()
  ;(staySignedIn ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(creds))
}

export function clearSession() {
  sessionStorage.removeItem(KEY)
  localStorage.removeItem(KEY)
}
