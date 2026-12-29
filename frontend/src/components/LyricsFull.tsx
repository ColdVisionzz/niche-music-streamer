import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { usePlayer } from '../player/PlayerContext'
import { commands } from '../lib/commands'
import type { Lyrics as LyricsData } from '../lib/lrc'
import { useBackCloses } from '../lib/router'
import { showModal } from '../lib/modal'
import { Cover } from './Cover'
import * as I from './Icons'
import { LineButton, useActiveLine, useLyrics } from './Lyrics'
import s from './Player.module.css'

// Whether it's open: the full screen buttons (by the lyrics tab, in the player bar) and the `lyrics` command open it.
let open = false
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function setOpen(next: boolean) {
  open = next
  subscribers.forEach((cb) => cb())
}
export const openLyrics = () => setOpen(true)

// no `f` key; letters start a search (Shortcuts), so it's a command.
commands.push({
  id: 'lyrics',
  title: 'lyrics',
  keywords: ['full screen', 'sing along', 'karaoke'],
  run: (c) => {
    if (!c.player.current) return 'nothing is playing'
    // Once the search overlay's Back entry is gone, as for the shortcut sheet.
    addEventListener('popstate', openLyrics, { once: true })
  },
})

/** Always mounted in the shell; the overlay renders into the body while it's open. */
export function LyricsFull() {
  const isOpen = useSyncExternalStore(subscribe, () => open)
  return isOpen && createPortal(<Overlay />, document.body)
}

/** Lyrics full screen: big centred lines over the cover's colours. Esc or Back closes. */
function Overlay() {
  const ref = useRef<HTMLDialogElement>(null)
  const p = usePlayer()
  const song = p.current
  const lyrics = useLyrics(song, p.queue[p.index + 1])
  useBackCloses(() => ref.current?.close())
  useEffect(() => {
    const d = ref.current!
    showModal(d)
    // The dialog itself, not the close button, so Space stays play/pause.
    d.focus()
  }, [])
  return (
    <dialog ref={ref} className={s.full} tabIndex={-1} aria-label="Lyrics, full screen" onClose={() => setOpen(false)}>
      {song && (
        <div className={s.fullWash} aria-hidden>
          <Cover id={song.coverArt} albumId={song.albumId} size={300} />
        </div>
      )}
      <div className={s.fullHead}>
        <p>
          {song && (
            <>
              <b>{song.title}</b> <span className={s.faint}>{song.artist}</span>
            </>
          )}
        </p>
        <button className="icon-button" aria-label="Close lyrics" title="close (esc)" onClick={() => ref.current?.close()}>
          <I.Close />
        </button>
      </div>
      {!song ? (
        <p className={s.fullNone}>nothing is playing.</p>
      ) : !lyrics ? null : lyrics.synced ? (
        <Synced key={song.id} lyrics={lyrics} />
      ) : (
        <ol key={song.id} className={s.fullPlain} aria-label="Lyrics" tabIndex={0}>
          {lyrics.lines.map((line, i) => (
            <li key={i}>{line.text}</li>
          ))}
        </ol>
      )}
    </dialog>
  )
}

/** The line playing large in the middle, two either side fading out; the column glides between lines. */
function Synced({ lyrics }: { lyrics: LyricsData }) {
  const active = useActiveLine(lyrics)
  const stage = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const at = Math.max(0, active)
  // Sizes change at once, so the line's place is already final here. Measured again on resize:
  // the first pass can come before the dialog is shown, when everything measures 0.
  useLayoutEffect(() => {
    const box = stage.current!
    const ol = list.current!
    const place = () => {
      const row = ol.children[at] as HTMLElement | undefined
      if (!row || !box.clientHeight) return
      ol.style.transform = `translateY(${box.clientHeight / 2 - row.offsetTop - row.offsetHeight / 2}px)`
      // Only moves glide, not the first placing.
      requestAnimationFrame(() => (ol.dataset.placed = ''))
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(box)
    return () => observer.disconnect()
  }, [at])
  return (
    <div className={s.fullStage} ref={stage}>
      {/* A clicked line takes no focus, so Space after it still plays and pauses. */}
      <ol ref={list} className={s.fullLines} aria-label="Lyrics" onMouseDown={(e) => e.preventDefault()}>
        {lyrics.lines.map((line, i) => {
          const d = Math.abs(i - active)
          return (
            <li key={i} data-d={d > 2 ? undefined : d} aria-current={i === active || undefined}>
              <LineButton line={line} />
            </li>
          )
        })}
      </ol>
    </div>
  )
}
