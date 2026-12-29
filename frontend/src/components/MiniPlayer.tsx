import { useEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { usePlaybackTime, usePlayer } from '../player/PlayerContext'
import { commands } from '../lib/commands'
import { cx } from '../lib/format'
import { Cover } from './Cover'
import { HeartButton } from './TrackList'
import * as I from './Icons'
import s from './Player.module.css'

// The mini player: the playing track in a small always-on-top window, through
// the Document Picture-in-Picture API (Chromium). React renders into it with a portal; the
// window gets copies of the page's stylesheets and follows the theme on <html>.
declare global {
  interface Window {
    documentPictureInPicture?: { requestWindow(options: { width: number; height: number }): Promise<Window> }
  }
}

export const canMini = 'documentPictureInPicture' in window
let win: Window | null = null
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
const emit = () => subscribers.forEach((cb) => cb())
export const useMiniOpen = () => useSyncExternalStore(subscribe, () => !!win)

/** Opens the mini player, or closes it when open. Call from a click or key: the API needs one. */
export async function toggleMini() {
  if (win) return win.close()
  const pip = await window.documentPictureInPicture!.requestWindow({ width: 320, height: 320 })
  for (const node of document.head.querySelectorAll('style, link[rel="stylesheet"]')) pip.document.head.append(node.cloneNode(true))
  // The theme lives on <html> and <body> (lib/theme.ts): custom properties and color-scheme in their
  // style, data-tiers. Mirrored now and on every change, which is every frame of a fade, so the window fades with the page.
  const root = document.documentElement
  const mirror = () => {
    for (const { name, value } of root.attributes) if (name === 'style' || name.startsWith('data-')) pip.document.documentElement.setAttribute(name, value)
    pip.document.body.setAttribute('style', document.body.getAttribute('style') ?? '')
    for (const { name } of [...pip.document.documentElement.attributes]) if (!root.hasAttribute(name)) pip.document.documentElement.removeAttribute(name)
  }
  mirror()
  const observer = new MutationObserver(mirror)
  observer.observe(root, { attributes: true })
  observer.observe(document.body, { attributes: true, attributeFilter: ['style'] })
  pip.addEventListener('pagehide', () => {
    observer.disconnect()
    win = null
    emit()
  })
  win = pip
  emit()
}

commands.push({
  id: 'mini',
  title: 'mini player',
  keywords: ['pip', 'picture in picture', 'float'],
  run: (c) => {
    if (!canMini) return 'this browser has no floating windows; try Chrome or Edge'
    if (!c.player.current && !win) return 'nothing is playing'
    void toggleMini()
  },
})

/** Always mounted with the player bar: renders into the window while it's open, and closes it when the bar goes. */
export function MiniPlayer() {
  const open = useMiniOpen()
  useEffect(() => () => win?.close(), [])
  return open && win ? createPortal(<Mini doc={win.document} />, win.document.body) : null
}

function Mini({ doc }: { doc: Document }) {
  const p = usePlayer()
  const { position, duration } = usePlaybackTime()
  const song = p.current

  // The main page's shortcuts don't reach this window: Space and ←/→ (±10 s, Shift skips) here too.
  // Elements here belong to another window, so no instanceof checks.
  useEffect(() => {
    const ownsSpace = (e: KeyboardEvent) => (e.target as Element).matches?.(':focus-visible')
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === ' ' && !ownsSpace(e)) p.toggle()
      else if (e.key === 'ArrowRight') e.shiftKey ? p.next() : p.seekBy(10)
      else if (e.key === 'ArrowLeft') e.shiftKey ? p.previous() : p.seekBy(-10)
      else return
      e.preventDefault()
    }
    // Stop Space from also "clicking" a mouse-focused button on keyup.
    const onKeyUp = (e: KeyboardEvent) => void (e.key === ' ' && !ownsSpace(e) && e.preventDefault())
    doc.addEventListener('keydown', onKey)
    doc.addEventListener('keyup', onKeyUp)
    return () => {
      doc.removeEventListener('keydown', onKey)
      doc.removeEventListener('keyup', onKeyUp)
    }
  }, [doc, p])

  useEffect(() => void (doc.title = song ? `${song.title} — ${song.artist}` : 'niche'), [doc, song])

  if (!song) return null
  return (
    // Portal events bubble through React to the player bar, whose click opens Now Playing: not from here.
    <div className={s.pip} onClick={(e) => e.stopPropagation()}>
      <Cover id={song.coverArt} albumId={song.albumId} size={320} className={s.pipArt} />
      <div className={s.pipBody}>
        <div className={s.pipHead}>
          <span className={s.pipText}>
            <span className={s.pipTitle}>{song.title}</span>
            <span className={s.pipAlbum}>{song.album}</span>
            <span className={s.pipArtist}>{song.artist}</span>
          </span>
          <HeartButton song={song} />
        </div>
        <div className={cx(s.transport, s.pipTransport)}>
          <button className="icon-button" aria-label="Previous" onClick={p.previous}>
            <I.Prev />
          </button>
          <button className={cx(s.play, p.buffering && s.buffering)} aria-label={p.playing ? 'Pause' : 'Play'} onClick={p.toggle}>
            {p.playing ? <I.Pause /> : <I.Play />}
          </button>
          <button className="icon-button" aria-label="Next" onClick={p.next}>
            <I.Next />
          </button>
        </div>
      </div>
      <div className={s.pipProgress} style={{ transform: `scaleX(${duration ? position / duration : 0})` }} />
    </div>
  )
}
