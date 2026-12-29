import { Announcer } from './components/Announce'
import { useCallback, useMemo, useRef, useState } from 'react'
import { createClient, type Client, type Credentials } from './api/subsonic'
import { createNicheClient, type NicheClient } from './api/niche'
import { AppContext, type AppContextValue } from './AppContext'
import { clearCaches, clearSession, loadSession, saveSession } from './session'
import { resetLibrary } from './lib/library'
import { getAlbum, loadSongs, resetSongs } from './lib/songs'
import { native } from './lib/native'
import { isKept, OfflineKeeper } from './lib/offline'
import { resetHearts } from './lib/hearts'
import { resetNowPlaying } from './lib/nowPlaying'
import { resetPlayHistory } from './lib/scrobbles'
import { resetPlayCounts } from './lib/playcounts'
import { resetResolvedPlays } from './lib/home'
import { resetAdmin } from './lib/admin'
import { cancelSleep } from './lib/sleep'
import { resetBlends } from './lib/blends'
import { listenedStore } from './lib/listened'
import { laterStore } from './lib/later'
import { picksStore } from './lib/picks'
import { ratingsStore } from './lib/ratings'
import { resetRekey } from './lib/albumState'
import { resetPlaceholders } from './lib/placeholders'
import { applyTheme } from './lib/theme'
import { PlayerProvider } from './player/PlayerContext'
import { PersistQueue } from './player/persist'
import { LoginView } from './views/LoginView'
import { Shell } from './components/Shell'
import { Tooltip } from './components/Tooltip'
import { Toasts, type Toast } from './components/Toasts'
import { TrackActions, type ActionsFor } from './components/TrackActions'
import { RadioKeeper } from './components/Radio'
import { TogetherKeeper } from './components/Together'
import { JourneyKeeper } from './components/Journey'
import { SendKeeper } from './components/Send'
import { LoopKeeper } from './components/Loop'
import { HandoffKeeper } from './components/Handoff'
import { LaterKeeper } from './components/Later'
import { NotesKeeper } from './components/Notes'

const NONE: Toast[] = []

export function App() {
  const [creds, setCreds] = useState(loadSession)
  const [reason, setReason] = useState<string>()

  const signOut = useCallback((why?: string) => {
    clearSession()
    clearCaches()
    resetLibrary()
    resetSongs()
    resetHearts()
    resetNowPlaying()
    listenedStore.reset()
    ratingsStore.reset()
    picksStore.reset()
    laterStore.reset()
    resetPlayHistory()
    resetPlayCounts()
    resetResolvedPlays()
    resetAdmin()
    cancelSleep()
    resetBlends()
    resetRekey()
    resetPlaceholders()
    applyTheme(null) // the sign-in page in the palette chosen, not the last cover's
    setCreds(null)
    setReason(why)
  }, [])

  if (!creds)
    return (
      <>
        <LoginView
          notice={reason}
          onSignedIn={(c, stay) => {
            saveSession(c, stay)
            setReason(undefined)
            setCreds(c)
          }}
        />
        {/* For the notice of a newer app: it may be what makes signing in work again. */}
        <Toasts toasts={NONE} dismiss={() => {}} />
      </>
    )
  return <SignedIn key={creds.token} creds={creds} signOut={signOut} />
}

function SignedIn({ creds, signOut }: { creds: Credentials; signOut: (why?: string) => void }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [actions, setActions] = useState<ActionsFor | null>(null)
  const nextId = useRef(0)

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const notify = useCallback<AppContextValue['notify']>((message, tone = 'info', opts) => {
    const id = nextId.current++
    // The same message twice shows once, unless each has its own button (two undos for one title).
    setToasts((t) => [...t.filter((x) => x.action || opts?.action || x.message !== message), { id, message, tone, action: opts?.action }])
  }, [])

  const value = useMemo<AppContextValue>(
    () => {
      const server = createClient(creds, (err) => signOut(err.message))
      const sidecar = createNicheClient(creds, (err) => signOut(err.message))
      // What is kept on this device stands in: an album page without a connection, a song from here (public/sw.js, or in the Android app the app itself).
      const client: Client = { ...server, getAlbum: (id) => getAlbum(server, () => loadSongs(client), id) }
      const niche: NicheClient = { ...sidecar, streamUrl: (id) => sidecar.streamUrl(id) + (isKept(id) ? (native ? '&local=1' : '&kept=1') : '') }
      return {
        client,
        niche,
        signOut,
        notify,
        openActions: (songs, title, queue) => setActions({ songs, title, queue }),
        openAlbum: (album) => setActions({ album }),
      }
    },
    [creds, signOut, notify],
  )

  return (
    <AppContext.Provider value={value}>
      <PlayerProvider>
        <Shell />
        <RadioKeeper />
        <JourneyKeeper />
        <TogetherKeeper />
        <SendKeeper />
        <NotesKeeper />
        <LoopKeeper />
        <PersistQueue />
        <HandoffKeeper />
        <LaterKeeper />
        <OfflineKeeper />
        {actions && <TrackActions of={actions} onClose={() => setActions(null)} />}
      </PlayerProvider>
      {/* Beside the shell, which Wrapped makes inert: the track that starts is still announced. */}
      <Announcer />
      <Tooltip />
      <Toasts toasts={toasts} dismiss={dismiss} />
    </AppContext.Provider>
  )
}
