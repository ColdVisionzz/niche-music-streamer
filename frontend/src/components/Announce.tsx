import { useEffect, useRef, useState, type RefObject } from 'react'
import { usePlayer } from '../player/PlayerContext'

// One polite live region for the app: the page you open, and
// the track that starts playing.
let say: (text: string) => void = () => {}

export function announce(text: string) {
  say(text)
}

/** The live region. Each message is a new node, so the same text twice is read twice. */
export function Announcer() {
  const [msg, setMsg] = useState({ text: '', n: 0 })
  useEffect(() => {
    say = (text) => setMsg((m) => ({ text, n: m.n + 1 }))
    return () => void (say = () => {})
  }, [])
  return (
    <p className="sr-only" aria-live="polite">
      <span key={msg.n}>{msg.text}</span>
    </p>
  )
}

/**
 * "now playing: title by artist" once a new track has been playing for a second, so skipping
 * through tracks reads only the one you stop on. Keyed on the track, so the radio adding songs
 * says nothing, and a restored queue (paused) neither.
 */
export function TrackAnnouncer() {
  const { current, playing } = usePlayer()
  const live = useRef(playing)
  live.current = playing
  useEffect(() => {
    if (!current) return
    const t = setTimeout(() => live.current && announce(`now playing: ${current.title} by ${current.artist}`), 1000)
    return () => clearTimeout(t)
  }, [current?.id])
  return null
}

/**
 * After a page change, focus moves to the page's heading and its text is announced, so a screen
 * reader says where you are and Tab starts from the page, not the link left behind. Not on the
 * first load; under an open dialog, only the announcement. A heading that waits for its data
 * gets focus when it shows, until you press a key or click, or 10 s pass; after 2 s without one,
 * main holds focus meanwhile. preventScroll keeps restoreScroll's place.
 */
export function usePageFocus(route: string, main: RefObject<HTMLElement | null>) {
  // Wrapped's year picker swaps only the year: the same page, like a ?query change.
  const path = route.split('/')[0] === 'wrapped' ? 'wrapped' : route
  const first = useRef<string | undefined>(path)
  useEffect(() => {
    // #/search becomes home under the search overlay: neither hop is a page to land on.
    if (path === first.current || path === 'search') return void (first.current = path)
    if (first.current === 'search') return void (first.current = path)
    first.current = undefined
    const root = main.current
    if (!root) return
    const user = ['keydown', 'pointerdown']
    const focus = (el: HTMLElement) => !document.querySelector('dialog[open]') && el.focus({ preventScroll: true })
    // A lazy page shows after a pause; meanwhile Suspense keeps the old one, hidden.
    const check = () => {
      const h = [...root.querySelectorAll('h1')].find((h) => h.getClientRects().length)
      if (!h) return
      stop()
      // Focus on the heading reads its name; say it only when a dialog keeps focus elsewhere.
      if (document.querySelector('dialog[open]')) announce(h.textContent ?? '')
      h.tabIndex = -1
      focus(h)
    }
    const watch = new MutationObserver(check)
    const hold = setTimeout(() => focus(root), 2000)
    const cap = setTimeout(stop, 10000)
    function stop() {
      watch.disconnect()
      clearTimeout(hold)
      clearTimeout(cap)
      for (const e of user) removeEventListener(e, stop, true)
    }
    watch.observe(root, { childList: true, subtree: true })
    for (const e of user) addEventListener(e, stop, true)
    check()
    return stop
  }, [path, main])
}
