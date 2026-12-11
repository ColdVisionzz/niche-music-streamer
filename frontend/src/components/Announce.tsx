import { useEffect, useRef, useState, type RefObject } from 'react'
import { usePlayer } from '../player/PlayerContext'

// One polite live region for the app: a page change nothing else reads out, and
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
 * After a page change, focus moves to the page's heading, so a screen reader reads it and Tab
 * starts from the page, not the link left behind. Not on the first load, nor while a dialog is
 * open (then the heading is announced instead). A page whose heading waits for its data gets
 * it when it shows, for 2 s or until you press a key or click; without one, main takes focus.
 * preventScroll keeps restoreScroll's place.
 */
export function usePageFocus(path: string, main: RefObject<HTMLElement | null>) {
  const first = useRef<string | undefined>(path)
  useEffect(() => {
    if (path === first.current) return
    first.current = undefined
    const root = main.current
    if (!root) return
    const user = ['keydown', 'pointerdown']
    // A lazy page shows after a pause; meanwhile Suspense keeps the old one, hidden.
    const heading = () => [...root.querySelectorAll('h1')].find((h) => h.getClientRects().length)
    const land = (el: HTMLElement) => {
      stop()
      const dialog = document.querySelector('dialog[open]')
      if (dialog && el !== root) announce(el.textContent ?? '')
      if (dialog) return
      if (el !== root) el.tabIndex = -1
      el.focus({ preventScroll: true })
    }
    const check = () => {
      const h = heading()
      if (h) land(h)
    }
    const watch = new MutationObserver(check)
    const timer = setTimeout(() => land(root), 2000)
    function stop() {
      watch.disconnect()
      clearTimeout(timer)
      for (const e of user) removeEventListener(e, stop, true)
    }
    watch.observe(root, { childList: true, subtree: true })
    for (const e of user) addEventListener(e, stop, true)
    check()
    return stop
  }, [path, main])
}
