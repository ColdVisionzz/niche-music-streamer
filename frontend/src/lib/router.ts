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

/** Where this history entry was scrolled to when we left it, or 0 for a new one. */
export const savedScroll = () => scrollByKey.get(current) ?? 0

/** Open Now Playing, or close it back to the page it was opened from. */
export function toggleNowPlaying(onNow: boolean) {
  if (!onNow) navigate('/now')
  else if ((history.state as Entry | null)?.back) history.back()
  else navigate('/albums')
}
