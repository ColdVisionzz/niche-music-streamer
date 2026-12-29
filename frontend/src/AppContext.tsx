import { createContext, useContext } from 'react'
import type { Album, Client, Song } from './api/subsonic'
import type { NicheClient } from './api/niche'
import type { ToastAction } from './components/Toasts'
import type { QueueRow } from './components/TrackActions'

export interface AppContextValue {
  client: Client
  /** The sidecar: listened state, ratings, play history. */
  niche: NicheClient
  signOut: (reason?: string) => void
  /** A toast; `action` adds a button to it, e.g. `{ label: 'undo', run }`. */
  notify: (message: string, tone?: 'info' | 'error', opts?: { action?: ToastAction }) => void
  /** Opens the action sheet (play next, add to queue) for these songs; `queue` when it is for a row of the queue. */
  openActions: (songs: Song[], title: string, queue?: QueueRow) => void
  /** The same sheet for an album: play, queue, radio, artist, copy link. */
  openAlbum: (album: Album) => void
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp outside AppContext')
  return ctx
}
