import { Announcer } from './components/Announce'
import { useCallback, useMemo, useRef, useState } from 'react'
import { createClient, type Credentials } from './api/subsonic'
import { createNicheClient } from './api/niche'
import { AppContext, type AppContextValue } from './AppContext'
import { clearCaches, clearSession, loadSession, saveSession } from './session'
import { resetLibrary } from './lib/library'
import { resetSongs } from './lib/songs'
import { resetHearts } from './lib/hearts'
import { resetNowPlaying } from './lib/nowPlaying'
import { resetPlayHistory } from './lib/scrobbles'
import { resetPlayCounts } from './lib/playcounts'
import { resetResolvedPlays } from './lib/home'
import { resetAdmin } from './lib/admin'
import { listenedStore } from './lib/listened'
import { picksStore } from './lib/picks'
import { ratingsStore } from './lib/ratings'
import { resetRekey } from './lib/albumState'
import { resetPlaceholders } from './lib/placeholders'
import { PlayerProvider } from './player/PlayerContext'
import { PersistQueue } from './player/persist'
import { LoginView } from './views/LoginView'
import { Shell } from './components/Shell'
import { Toasts, type Toast } from './components/Toasts'
import { TrackActions, type ActionsFor } from './components/TrackActions'
import { RadioKeeper } from './components/Radio'
import { TogetherKeeper } from './components/Together'
import { JourneyKeeper } from './components/Journey'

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
    resetPlayHistory()
    resetPlayCounts()
    resetResolvedPlays()
    resetAdmin()
    resetRekey()
    resetPlaceholders()
    setCreds(null)
    setReason(why)
  }, [])

  if (!creds)
    return (
      <LoginView
        notice={reason}
        onSignedIn={(c, stay) => {
          saveSession(c, stay)
          setReason(undefined)
          setCreds(c)
        }}
      />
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
    () => ({
      client: createClient(creds, (err) => signOut(err.message)),
      niche: createNicheClient(creds, (err) => signOut(err.message)),
      signOut,
      notify,
      openActions: (songs, title) => setActions({ songs, title }),
      openAlbum: (album) => setActions({ album }),
    }),
    [creds, signOut, notify],
  )

  return (
    <AppContext.Provider value={value}>
      <PlayerProvider>
        <Shell />
        <RadioKeeper />
        <JourneyKeeper />
        <TogetherKeeper />
        <PersistQueue />
        {actions && <TrackActions of={actions} onClose={() => setActions(null)} />}
      </PlayerProvider>
      {/* Beside the shell, which Wrapped makes inert: the track that starts is still announced. */}
      <Announcer />
      <Toasts toasts={toasts} dismiss={dismiss} />
    </AppContext.Provider>
  )
}
