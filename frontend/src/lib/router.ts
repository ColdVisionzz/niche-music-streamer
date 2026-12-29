// Hash routing: #/album/123. No server config needed and no dependency.
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { pathOf } from './hash'

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export function useRoute(): string[] {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return pathOf(hash)
}

/** The current page's `?query`, kept in the hash: `#/albums?genre=shoegaze`. */
export function useQuery(): URLSearchParams {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return useMemo(() => new URLSearchParams(hash.split('?')[1] ?? ''), [hash])
}

/**
 * Change the current page's query. `push` makes a history entry, so Back undoes it (a chip);
 * otherwise the entry is replaced, so typing leaves no entry per keystroke. Either way the
 * path stays, so restoreScroll doesn't run.
 */
export function setQuery(params: URLSearchParams, push: boolean) {
  const q = params.toString()
  const next = location.hash.split('?')[0] + (q ? '?' + q : '')
  if (next === location.hash) return
  if (push) location.hash = next
  else {
    history.replaceState(history.state, '', next)
    dispatchEvent(new HashChangeEvent('hashchange'))
  }
}

export const href = (...parts: string[]) => '#/' + parts.map(encodeURIComponent).join('/')

export function navigate(path: string) {
  location.hash = path
}

// Every history entry gets a key in history.state. A new entry made inside the
// app also gets `back: true`, so we know Back stays in the app. Entries we
// return to keep their key, which restores their scroll position. This listener
// is added at import, before any useRoute subscriber, so it runs first.
type Entry = { key: number; back: boolean }
let nextKey = Date.now()
let current = stamp(false)
let lastY = 0
let lastHash = location.hash
const scrollByKey = new Map<number, number>()

function stamp(back: boolean): number {
  const st = history.state as Entry | null
  if (typeof st?.key === 'number') return st.key
  const key = nextKey++
  history.replaceState({ key, back } satisfies Entry, '')
  return key
}

if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
addEventListener('scroll', () => (lastY = scrollY), { passive: true })
function moved() {
  scrollByKey.set(current, lastY)
  current = stamp(true)
  lastHash = location.hash
}
addEventListener('hashchange', moved)
// Opening the URL that is already open (address bar, bookmark) adds an entry with no state and
// no hashchange, and Back over it lands on another key with the same hash: still a new entry.
addEventListener('popstate', () => {
  if (location.hash === lastHash && (history.state as Entry | null)?.key !== current) moved()
})

/**
 * Scroll to where this history entry was left (the top for a new one). A page whose data is
 * still loading changes height as it fills in, so keep putting it back as it grows, until the
 * user scrolls or 2 s pass. Returns a function that stops trying.
 */
export function restoreScroll(): () => void {
  const y = scrollByKey.get(current) ?? 0
  scrollTo(0, y)
  if (!y) return () => {}
  // Sections that load late (above or below) would move the page: hold the place until the user
  // takes over or 2 s pass, with scroll anchoring off so the browser doesn't move it either.
  const root = document.documentElement
  root.style.overflowAnchor = document.body.style.overflowAnchor = 'none'
  const user = ['wheel', 'touchstart', 'keydown']
  // A scrollbar drag or find-in-page fires none of `user`: a position that moved off where we
  // last put it means the user took over.
  let at = scrollY
  const grow = new ResizeObserver(() => {
    if (Math.abs(scrollY - at) > 1) return stop()
    scrollTo(0, y)
    at = scrollY
  })
  const timer = setTimeout(() => stop(), 2000)
  function stop() {
    grow.disconnect()
    clearTimeout(timer)
    root.style.overflowAnchor = document.body.style.overflowAnchor = ''
    for (const e of user) removeEventListener(e, stop)
  }
  grow.observe(document.body)
  for (const e of user) addEventListener(e, stop, { passive: true })
  return stop
}

/** Open Now Playing, or close it back to the page it was opened from. */
export function toggleNowPlaying(onNow: boolean) {
  if (!onNow) navigate('/now')
  else if ((history.state as Entry | null)?.back) history.back()
  else navigate('/home')
}

let nextOverlay = 1
/** The overlays open now, the topmost last: a menu can sit over the search. */
const overlays: number[] = []

/**
 * Back closes an open overlay instead of leaving the page under it. While it is
 * open, an entry with the same URL sits on top of history; Back pops it and calls `close`.
 * Closing it any other way goes back over that entry. No hash changes, so the router above
 * never sees it. Returns `leave`, for a link inside the overlay: it replaces the overlay's
 * entry, so Back from the new page returns to the page the overlay was opened over. Over another
 * overlay it first goes back to that one's entry and replaces it, and both close.
 */
export function useBackCloses(close: () => void) {
  const id = useRef(0)
  const live = useRef(false)
  const onClose = useRef(close)
  onClose.current = close
  useEffect(() => {
    live.current = true
    // StrictMode mounts twice: the second mount finds its entry already there.
    if (!id.current) id.current = nextOverlay++
    if ((history.state as { overlay?: number } | null)?.overlay !== id.current) history.pushState({ ...history.state, overlay: id.current }, '')
    const mine = id.current
    overlays.push(mine)
    // Open under another overlay whose entry is on top, it stays.
    const onPop = () => {
      const top = (history.state as { overlay?: number } | null)?.overlay
      if (top !== mine && !(top && overlays.indexOf(top) > overlays.indexOf(mine))) onClose.current()
    }
    // A link in an overlay above this one left for another page; a filter only changes the query.
    const opened = pathOf(location.hash).join('/')
    const onLeave = () => pathOf(location.hash).join('/') !== opened && onClose.current()
    addEventListener('popstate', onPop)
    addEventListener('hashchange', onLeave)
    return () => {
      live.current = false
      removeEventListener('popstate', onPop)
      removeEventListener('hashchange', onLeave)
      overlays.splice(overlays.indexOf(mine), 1)
      // Deferred, so a StrictMode remount can claim the entry first.
      setTimeout(() => !live.current && (history.state as { overlay?: number } | null)?.overlay === id.current && history.back())
    }
  }, [])
  // Not location.replace: WebKit (Safari, the app on Linux and Mac) does that later and with the
  // overlay's state still on the entry, so the clean-up above would go back from the new page.
  return (path: string) => {
    // Already on that page: back over every overlay's entry closes them all.
    if (location.hash === '#' + path) {
      const over = overlays.indexOf(id.current) + 1
      id.current = -1
      if (over) history.go(-over)
      return
    }
    const go = () => {
      history.replaceState(null, '', '#' + path)
      dispatchEvent(new HashChangeEvent('hashchange'))
    }
    const under = overlays.indexOf(id.current)
    if (under < 1) return go()
    // This one's entry goes here, not in the clean-up above.
    id.current = -1
    addEventListener('popstate', go, { once: true })
    history.go(-under)
  }
}
