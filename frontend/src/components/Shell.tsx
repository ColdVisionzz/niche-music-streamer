import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href, restoreScroll, useBackCloses, useRoute } from '../lib/router'
import { cx } from '../lib/format'
import { lazy } from '../lib/lazy'
import { useIsAdmin } from '../lib/admin'
import { PlayerBar } from './PlayerBar'
import { SidePanel, toggleQueue } from './SidePanel'
import { loopKey } from './Loop'
import { LyricsFull, openLyrics } from './LyricsFull'
import { openSound, Sound } from './Sound'
import { getHearts, setHeart } from '../lib/hearts'
import { SearchOverlay } from './SearchOverlay'
import { openShortcuts, PalettePicker, Shortcuts, shortcutsOpen } from './Shortcuts'
import { ListeningNow } from './ListeningNow'
import { JoinView, leaveRoom, startRoom, useTogether } from './Together'
import * as I from './Icons'
import { announce, TrackAnnouncer, usePageFocus } from './Announce'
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
const BlendView = lazy(() => import('../views/BlendView').then((m) => ({ default: m.BlendView })))
const TidyView = lazy(() => import('../views/TidyView').then((m) => ({ default: m.TidyView })))
const GuessView = lazy(() => import('../views/GuessView').then((m) => ({ default: m.GuessView })))
const BlendPage = lazy(() => import('../views/BlendView').then((m) => ({ default: m.BlendPage })))
const MapView = lazy(() => import('../views/MapView').then((m) => ({ default: m.MapView })))
const ThenView = lazy(() => import('../views/ThenView').then((m) => ({ default: m.ThenView })))
const BringView = lazy(() => import('../views/BringView').then((m) => ({ default: m.BringView })))
const OfflineView = lazy(() => import('../views/OfflineView').then((m) => ({ default: m.OfflineView })))
const WrappedView = lazy(() => import('../views/WrappedView').then((m) => ({ default: m.WrappedView })))
const ThemeDebugView = lazy(() => import('../views/ThemeDebugView').then((m) => ({ default: m.ThemeDebugView })))
import { useKeptSongs } from '../lib/offline'
import { useOnline } from '../lib/online'
import lib from './Library.module.css'

type NavItem = { key: string; label: string; icon: () => ReactNode }
const NAV: NavItem[] = [
  { key: 'home', label: 'home', icon: I.Home },
  { key: 'albums', label: 'albums', icon: I.Albums },
  { key: 'artists', label: 'artists', icon: I.Artists },
  { key: 'songs', label: 'songs', icon: I.Songs },
]
// The sidebar's second group, and the phone's "more" sheet: the same sections in both.
const EXTRA: NavItem[] = [
  { key: 'stats', label: 'stats', icon: I.Stats },
  { key: 'blend', label: 'blend', icon: I.Blend },
  { key: 'guess', label: 'guess', icon: I.Guess },
  { key: 'offline', label: 'offline', icon: () => <I.Keep /> },
  { key: 'wishlist', label: 'wishlist', icon: I.Wishlist },
]
// Ratings are the owner's; the sidecar refuses writes from other accounts anyway.
const ADMIN: NavItem[] = [
  { key: 'admin', label: 'admin', icon: I.Settings },
  { key: 'import', label: 'import ratings', icon: I.Upload },
]

// The phone tab bar's links; search and "more" follow them. "more" holds the sections below.
// Home took the first tab and stats moved into "more", so the bar keeps six.
const TABS = NAV
const MORE = ['stats', 'blend', 'guess', 'offline', 'wishlist', 'admin', 'import']

/** The wordmark's mark: three level bars, the app's one logo. */
const Mark = () => (
  <svg className={s.mark} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 16v-4M12 16V8M17 16v-6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
  </svg>
)

/** The signed-in user as an initial in a circle, then the name. */
const Who = ({ name }: { name: string }) => (
  <span className={s.who}>
    <span className={s.avatar} aria-hidden="true">
      {name.slice(0, 1)}
    </span>
    <span className={s.whoName}>{name}</span>
  </span>
)

/** Pages reached from another: its place in the menu stays lit. */
const PARENT: Record<string, string> = { then: 'stats', wrapped: 'stats', bring: 'stats', album: 'albums', artist: 'artists', map: 'artists', tidy: 'admin' }
const isUnder = (section: string, key: string) => section === key || PARENT[section] === key

const navLink = (n: NavItem, section: string) => (
  <a key={n.key} href={href(n.key)} className={cx(s.navLink, isUnder(section, n.key) && s.active)} aria-current={section === n.key ? 'page' : undefined}>
    <n.icon />
    {n.label}
  </a>
)

