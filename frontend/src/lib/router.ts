// Hash routing: #/album/123. No server config needed and no dependency.
import { useSyncExternalStore } from 'react'

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export function useRoute(): string[] {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return (hash.replace(/^#\/?/, '').split('?')[0] ?? '').split('/').filter(Boolean).map(decodeURIComponent)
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
addEventListener('hashchange', () => {
  scrollByKey.set(current, lastY)
  current = stamp(true)
})

/**
 * Scroll to where this history entry was left (the top for a new one). A page whose data is
 * still loading is too short at first, so keep trying as it grows, until it gets there, the
 * user scrolls, or 2 s pass. Returns a function that stops trying.
 */
export function restoreScroll(): () => void {
  const y = scrollByKey.get(current) ?? 0
  scrollTo(0, y)
  if (scrollY >= y) return () => {}
  const user = ['wheel', 'touchstart', 'keydown']
  const grow = new ResizeObserver(() => {
    scrollTo(0, y)
    if (scrollY >= y - 1) stop()
  })
  const timer = setTimeout(() => stop(), 2000)
  function stop() {
    grow.disconnect()
    clearTimeout(timer)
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
  else navigate('/albums')
}
