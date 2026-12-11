import { Component, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href, restoreScroll, useBackCloses, useRoute } from '../lib/router'
import { cx } from '../lib/format'
import { lazy } from '../lib/lazy'
import { useIsAdmin } from '../lib/admin'
import { PlayerBar } from './PlayerBar'
import { SidePanel, toggleQueue } from './SidePanel'
import { LyricsFull, openLyrics } from './LyricsFull'
import { getHearts, setHeart } from '../lib/hearts'
import { SearchOverlay } from './SearchOverlay'
import { openShortcuts, PalettePicker, Shortcuts, shortcutsOpen } from './Shortcuts'
import { ListeningNow } from './ListeningNow'
import { announce, Announcer, TrackAnnouncer, usePageFocus } from './Announce'
import { HomeView } from '../views/HomeView'
import { AlbumsView } from '../views/AlbumsView'
import { AlbumView } from '../views/AlbumView'
import { ArtistsView } from '../views/ArtistsView'
import { ArtistView } from '../views/ArtistView'
import { SongsView } from '../views/SongsView'
import { NowPlayingView } from '../views/NowPlayingView'
import s from './Shell.module.css'

// Sections most visits never open load on demand, so the first screen downloads less.
const StatsView = lazy(() => import('../views/StatsView').then((m) => ({ default: m.StatsView })))
const AdminView = lazy(() => import('../views/AdminView').then((m) => ({ default: m.AdminView })))
const ImportView = lazy(() => import('../views/ImportView').then((m) => ({ default: m.ImportView })))
const WishlistView = lazy(() => import('../views/WishlistView').then((m) => ({ default: m.WishlistView })))
const WrappedView = lazy(() => import('../views/WrappedView').then((m) => ({ default: m.WrappedView })))
const ThemeDebugView = lazy(() => import('../views/ThemeDebugView').then((m) => ({ default: m.ThemeDebugView })))
import lib from './Library.module.css'

const NAV = [
  { key: 'home', label: 'home' },
  { key: 'albums', label: 'albums' },
  { key: 'artists', label: 'artists' },
  { key: 'songs', label: 'songs' },
  { key: 'stats', label: 'stats' },
  { key: 'wishlist', label: 'wishlist' },
]

