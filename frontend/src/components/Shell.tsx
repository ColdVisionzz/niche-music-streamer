import { useEffect, useSyncExternalStore } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href, navigate, useRoute } from '../lib/router'
import { cx } from '../lib/format'
import { PlayerBar } from './PlayerBar'
import { AlbumsView } from '../views/AlbumsView'
import { AlbumView } from '../views/AlbumView'
import { ArtistsView } from '../views/ArtistsView'
import { ArtistView } from '../views/ArtistView'
import { SongsView } from '../views/SongsView'
import { SearchView } from '../views/SearchView'
import { PlaylistsView } from '../views/PlaylistsView'
import { PlaylistView } from '../views/PlaylistView'
import { NowPlayingView } from '../views/NowPlayingView'
import s from './Shell.module.css'

const NAV = [
  { key: 'albums', label: 'Albums' },
  { key: 'artists', label: 'Artists' },
  { key: 'songs', label: 'Songs' },
  { key: 'playlists', label: 'Playlists' },
  { key: 'search', label: 'Search' },
]

const subscribeOnline = (cb: () => void) => {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}

export function Shell() {
  const route = useRoute()
  const section = route[0] ?? 'albums'
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine)
  const { client, signOut } = useApp()
  useKeyboardShortcuts()

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [route.join('/')])

  return (
    <div className={s.shell}>
      <aside className={s.sidebar}>
        <a className={cx(s.wordmark, 'cursor')} href={href('albums')}>
          niche music streamer
        </a>
        <nav className={s.nav} aria-label="Library">
          {NAV.map((n) => (
            <a key={n.key} href={href(n.key)} className={cx(s.navLink, section === n.key && s.active)} aria-current={section === n.key ? 'page' : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
        <div className={s.account}>
          <span>{client.credentials.username}</span>
          <button className="link-button" onClick={() => signOut()}>
            Sign out
          </button>
        </div>
      </aside>

      <main className={s.main}>
        {!online && <div className={s.offline}>You are offline. Browsing and playback resume when the connection returns.</div>}
        <RouteView route={route} />
      </main>

      <PlayerBar />

      <nav className={s.tabs} aria-label="Library">
        {NAV.map((n) => (
          <a key={n.key} href={href(n.key)} className={cx(s.tab, section === n.key && s.active)} aria-current={section === n.key ? 'page' : undefined}>
            {n.label}
          </a>
        ))}
      </nav>
    </div>
  )
}

function RouteView({ route }: { route: string[] }) {
  const [section, id] = route
  switch (section) {
    case 'album':
      return <AlbumView key={id} id={id!} />
    case 'artists':
      return <ArtistsView />
    case 'artist':
      return <ArtistView key={id} id={id!} />
    case 'songs':
      return <SongsView />
    case 'search':
      return <SearchView />
    case 'playlists':
      return <PlaylistsView />
    case 'playlist':
      return <PlaylistView key={id} id={id!} />
    case 'now':
      return <NowPlayingView />
    default:
      return <AlbumsView />
  }
}

function isTextInput(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  return el instanceof HTMLInputElement && !['range', 'checkbox', 'button'].includes(el.type)
}

// Keyboard-focused controls keep their native Space/arrow behaviour; mouse-focused ones don't,
// so Space still toggles playback after clicking a button.
function ownsKey(el: EventTarget | null, key: string) {
  if (!(el instanceof HTMLElement) || !el.matches(':focus-visible')) return false
  if (el instanceof HTMLInputElement && el.type === 'range') return key !== ' '
  return key === ' ' && (el.tagName === 'BUTTON' || el.tagName === 'A' || el instanceof HTMLInputElement)
}

function useKeyboardShortcuts() {
  const p = usePlayer()
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (isTextInput(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur()
        return
      }
      if (ownsKey(e.target, e.key)) return
      switch (e.key) {
        case ' ':
          p.toggle()
          break
        case 'ArrowRight':
          e.shiftKey ? p.next() : p.seekBy(10)
          break
        case 'ArrowLeft':
          e.shiftKey ? p.previous() : p.seekBy(-10)
          break
        case 'ArrowUp':
          p.setVolume(p.volume + 0.05)
          break
        case 'ArrowDown':
          p.setVolume(p.volume - 0.05)
          break
        case '/':
          navigate('/search')
          requestAnimationFrame(() => document.getElementById('search-input')?.focus())
          break
        default:
          return
      }
      e.preventDefault()
    }
    // Stop Space from also "clicking" a mouse-focused button on keyup.
    function onKeyUp(e: KeyboardEvent) {
      if (e.key === ' ' && !isTextInput(e.target) && !ownsKey(e.target, ' ')) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [p])
}
