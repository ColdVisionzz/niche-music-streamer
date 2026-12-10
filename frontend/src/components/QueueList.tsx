import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import type { Song } from '../api/subsonic'
import { usePlayer } from '../player/PlayerContext'
import { moveInQueue, playNextTarget } from '../player/queue'
import { cx, formatPlays, formatTime } from '../lib/format'
import { href } from '../lib/router'
import { useTrackPlays } from '../lib/playcounts'
import { isManual, markManual, queueSections } from '../lib/queueOrigin'
import { isRadioSong, useRadio } from './Radio'
import { Cover } from './Cover'
import { Bars } from './TrackList'
import * as I from './Icons'
import s from './Player.module.css'
import l from './Library.module.css'

/** A pointer drag: row layout measured at the start, and the dragged row's top in list coordinates. */
interface Drag {
  from: number
  grab: number
  top: number
  tops: number[]
  heights: number[]
}

const EDGE = 48 // px from the list's top or bottom edge where a drag scrolls it
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Where a drag drops: the number of other rows whose middle is above the dragged row's middle. */
function dropIndex(d: Drag): number {
  const mid = d.top + d.heights[d.from]! / 2
  return d.tops.filter((t, j) => j !== d.from && t + d.heights[j]! / 2 < mid).length
}

/**
 * The Now Playing queue. Rows reorder by dragging their handle (Pointer Events,
 * so touch works; only the handle has touch-action: none), by keyboard on the handle
 * (Space/Enter lifts, arrows move, Space/Enter drops, Esc cancels), or from the row's menu
 * (play next, move to end). Quiet labels say where the upcoming tracks come from;
 * the played ones fold away under `# played (n)`. Folded rows stay in the list, hidden, so row
 * positions are queue indexes throughout.
 */
