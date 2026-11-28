import { createContext, useContext } from 'react'
import type { Client, Song } from './api/subsonic'

export interface AppContextValue {
  client: Client
  signOut: (reason?: string) => void
  notify: (message: string, tone?: 'info' | 'error') => void
  /** Opens the action sheet (play next, add to queue, add to playlist) for these songs. */
  openActions: (songs: Song[], title: string) => void
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp outside AppContext')
  return ctx
}