// The phone tab bar's links; search and "more" follow them. "more" holds the sections below.
// Home took the first tab and stats moved into "more", so the bar keeps six.
const TABS = ['home', 'albums', 'artists', 'songs']
const MORE = ['stats', 'wishlist', 'admin', 'import']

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
  const section = route[0] ?? 'home'
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine)
  const { client, signOut } = useApp()
  // The search overlay's starting text, or null when it is closed.
  const [search, setSearch] = useState<string | null>(null)
  useKeyboardShortcuts(search === null ? setSearch : undefined)
  // The admin tab is appended for admins only; the sidecar enforces it anyway.
  const isAdmin = useIsAdmin()
  const nav = isAdmin ? [...NAV, { key: 'admin', label: 'admin' }] : NAV
  // Phones: the tab bar keeps the main sections; the rest of the sidebar sits behind "more".
  const [more, setMore] = useState(false)
  const inMore = MORE.includes(section)

  // #/search still works as a link: it opens the overlay over home.
  useEffect(() => {
    if (section !== 'search') return
    history.replaceState(history.state, '', '#/home')
    dispatchEvent(new HashChangeEvent('hashchange'))
    setSearch('')
  }, [section])

  // Playlists were removed and the Last.fm tab became stats: old
  // links land on the stats tab. The perf tab became admin.
  useEffect(() => {
    if (section === 'playlists' || section === 'playlist' || section === 'lastfm') location.replace('#/stats')
    if (section === 'perf') location.replace('#/admin')
  }, [section])

  useEffect(() => restoreScroll(), [route.join('/')])
  const main = useRef<HTMLElement>(null)
  usePageFocus(route.join('/'), main)

  return (
    <div className={s.shell}>
      {/* Not href="#main": the router would take it for a page. */}
      <a className={s.skip} href="#main" onClick={(e) => (e.preventDefault(), main.current?.focus())}>
        skip to main content
      </a>
      <aside className={s.sidebar}>
        <a className={cx(s.wordmark, 'cursor')} href={href('home')}>
          niche music streamer
        </a>
        <button className={cx('btn', s.searchButton)} onClick={() => setSearch('')} aria-keyshortcuts="/">
          / search
        </button>
        <nav className={s.nav} aria-label="Library">
          {nav.map((n) => (
            <a key={n.key} href={href(n.key)} className={cx(s.navLink, section === n.key && s.active)} aria-current={section === n.key ? 'page' : undefined}>
              {n.label}
            </a>
          ))}
        </nav>
        <ListeningNow variant="sidebar" />
        <div className={s.account}>
          <Shortcuts />
          {/* Ratings are the owner's; the sidecar refuses writes from other accounts. */}
          {isAdmin && (
            <a className="link-button" href={href('import')}>
              import ratings
            </a>
          )}
          <span>{client.credentials.username}</span>
          <button className="link-button" onClick={() => signOut()}>
            Sign out
          </button>
        </div>
      </aside>

      <main className={s.main} id="main" tabIndex={-1} ref={main}>
        {!online && <div className={s.offline}>You are offline. Browsing and playback resume when the connection returns.</div>}
        <PageBoundary key={route.join('/')}>
          <Suspense fallback={null}>
            <RouteView route={route} />
          </Suspense>
        </PageBoundary>
      </main>

      <SidePanel />
      <LyricsFull />
      <PlayerBar />

      <nav className={s.tabs} aria-label="Library">
        {TABS.map((key) => (
          <a key={key} href={href(key)} className={cx(s.tab, section === key && s.active)} aria-current={section === key ? 'page' : undefined}>
            {key}
          </a>
        ))}
        <button className={s.tab} onClick={() => setSearch('')}>
          search
        </button>
        <button className={cx(s.tab, inMore && s.active)} aria-haspopup="dialog" onClick={() => setMore(true)}>
          more
        </button>
      </nav>
      {search !== null && <SearchOverlay initial={search} onClose={() => setSearch(null)} />}
      {more && <MoreSheet section={section} isAdmin={isAdmin} onClose={() => setMore(false)} />}
      <Announcer />
      <TrackAnnouncer />
    </div>
  )
}

/** The phone's "more" sheet: the sidebar's other sections and the account. */
function MoreSheet({ section, isAdmin, onClose }: { section: string; isAdmin?: boolean; onClose: () => void }) {
  const { client, signOut } = useApp()
  const ref = useRef<HTMLDialogElement>(null)
  const leave = useBackCloses(() => ref.current?.close())
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const links = [{ key: 'stats', label: 'stats' }, { key: 'wishlist', label: 'wishlist' }, ...(isAdmin ? [{ key: 'admin', label: 'admin' }, { key: 'import', label: 'import ratings' }] : [])]
  return (
    <dialog ref={ref} className={lib.sheet} aria-label="More" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className={lib.sheetBody}>
        <nav className={s.moreNav} aria-label="More">
          {links.map((n) => (
            <a
              key={n.key}
              href={href(n.key)}
              className={cx(s.moreLink, section === n.key && s.active)}
              aria-current={section === n.key ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault()
                // The same hash fires no hashchange: replacing would leave a dead Back entry.
                if (section !== n.key) leave('/' + n.key)
                ref.current?.close()
              }}
            >
              {n.label}
            </a>
          ))}
        </nav>
        <PalettePicker />
        <p className={s.moreAccount}>
          <span>signed in as {client.credentials.username}</span>
          <button className="btn" onClick={() => signOut()}>
            sign out
          </button>
        </p>
      </div>
    </dialog>
  )
}

/**
 * A page that throws (a chunk gone after a deploy) shows a line and a reload, instead of
 * taking the whole app down: the player bar, outside it, keeps playing. Keyed by route, so
 * going elsewhere tries again.
 */
class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className={lib.status} role="alert">
        <p>couldn't load this page.</p>
        <button className="btn" onClick={() => location.reload()}>
          reload
        </button>
      </div>
    )
  }
}

