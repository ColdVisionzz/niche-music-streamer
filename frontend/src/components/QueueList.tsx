import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import type { Song } from '../api/subsonic'
import { usePlayer } from '../player/PlayerContext'
import { moveInQueue } from '../player/queue'
import { cx, formatPlays, formatTime } from '../lib/format'
import { useTrackPlays } from '../lib/playcounts'
import { Cover } from './Cover'
import { Bars } from './TrackList'
import * as I from './Icons'
import s from './Player.module.css'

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
 * (Space/Enter lifts, arrows move, Space/Enter drops, Esc cancels), or by the move buttons.
 */
export function QueueList({ listRef }: { listRef: RefObject<HTMLOListElement | null> }) {
  const p = usePlayer()
  const plays = useTrackPlays()
  const [drag, setDrag] = useState<Drag>()
  const [lift, setLift] = useState<{ from: number; at: number }>()
  const [said, say] = useState('')
  const pointerY = useRef(0)
  const n = p.queue.length

  // Keys that survive a reorder (React then moves the rows), numbered per song for duplicates.
  const seen = new Map<string, number>()
  const rows = p.queue.map((song, i) => {
    const k = (seen.get(song.id) ?? 0) + 1
    seen.set(song.id, k)
    return { song, i, key: `${song.id}#${k}` }
  })
  // While a row is lifted by keyboard, show the order it would drop into.
  const shown = lift ? moveInQueue({ queue: rows, index: -1 }, lift.from, lift.at).queue : rows

  function measure(clientY: number, from: number): Drag | undefined {
    const el = listRef.current
    if (!el) return
    const items = [...el.children].slice(0, n) as HTMLElement[]
    const tops = items.map((li) => li.offsetTop)
    const y = clientY - el.getBoundingClientRect().top + el.scrollTop
    return { from, grab: y - tops[from]!, top: tops[from]!, tops, heights: items.map((li) => li.offsetHeight) }
  }

  function follow(clientY: number) {
    const el = listRef.current
    if (!el) return
    const y = clientY - el.getBoundingClientRect().top + el.scrollTop
    setDrag((d) => d && { ...d, top: Math.max(0, Math.min(y - d.grab, el.scrollHeight - d.heights[d.from]!)) })
  }

  // Near the list's edges, scroll it each frame and keep the dragged row under the pointer.
  const dragging = !!drag
  useEffect(() => {
    if (!dragging) return
    let frame = requestAnimationFrame(function tick() {
      const el = listRef.current
      if (el) {
        const r = el.getBoundingClientRect()
        const y = pointerY.current
        const v = y < r.top + EDGE ? -(r.top + EDGE - y) : y > r.bottom - EDGE ? y - (r.bottom - EDGE) : 0
        if (v) {
          el.scrollTop += Math.max(-20, Math.min(20, v / 3))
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
    const to = dropIndex(drag)
    setDrag(undefined)
    if (to !== drag.from) {
      p.move(drag.from, to)
      say(`Moved to position ${to + 1} of ${n}`)
    }
  }

  function moveBy(i: number, delta: number) {
    const to = i + delta
    if (to < 0 || to >= n) return
    p.move(i, to)
    say(`Moved to position ${to + 1} of ${n}`)
  }

  function onHandleKey(e: KeyboardEvent, i: number, title: string) {
    const drop = e.key === ' ' || e.key === 'Enter'
    if (!lift) {
      if (!drop) return
      setLift({ from: i, at: i })
      say(`Lifted ${title}, position ${i + 1} of ${n}. Up and down arrows move it, Space drops it, Escape cancels.`)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const at = Math.max(0, Math.min(n - 1, lift.at + (e.key === 'ArrowUp' ? -1 : 1)))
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

  // A drag shifts the rows between the old and new place by the dragged row's height.
  const to = drag && dropIndex(drag)
  const shift = (i: number) => {
    if (!drag || to === undefined || i === drag.from || reducedMotion()) return undefined
    const h = drag.heights[drag.from]!
    if (drag.from < i && i <= to) return `translateY(${-h}px)`
    if (to <= i && i < drag.from) return `translateY(${h}px)`
  }
  // The placeholder line: where the row lands (shifting) or the boundary it drops at (reduced motion).
  let line: number | undefined
  if (drag && to !== undefined && to !== drag.from) {
    const below = to > drag.from
    line = drag.tops[to]! + (below ? drag.heights[to]! - (reducedMotion() ? 0 : drag.heights[drag.from]!) : 0)
  }

  return (
    <>
      <ol className={cx(s.queueList, drag && s.queueDragging)} ref={listRef}>
        {shown.map(({ song, i, key }, pos) => (
          <li
            key={key}
            className={cx(s.queueItem, i === p.index && s.queueCurrent, i < p.index && s.queuePlayed, (drag?.from === i || lift?.from === i) && s.queueLifted)}
            style={drag ? { transform: drag.from === i ? `translateY(${drag.top - drag.tops[i]!}px)` : shift(i) } : undefined}
          >
            <button
              className={s.queueHandle}
              data-handle={pos}
              aria-label={`Reorder ${song.title}`}
              aria-pressed={lift?.from === i}
              onPointerDown={(e) => onPointerDown(e, i)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => setDrag(undefined)}
              onKeyDown={(e) => onHandleKey(e, i, song.title)}
              onBlur={(e) => lift && e.relatedTarget && (setLift(undefined), say('Cancelled'))}
            >
              ⋮⋮
            </button>
            <QueueRow song={song} i={i} plays={plays?.(song)} />
            <span className={s.queueMove}>
              <button className="icon-button" aria-label={`Move ${song.title} up`} disabled={i === 0} onClick={() => moveBy(i, -1)}>
                ↑
              </button>
              <button className="icon-button" aria-label={`Move ${song.title} down`} disabled={i === n - 1} onClick={() => moveBy(i, 1)}>
                ↓
              </button>
            </span>
            {i !== p.index && (
              <button className="icon-button" aria-label={`Remove ${song.title} from queue`} onClick={() => p.removeAt(i)}>
                <I.Close />
              </button>
            )}
          </li>
        ))}
        {line !== undefined && <li className={s.queuePlaceholder} style={{ top: line }} aria-hidden />}
      </ol>
      <p className="sr-only" aria-live="assertive">
        {said}
      </p>
    </>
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