export function QueueList({ listRef }: { listRef: RefObject<HTMLOListElement | null> }) {
  const p = usePlayer()
  const plays = useTrackPlays()
  const [drag, setDrag] = useState<Drag>()
  const [lift, setLift] = useState<{ from: number; at: number }>()
  const [said, say] = useState('')
  const [menu, setMenu] = useState<string>()
  const pointerY = useRef(0)
  const radio = useRadio()
  const [unfolded, setUnfolded] = useState(() => sessionStorage.getItem('niche.queuePlayed') === 'open')
  const n = p.queue.length
  const folded = (i: number) => !unfolded && i < p.index
  // While the played rows are folded, nothing drops among them, where it would vanish.
  const lowest = (from: number) => (unfolded ? 0 : Math.min(from, p.index + 1))

  // Keys that survive a reorder (React then moves the rows), numbered per song for duplicates.
  const seen = new Map<string, number>()
  const rows = p.queue.map((song, i) => {
    const k = (seen.get(song.id) ?? 0) + 1
    seen.set(song.id, k)
    return { song, i, key: `${song.id}#${k}` }
  })
  // While a row is lifted by keyboard, show the order it would drop into, labels and all.
  const preview = lift ? moveInQueue({ queue: rows, index: p.index }, lift.from, lift.at) : { queue: rows, index: p.index }
  const shown = preview.queue
  const labels = new Map(queueSections(shown.map((r) => r.song), preview.index, isManual, isRadioSong, radio?.seed.name).map((x) => [x.from, x.label]))

  function measure(clientY: number, from: number): Drag | undefined {
    const el = listRef.current
    if (!el) return
    const items = [...el.querySelectorAll<HTMLElement>(':scope > [data-i]')]
    // Folded rows count as above everything, so a drop index stays a queue index.
    const tops = items.map((li) => (li.hidden ? -Infinity : li.offsetTop))
    const y = clientY - el.getBoundingClientRect().top + el.scrollTop
    return { from, grab: y - tops[from]!, top: tops[from]!, tops, heights: items.map((li) => li.offsetHeight) }
  }

  function follow(clientY: number) {
    const el = listRef.current
    if (!el) return
    const y = clientY - el.getBoundingClientRect().top + el.scrollTop
    setDrag((d) => d && { ...d, top: Math.max(0, Math.min(y - d.grab, el.scrollHeight - d.heights[d.from]!)) })
  }

  // Near the list's edges, scroll it each frame and keep the dragged row under the pointer. On a
  // phone the list has no scroller of its own: the page scrolls, between the screen's top
  // and the player bar.
  const dragging = !!drag
  useEffect(() => {
    if (!dragging) return
    let frame = requestAnimationFrame(function tick() {
      const el = listRef.current
      if (el) {
        const own = getComputedStyle(el).overflowY !== 'visible'
        const r = el.getBoundingClientRect()
        // the bar and tabs are 120 px plus the safe area on phones; measure them if that changes.
        const top = own ? r.top : Math.max(r.top, 0)
        const bottom = own ? r.bottom : Math.min(r.bottom, innerHeight - 160)
        const y = pointerY.current
        const v = y < top + EDGE ? -(top + EDGE - y) : y > bottom - EDGE ? y - (bottom - EDGE) : 0
        if (v) {
          const by = Math.max(-20, Math.min(20, v / 3))
          if (own) el.scrollTop += by
          else scrollBy(0, by)
          follow(y)
        }
      }
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [dragging])

  // React may move the focused handle while a lifted row changes place; keep focus on it.
  useLayoutEffect(() => {
    if (lift) listRef.current?.querySelector<HTMLElement>(`[data-handle="${lift.at}"]`)?.focus()
  }, [lift])

  function onPointerDown(e: PointerEvent<HTMLButtonElement>, i: number) {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    pointerY.current = e.clientY
    setLift(undefined)
    setDrag(measure(e.clientY, i))
  }
  function onPointerMove(e: PointerEvent) {
    if (!drag) return
    pointerY.current = e.clientY
    follow(e.clientY)
  }
  function onPointerUp() {
    if (!drag) return
    const to = Math.max(lowest(drag.from), dropIndex(drag))
    setDrag(undefined)
    if (to !== drag.from) {
      p.move(drag.from, to)
      say(`Moved to position ${to + 1} of ${n}`)
    }
  }

  function onHandleKey(e: KeyboardEvent, i: number, title: string) {
    const drop = e.key === ' ' || e.key === 'Enter'
    if (!lift) {
      if (!drop) return
      setLift({ from: i, at: i })
      say(`Lifted ${title}, position ${i + 1} of ${n}. Up and down arrows move it, Space drops it, Escape cancels.`)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const at = Math.max(lowest(lift.from), Math.min(n - 1, lift.at + (e.key === 'ArrowUp' ? -1 : 1)))
      setLift({ ...lift, at })
      say(`Moved to position ${at + 1} of ${n}`)
    } else if (drop) {
      setLift(undefined)
      p.move(lift.from, lift.at)
      say(`Dropped at position ${lift.at + 1} of ${n}`)
    } else if (e.key === 'Escape') {
      setLift(undefined)
      say(`Cancelled. Back at position ${lift.from + 1} of ${n}`)
    } else return
    // Handled here, so the global shortcuts (seek, volume) skip it: they check defaultPrevented.
    e.preventDefault()
  }

  const open = menu ? rows.find((r) => r.key === menu) : undefined

  // A drag shifts the rows between the old and new place by the dragged row's height.
  const to = drag && Math.max(lowest(drag.from), dropIndex(drag))
  const shift = (i: number) => {
    if (!drag || to === undefined || i === drag.from || reducedMotion()) return undefined
    const h = drag.heights[drag.from]!
    if (drag.from < i && i <= to) return `translateY(${-h}px)`
    if (to <= i && i < drag.from) return `translateY(${h}px)`
  }
  // A label just above row i moves with the rows around it.
  const shiftLabel = (i: number) => {
    if (!drag || to === undefined || reducedMotion()) return undefined
    const h = drag.heights[drag.from]!
    if (drag.from < i && i <= to) return { transform: `translateY(${-h}px)` }
    if (to < i && i <= drag.from) return { transform: `translateY(${h}px)` }
  }
  const fold = () => {
    sessionStorage.setItem('niche.queuePlayed', unfolded ? 'closed' : 'open')
    setUnfolded(!unfolded)
  }
  // The placeholder line: where the row lands (shifting) or the boundary it drops at (reduced motion).
  let line: number | undefined
  if (drag && to !== undefined && to !== drag.from) {
    const below = to > drag.from
    line = drag.tops[to]! + (below ? drag.heights[to]! - (reducedMotion() ? 0 : drag.heights[drag.from]!) : 0)
  }

  return (
    <>
      {p.index > 0 && (
        <button className={cx('label', s.queueLabel, s.queueFold)} aria-expanded={unfolded} onClick={fold}>
          played ({p.index}) {unfolded ? '▾' : '▸'}
        </button>
      )}
      <ol className={cx(s.queueList, drag && s.queueDragging)} ref={listRef}>
        {shown.map(({ song, i, key }, pos) => (
          <Fragment key={key}>
            {labels.has(pos) && (
              <li className={cx('label', s.queueLabel)} role="presentation" style={shiftLabel(pos)}>
                {labels.get(pos)}
              </li>
            )}
            <li
              data-i={i}
              hidden={folded(i)}
              className={cx(s.queueItem, i === p.index && s.queueCurrent, i < p.index && s.queuePlayed, (drag?.from === i || lift?.from === i) && s.queueLifted)}
              style={drag ? { transform: drag.from === i ? `translateY(${drag.top - drag.tops[i]!}px)` : shift(i) } : undefined}
            >
              <button
                className={s.queueHandle}
                data-handle={pos}
                aria-label={`Reorder ${song.title}`}
                title="Drag to reorder"
                aria-pressed={lift?.from === i}
                onPointerDown={(e) => onPointerDown(e, i)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={() => setDrag(undefined)}
                onKeyDown={(e) => onHandleKey(e, i, song.title)}
                onBlur={(e) => lift && e.relatedTarget && (setLift(undefined), say('Cancelled'))}
              >
                <I.Grip />
              </button>
              <QueueRow song={song} i={i} plays={plays?.(song)} />
              <button className="icon-button" aria-label={`More actions for ${song.title}`} aria-haspopup="dialog" onClick={() => setMenu(key)}>
                <I.More />
              </button>
            </li>
          </Fragment>
        ))}
        {line !== undefined && <li className={s.queuePlaceholder} style={{ top: line }} aria-hidden />}
      </ol>
      <p className="sr-only" aria-live="assertive">
        {said}
      </p>
      {/* Outside the <ol>: its children are the rows and their labels; measure() and the open-scroll find rows by data-i. */}
      {open && <QueueMenu song={open.song} i={open.i} say={say} onClose={() => setMenu(undefined)} />}
    </>
  )
}

/** A queue row's actions, as the same <dialog> sheet as TrackActions. Reads the live index, so it stays right if a track ends while open. */
function QueueMenu({ song, i, say, onClose }: { song: Song; i: number; say: (s: string) => void; onClose: () => void }) {
  const p = usePlayer()
  const ref = useRef<HTMLDialogElement>(null)
  const n = p.queue.length
  const current = i === p.index
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  // Also clears the parent's state directly: a removal can unmount this before the dialog's close event fires.
  const close = () => (ref.current?.close(), onClose())
  const moveTo = (to: number, message: string) => () => {
    p.move(i, to)
    say(message)
    close()
  }

  return (
    <dialog ref={ref} className={l.sheet} onClose={onClose} onClick={(e) => e.target === ref.current && close()}>
      <div className={l.sheetBody}>
        <p className="label">{current ? 'Now playing' : `Queue · ${i + 1} of ${n}`}</p>
        <div>
          <h2 className={l.sheetTitle}>{song.title}</h2>
          <p className={s.faint}>{song.artist}</p>
        </div>
        <div className={s.queueMenu}>
          {!current && (
            <button className="btn" onClick={() => (p.playAt(i), close())}>
              Play now
            </button>
          )}
          {!current && i !== p.index + 1 && (
            <button className="btn" onClick={() => (markManual(song), moveTo(playNextTarget(i, p.index), `${song.title} plays next`)())}>
              Play next
            </button>
          )}
          {!current && i !== n - 1 && (
            <button className="btn" onClick={moveTo(n - 1, `Moved ${song.title} to the end of the queue`)}>
              Move to end
            </button>
          )}
          <a className="btn" href={href('album', song.albumId)} onClick={close}>
            Go to album
          </a>
          {song.artistId && (
            <a className="btn" href={href('artist', song.artistId)} onClick={close}>
              Go to artist
            </a>
          )}
          {!current && (
            <button className="btn" onClick={() => (p.removeAt(i), say(`Removed ${song.title}`), close())}>
              Remove from queue
            </button>
          )}
        </div>
      </div>
    </dialog>
  )
}

function QueueRow({ song, i, plays }: { song: Song; i: number; plays: number | undefined }) {
  const p = usePlayer()
  return (
    <button className={s.queueMain} onClick={() => (i === p.index ? p.toggle() : p.playAt(i))}>
      <Cover id={song.coverArt} albumId={song.albumId} size={40} className={s.queueArt} />
      <span className={s.queueText}>
        <span>{song.title}</span>
        <span className={s.faint}>{song.artist}</span>
      </span>
      <span className={s.queuePlays}>{formatPlays(plays)}</span>
      <span className={s.time}>{i === p.index && p.playing ? <Bars /> : formatTime(song.duration)}</span>
    </button>
  )
}