function RouteView({ route }: { route: string[] }) {
  const [section, id] = route
  switch (section) {
    case 'albums':
      return <AlbumsView />
    case 'album':
      return <AlbumView key={id} id={id!} />
    case 'artists':
      return <ArtistsView />
    case 'artist':
      return <ArtistView key={id} id={id!} />
    case 'songs':
      return <SongsView />
    case 'stats':
      return <StatsView />
    case 'admin':
      return <AdminView />
    case 'now':
      return <NowPlayingView />
    case 'import':
      return <ImportView />
    case 'wishlist':
      return <WishlistView />
    case 'wrapped':
      return <WrappedView key={id} year={id} />
    case 'debug':
      // Dev builds only; production drops the branch and the view with it.
      if (import.meta.env.DEV && id === 'theme') return <ThemeDebugView />
      return <HomeView />
    default:
      return <HomeView />
  }
}

function isTextInput(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  return el instanceof HTMLInputElement && !['range', 'checkbox', 'button'].includes(el.type)
}

// How focus last moved: a pointer press, or Tab. Not :focus-visible, which Chrome turns on for a
// clicked button at the next key press (`\`, say), so Space would click it again.
let viaPointer = false
addEventListener('pointerdown', () => (viaPointer = true), true)
addEventListener('keydown', (e) => e.key === 'Tab' && (viaPointer = false), true)
/** Whether focus last moved by a pointer press rather than Tab: then Space is play / pause, not a click. */
export const focusedByPointer = () => viaPointer

// Keyboard-focused controls keep their native Space/arrow behaviour; mouse-focused ones don't,
// so Space still toggles playback after clicking a button.
function ownsKey(el: EventTarget | null, key: string) {
  if (!(el instanceof HTMLElement) || focusedByPointer()) return false
  if (el instanceof HTMLInputElement && el.type === 'range') return key !== ' '
  return key === ' ' && (el.tagName === 'BUTTON' || el.tagName === 'A' || el instanceof HTMLInputElement)
}

// The action sheets (album or track, more, a queue menu); full-screen lyrics keep Space as play/pause.
const sheetOpen = () => !!document.querySelector(`dialog[open].${lib.sheet}`)

/** Shortcuts outside text fields. `openSearch` is undefined while the search overlay is open. */
function useKeyboardShortcuts(openSearch?: (initial: string) => void) {
  const p = usePlayer()
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // A control that handled the key itself (the rating slider) keeps it; an open sheet (actions, more, a queue menu) keeps them all.
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !openSearch || shortcutsOpen() || sheetOpen()) return
      if (isTextInput(e.target)) {
        if (e.key === 'Escape') (e.target as HTMLElement).blur()
        return
      }
      // In an album grid or strip Space stays play/pause; the grid already took its arrows.
      if (ownsKey(e.target, e.key) && !(e.target as Element).closest('[data-roving]')) return
      // Shift+L likes or unlikes the playing track, Shift+Y shows its lyrics full screen;
      // other capitals, and these with nothing playing, still start a search.
      const letter = e.shiftKey ? e.key.toLowerCase() : ''
      if ((letter === 'l' || letter === 'y') && p.current) {
        e.preventDefault()
        if (letter === 'y') return openLyrics()
        const hearts = getHearts().songs // until they load, setHeart does nothing
        const on = !hearts?.[p.current.id]
        void setHeart(p.current, on)
        if (hearts) announce(`${on ? 'liked' : 'unliked'} ${p.current.title}`)
        return
      }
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
          openSearch('')
          break
        case '>':
          openSearch('>')
          break
        case '?':
          openShortcuts()
          break
        case '\\':
          if (p.current) toggleQueue()
          break
        default:
          // A letter or digit starts a search with that character.
          if (e.key.length > 2 || !/^[\p{L}\p{N}]$/u.test(e.key)) return
          openSearch(e.key)
      }
      e.preventDefault()
    }
    // Stop Space from also "clicking" a mouse-focused button on keyup.
    function onKeyUp(e: KeyboardEvent) {
      if (e.key === ' ' && !sheetOpen() && !isTextInput(e.target) && !ownsKey(e.target, ' ')) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [p, openSearch])
}