export function Shell() {
  const route = useRoute()
  const section = route[0] ?? 'home'
  const online = useOnline()
  const keptSongs = Object.keys(useKeptSongs()).length
  const { client, signOut } = useApp()
  // The search overlay's starting text, or null when it is closed.
  const [search, setSearch] = useState<string | null>(null)
  useKeyboardShortcuts(search === null ? setSearch : undefined)
  // The admin sections are listed for admins only; the sidecar enforces it anyway.
  const isAdmin = useIsAdmin()
  const extra = isAdmin ? [...EXTRA, ...ADMIN] : EXTRA
  // Phones: the tab bar keeps the main sections; the rest of the sidebar sits behind "more".
  const [more, setMore] = useState(false)
  const inMore = MORE.some((k) => isUnder(section, k))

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
        <a className={s.wordmark} href={href('home')}>
          <Mark />
          <span className="cursor">niche music streamer</span>
        </a>
        <button className={s.searchButton} onClick={() => setSearch('')} aria-keyshortcuts="/">
          <I.Search />
          search
          <kbd aria-hidden="true">/</kbd>
        </button>
        {/* Scrolls on its own in a short window, so the account row stays put. */}
        <div className={s.sideScroll}>
          <nav className={s.nav} aria-label="Library">
            {NAV.map((n) => navLink(n, section))}
            <h2 className={cx('label', s.navGroup)}>more</h2>
            {extra.map((n) => navLink(n, section))}
          </nav>
          <ListeningNow variant="sidebar" />
        </div>
        <div className={s.account}>
          <Who name={client.credentials.username} />
          <Shortcuts />
          <button className="icon-button" aria-label="sign out" title="sign out" onClick={() => signOut()}>
            <I.SignOut />
          </button>
        </div>
      </aside>

      <main className={s.main} id="main" tabIndex={-1} ref={main}>
        {!online && <div className={s.offline}>{keptSongs ? (<span>you're offline. <a href={href('offline')}>what you kept</a> plays on.</span>) : "you're offline. browsing and playback resume when the connection returns."}</div>}
        <PageBoundary key={route.join('/')}>
          <Suspense fallback={null}>
            <RouteView route={route} />
          </Suspense>
        </PageBoundary>
      </main>

      <SidePanel />
      <LyricsFull />
      <Sound />
      <PlayerBar />

      <nav className={s.tabs} aria-label="Library">
        {TABS.map((n) => (
          <a key={n.key} href={href(n.key)} className={cx(s.tab, isUnder(section, n.key) && s.active)} aria-current={section === n.key ? 'page' : undefined}>
            <n.icon />
            {n.label}
          </a>
        ))}
        <button className={s.tab} onClick={() => setSearch('')}>
          <I.Search />
          search
        </button>
        <button className={cx(s.tab, inMore && s.active)} aria-haspopup="dialog" onClick={() => setMore(true)}>
          <I.More />
          more
        </button>
      </nav>
      {search !== null && <SearchOverlay initial={search} onClose={() => setSearch(null)} />}
      {more && <MoreSheet section={section} isAdmin={isAdmin} onClose={() => setMore(false)} />}
      <TrackAnnouncer />
    </div>
  )
}

/** The phone's "more" sheet: the sidebar's other sections and the account. */
function MoreSheet({ section, isAdmin, onClose }: { section: string; isAdmin?: boolean; onClose: () => void }) {
  const { client, signOut } = useApp()
  const { current } = usePlayer()
  const together = useTogether()
  const ref = useRef<HTMLDialogElement>(null)
  const leave = useBackCloses(() => ref.current?.close())
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const links = isAdmin ? [...EXTRA, ...ADMIN] : EXTRA
  return (
    <dialog ref={ref} className={lib.sheet} aria-label="More" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className={lib.sheetBody}>
        <nav className={s.moreNav} aria-label="More">
          {links.map((n) => (
            <a
              key={n.key}
              href={href(n.key)}
              className={cx(s.navLink, isUnder(section, n.key) && s.active)}
              aria-current={section === n.key ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault()
                // The same hash fires no hashchange: replacing would leave a dead Back entry.
                if (section !== n.key) leave('/' + n.key)
                ref.current?.close()
              }}
            >
              <n.icon />
              {n.label}
            </a>
          ))}
          {/* Once this sheet's Back entry is gone, or closing it would close the next. */}
          <button className={s.navLink} aria-haspopup="dialog" onClick={() => (addEventListener('popstate', openSound, { once: true }), ref.current?.close())}>
            <I.Faders />
            equalizer and loudness
          </button>
          <button className={s.navLink} disabled={!together && !current} onClick={() => (together ? leaveRoom() : startRoom(), ref.current?.close())}>
            <I.Together />
            {!together ? 'listen together' : together.role === 'host' ? 'close your room' : `leave ${together.host}’s room`}
          </button>
        </nav>
        <PalettePicker />
        <div className={s.moreAccount}>
          <Who name={client.credentials.username} />
          <button className="btn" onClick={() => signOut()}>
            <I.SignOut />
            sign out
          </button>
        </div>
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
      return id ? <AlbumView key={id} id={id} /> : <AlbumsView />
    case 'artists':
      return <ArtistsView />
    case 'artist':
      return id ? <ArtistView key={id} id={id} /> : <ArtistsView />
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
    case 'join':
      return <JoinView />
    case 'blend':
      return id ? <BlendPage key={id} who={id.toLowerCase()} /> : <BlendView />
    case 'bring':
      return <BringView />
    case 'offline':
      return <OfflineView />
    case 'wishlist':
      return <WishlistView />
    case 'tidy':
      return <TidyView />
    case 'guess':
      return <GuessView />
    case 'map':
      return <MapView />
    case 'then':
      return <ThenView key={id} at={id} />
    case 'wrapped':
      return <WrappedView key={id} year={id} />
    case 'debug':
      // Dev builds only; production drops the branch and the view with it.
      if (import.meta.env.DEV && id === 'theme') return <ThemeDebugView />
      return <HomeView />
    case undefined:
    case 'home':
    // Moved by Shell in a moment.
    case 'search':
    case 'playlists':
    case 'playlist':
    case 'lastfm':
    case 'perf':
      return <HomeView />
    default:
      return <NowhereView />
  }
}

/** A link that leads to no page: mistyped, or cut short. */
function NowhereView() {
  return (
    <section>
      <header className={lib.pageHead}>
        <h1 className={lib.pageTitle}>nothing here</h1>
      </header>
      <p>this link doesn't lead to a page.</p>
      <p>
        <a className="btn" href={href('home')}>
          go home
        </a>
      </p>
    </section>
  )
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
        case '[':
        case ']':
          loopKey(e.key, p)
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
