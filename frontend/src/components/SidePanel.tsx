import { useSyncExternalStore } from 'react'
import { usePlayer } from '../player/PlayerContext'
import { href, toggleNowPlaying, useRoute } from '../lib/router'
import { commands } from '../lib/commands'
import { useMenu } from '../lib/useMenu'
import { useTrackStats } from '../lib/playcounts'
import { Credit } from './Credit'
import { Cover } from './Cover'
import { Facts, NowPanel } from './NowPanel'
import { HeartButton } from './TrackList'
import p from './Player.module.css'
import s from './Shell.module.css'

// The side panel: on a wide screen, what's playing beside the page. Open or
// closed is remembered; below WIDE the same button, key and command open Now Playing instead.
const KEY = 'niche.panel'
const WIDE = '(min-width: 1280px)'
let open = localStorage.getItem(KEY) === '1'
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
const subscribeWide = (cb: () => void) => {
  const m = matchMedia(WIDE)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
const isWide = () => matchMedia(WIDE).matches

export const usePanelOpen = () => useSyncExternalStore(subscribe, () => open)
export const useWide = () => useSyncExternalStore(subscribeWide, isWide)

function togglePanel() {
  open = !open
  localStorage.setItem(KEY, open ? '1' : '')
  subscribers.forEach((cb) => cb())
}

/** The player bar's queue button and the `\` key: the side panel on a wide screen, else Now Playing (or back from it). */
export function toggleQueue(onNow = /^#\/?now(\/|\?|$)/.test(location.hash)) {
  if (isWide() && !onNow) togglePanel()
  else toggleNowPlaying(onNow)
}

commands.push({
  id: 'panel',
  title: 'panel',
  keywords: ['side panel', 'queue', 'lyrics'],
  run: (c) => {
    if (!c.player.current) return 'nothing is playing'
    if (isWide()) togglePanel()
    else c.go('/now')
  },
})

export function SidePanel() {
  const { current: song } = usePlayer()
  const stats = useTrackStats()
  const isOpen = usePanelOpen()
  const menu = useMenu(() => song && { song })
  const wide = useWide()
  // Not over Now Playing, which shows all of it already.
  const onNow = useRoute()[0] === 'now'
  if (!song || !isOpen || !wide || onNow) return null
  return (
    <aside className={s.side} aria-label="Now playing">
      <div className={s.sideHead} {...menu}>
        <a className={s.sideArt} href={href('now')} aria-label="Open now playing">
          <Cover id={song.coverArt} albumId={song.albumId} size={160} />
        </a>
        <div className={s.sideText}>
          <p className={s.sideTitle}>{song.title}</p>
          <p className={s.sideAlbum}>
            <a href={href('album', song.albumId)}>{song.album}</a>
          </p>
          <p className={s.sideBy}><Credit of={song} /></p>
        </div>
        <HeartButton song={song} />
      </div>
      <Facts song={song} stat={stats?.(song)} />
      <NowPanel className={p.sideQueue} />
    </aside>
  )
}
