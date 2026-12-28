import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { moveInQueue, queueWindow, undoAt } from '../player/queue'
import { latestPlayer } from '../player/persist'
import { cx, formatPlays, formatTime } from '../lib/format'
import { href } from '../lib/router'
import { usePeople } from '../lib/library'
import { useSwipe } from '../lib/useSwipe'
import { useTrackPlays } from '../lib/playcounts'
import { isManual, noteOf, playNextFrom, queueSections } from '../lib/queueOrigin'
import { isRadioSong, useRadio } from './Radio'
import { CreditLine } from './Credit'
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
const PLAYED = 20 // played rows drawn while they are unfolded
const AHEAD = 150 // upcoming rows drawn, and how many more "+ N more" adds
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
 * (play next, move to end). A row goes by its menu, Delete on it, or a swipe left on touch, each
 * with an undo toast. Quiet labels say where the upcoming tracks come from;
 * the playing one sits under `now playing`, and the played ones fold away under `played (n)`. A queue can be the whole library (play on the
 * songs page), so only a window around the current track is drawn, and the rows are memoized:
 * a play/pause re-renders one row, not thousands. Rows carry their queue index in `data-i`.
 */
export function QueueList({ listRef }: { listRef: RefObject<HTMLOListElement | null> }) {
  const p = usePlayer()
  const { notify } = useApp()
  const plays = useTrackPlays()
  const [drag, setDrag] = useState<Drag>()
  const [lift, setLift] = useState<{ from: number; at: number }>()
  const [said, say] = useState('')
  const [menu, setMenu] = useState<string>()
  const [ahead, setAhead] = useState(AHEAD)
  const pointerY = useRef(0)
  const radio = useRadio()
  const [unfolded, setUnfolded] = useState(() => sessionStorage.getItem('niche.queuePlayed') === 'open')
  const n = p.queue.length
  // While the played rows are folded, nothing drops among them, where it would vanish.
  const lowest = (from: number) => (unfolded ? 0 : Math.min(from, p.index + 1))

  // Keys that survive a reorder (React then moves the rows), numbered per song for duplicates.
  const rows = useMemo(() => {
    const seen = new Map<string, number>()
    return p.queue.map((song, i) => {
      const k = (seen.get(song.id) ?? 0) + 1
      seen.set(song.id, k)
      return { song, i, key: `${song.id}#${k}` }
    })
  }, [p.queue])
  // While a row is lifted by keyboard, show the order it would drop into, labels and all.
  const preview = useMemo(() => (lift ? moveInQueue({ queue: rows, index: p.index }, lift.from, lift.at) : { queue: rows, index: p.index }), [rows, p.index, lift])
  const shown = preview.queue
  const station = radio?.seed.name
  const labels = useMemo(
    () => new Map(queueSections(shown.map((r) => r.song), preview.index, isManual, isRadioSong, station).map((x) => [x.from, x.label])),
    [shown, preview.index, station],
  )
  // The window holds still while a row is dragged or lifted, so the measured rows stay put; a lift
  // past its edge widens it.
  const win = useRef({ start: 0, end: 0 })
  if (!drag && !lift) win.current = queueWindow(n, p.index, unfolded ? PLAYED : 0, ahead)
  const start = Math.min(win.current.start, lift?.at ?? n)
  const end = Math.min(n, Math.max(win.current.end, lift ? lift.at + 1 : 0))

  function measure(clientY: number, from: number): Drag | undefined {
    const el = listRef.current
    if (!el) return
    // Rows outside the window count as above or below everything, so a drop index stays a queue index.
    const tops = Array.from({ length: n }, (_, j) => (j < start ? -Infinity : Infinity))
    const heights = Array<number>(n).fill(0)
    for (const li of el.querySelectorAll<HTMLElement>(':scope > [data-i]')) {
      tops[Number(li.dataset.i)] = li.offsetTop
      heights[Number(li.dataset.i)] = li.offsetHeight
    }
    const y = clientY - el.getBoundingClientRect().top + el.scrollTop
    return { from, grab: y - tops[from]!, top: tops[from]!, tops, heights }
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
    held.current = p.queue[i]
    setDrag(measure(e.clientY, i))
  }
  /** Moves the row that was picked up, wherever the queue has it now: a guest's song may have come in above it. */
  const held = useRef<Song>(undefined)
  function place(from: number, to: number) {
    const by = held.current ? p.queue.indexOf(held.current) - from : 0
    if (held.current && !p.queue.includes(held.current)) return
    p.move(from + by, Math.max(0, Math.min(p.queue.length - 1, to + by)))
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
      place(drag.from, to)
      say(`Moved to position ${to + 1} of ${n}`)
    }
  }

  /**
   * Removes row i, with `removed x [ undo ]`; undo puts the same entry back before the one that
   * followed it, or, if that is gone too, as many places from the current track as it was.
   * `focus`: the control to focus in the row that takes its place.
   */
  function remove(i: number, focus?: string) {
    const song = p.queue[i]
    if (!song || i === p.index) return
    const offset = i - p.index
    const next = p.queue[i + 1]
    p.removeAt(i)
    say(`Removed ${song.title}`)
    notify(`removed ${song.title}`, 'info', {
      action: {
        label: 'undo',
        run: () => {
          // This list may be gone by now (the side panel closed, another page): ask the always-mounted one.
          const q = latestPlayer() ?? p
          const n = q.queue.length
          // Appended, then moved: both apply to the latest queue, in order.
          q.enqueue([song])
          q.move(n, undoAt(q.queue, q.index, next, offset))
        },
      },
    })
    if (focus) setTimeout(() => listRef.current?.querySelector<HTMLElement>(`[data-i="${Math.min(i, n - 2)}"] ${focus}`)?.focus())
  }

  function onHandleKey(e: KeyboardEvent, i: number, title: string) {
    const drop = e.key === ' ' || e.key === 'Enter'
    if (!lift) {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        return remove(i, '[data-handle]')
      }
      if (!drop) return
      held.current = p.queue[i]
      setLift({ from: i, at: i })
      say(`Lifted ${title}, position ${i + 1} of ${n}. Up and down arrows move it, Space drops it, Escape cancels.`)
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const at = Math.max(lowest(lift.from), Math.min(n - 1, lift.at + (e.key === 'ArrowUp' ? -1 : 1)))
      setLift({ ...lift, at })
      say(`Moved to position ${at + 1} of ${n}`)
    } else if (drop) {
      setLift(undefined)
      place(lift.from, lift.at)
      say(`Dropped at position ${lift.at + 1} of ${n}`)
    } else if (e.key === 'Escape') {
      setLift(undefined)
      say(`Cancelled. Back at position ${lift.from + 1} of ${n}`)
    } else return
    // Handled here, so the global shortcuts (seek, volume) skip it: they check defaultPrevented.
    e.preventDefault()
  }

  // The memoized rows reach the latest handlers through one object that never changes.
  const live = useRef<Actions>(null!)
  live.current = {
    down: onPointerDown,
    move: onPointerMove,
    up: onPointerUp,
    cancel: () => setDrag(undefined),
    key: onHandleKey,
    blur: (e) => lift && e.relatedTarget && (setLift(undefined), say('Cancelled')),
    play: (i) => (i === p.index && !p.audio?.ended ? p.toggle() : p.playAt(i)),
    menu: setMenu,
    remove,
  }
  const [act] = useState<Actions>(() => ({
    remove: (i, focus) => live.current.remove(i, focus),
    down: (e, i) => live.current.down(e, i),
    move: (e) => live.current.move(e),
    up: () => live.current.up(),
    cancel: () => live.current.cancel(),
    key: (e, i, title) => live.current.key(e, i, title),
    blur: (e) => live.current.blur(e),
    play: (i) => live.current.play(i),
    menu: (key) => live.current.menu(key),
  }))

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
    if (drag.from < i && i <= to) return `translateY(${-h}px)`
    if (to < i && i <= drag.from) return `translateY(${h}px)`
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
        <button className={s.queueFold} aria-expanded={unfolded} onClick={fold}>
          played ({p.index}) <I.Down />
        </button>
      )}
      <ol className={cx(s.queueList, drag && s.queueDragging)} ref={listRef}>
        {unfolded && start > 0 && (
          <li className={s.queueLabel} role="presentation">
            … {start} earlier
          </li>
        )}
        {shown.slice(start, end).map(({ song, i, key }, k) => {
          const pos = start + k
          return (
            <QueueItem
              key={key}
              rowKey={key}
              song={song}
              i={i}
              pos={pos}
              label={labels.get(pos) ?? (pos === preview.index ? 'now playing' : undefined)}
              labelShift={shiftLabel(pos)}
              transform={drag && (drag.from === i ? `translateY(${drag.top - drag.tops[i]!}px)` : shift(i))}
              current={i === p.index}
              playing={i === p.index && p.playing}
              played={i < p.index}
              lifted={drag?.from === i || lift?.from === i}
              pressed={lift?.from === i}
              plays={plays?.(song)}
              act={act}
            />
          )
        })}
        {end < n && (
          <li role="presentation">
            <button className={s.queueFold} onClick={() => setAhead((a) => a + AHEAD)}>
              + {n - end} more
            </button>
          </li>
        )}
        {line !== undefined && <li className={s.queuePlaceholder} style={{ top: line }} aria-hidden />}
      </ol>
      <p className="sr-only" aria-live="assertive">
        {said}
      </p>
      {/* Outside the <ol>: its children are the rows and their labels; measure() and the open-scroll find rows by data-i. */}
      {open && <QueueMenu song={open.song} i={open.i} say={say} remove={act.remove} onClose={() => setMenu(undefined)} />}
    </>
  )
}

/** A queue row's actions, as the same <dialog> sheet as TrackActions. Reads the live index, so it stays right if a track ends while open. */
function QueueMenu({ song, i, say, remove, onClose }: { song: Song; i: number; say: (s: string) => void; remove: Actions['remove']; onClose: () => void }) {
  const p = usePlayer()
  const ref = useRef<HTMLDialogElement>(null)
  const n = p.queue.length
  const current = i === p.index
  const titleId = useId()
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  // Also clears the parent's state directly: a removal can unmount this before the dialog's close event fires.
  const close = () => (ref.current?.close(), onClose())
  const artists = usePeople().ofSong(song)
  const moveTo = (to: number, message: string) => () => {
    p.move(i, to)
    say(message)
    close()
  }

  return (
    // The same rows as the track menu (TrackActions), so both sheets read alike.
    <dialog ref={ref} className={cx(l.sheet, l.menu)} aria-labelledby={titleId} onClose={onClose} onClick={(e) => e.target === ref.current && close()}>
      <div className={l.menuHead}>
        <Cover id={song.coverArt} albumId={song.albumId} size={56} />
        <div className={l.menuHeadText}>
          <h2 className={l.menuTitle} id={titleId}>
            {song.title}
          </h2>
          <p className={l.menuSub}>
            <CreditLine of={song} /> · {current ? 'now playing' : `${i + 1} of ${n}`}
          </p>
        </div>
      </div>
      {!current && (
        <div className={l.menuGroup}>
          <button className={l.menuItem} onClick={() => (p.playAt(i), close())}>
            <I.Play />
            <span>play now</span>
          </button>
          {i !== p.index + 1 && (
            // Out, and back in as a marked copy (labelled next up); marking the entry itself would
            // mark the library's song object, next up in every later queue too.
            <button className={l.menuItem} onClick={() => (p.removeAt(i), playNextFrom(p, [song]), say(`${song.title} plays next`), close())}>
              <I.Next />
              <span>play next</span>
            </button>
          )}
          {i !== n - 1 && (
            <button className={l.menuItem} onClick={moveTo(n - 1, `Moved ${song.title} to the end of the queue`)}>
              <I.Down />
              <span>move to end</span>
            </button>
          )}
        </div>
      )}
      <div className={l.menuGroup}>
        <a className={l.menuItem} href={href('album', song.albumId)} onClick={close}>
          <I.Albums />
          <span>go to album</span>
        </a>
        {artists.map((a, _, all) => (
          <a key={a.id} className={l.menuItem} href={href('artist', a.id)} onClick={close}>
            <I.Artists />
            <span>go to {all.length > 1 ? a.name : 'artist'}</span>
          </a>
        ))}
      </div>
      {!current && (
        <div className={l.menuGroup}>
          {/* Its row is gone: focus goes to the next row's button, or the one before at the end. */}
          <button className={l.menuItem} onClick={() => (remove(i, '[aria-haspopup]'), close())}>
            <I.Close />
            <span>remove from queue</span>
          </button>
        </div>
      )}
    </dialog>
  )
}

interface Actions {
  down: (e: PointerEvent<HTMLButtonElement>, i: number) => void
  move: (e: PointerEvent) => void
  up: () => void
  cancel: () => void
  key: (e: KeyboardEvent, i: number, title: string) => void
  blur: (e: FocusEvent) => void
  play: (i: number) => void
  menu: (key: string) => void
  /** `focus`: a selector for the control to focus in the next row. */
  remove: (i: number, focus?: string) => void
}

interface ItemProps {
  song: Song
  /** The queue index; `pos` is the place shown, which differs while a row is lifted. */
  i: number
  pos: number
  rowKey: string
  /** A section label above the row, and its shift during a drag. */
  label?: string
  labelShift?: string
  transform?: string
  current: boolean
  playing: boolean
  played: boolean
  lifted: boolean
  pressed: boolean
  plays: number | undefined
  act: Actions
}

/** One queue row and the label above it. Props only, no player context, so it re-renders only when they change. */
const QueueItem = memo(function QueueItem({ song, i, pos, rowKey, label, labelShift, transform, current, playing, played, lifted, pressed, plays, act }: ItemProps) {
  // On touch, left slides the row out and removes it; the playing row only gives a little.
  const why = played ? undefined : noteOf(song)?.why
  const swipe = useSwipe({ x: { el: (li) => li, can: (dir) => dir < 0 && !current, go: () => act.remove(i) } })
  return (
    <>
      {label && (
        <li className={s.queueLabel} role="presentation" style={labelShift ? { transform: labelShift } : undefined}>
          {label}
        </li>
      )}
      <li ref={swipe} data-i={i} className={cx(s.queueItem, current && s.queueCurrent, played && s.queuePlayed, lifted && s.queueLifted)} style={transform ? { transform } : undefined}>
        <button
          className={s.queueMain}
          onClick={() => act.play(i)}
          onKeyDown={(e) => (e.key === 'Delete' || e.key === 'Backspace') && (e.preventDefault(), act.remove(i, `.${s.queueMain}`))}
        >
          <Cover id={song.coverArt} albumId={song.albumId} size={40} className={s.queueArt} />
          <span className={s.queueText}>
            <span>{song.title}</span>
            <span className={s.faint}>
              <CreditLine of={song} />
            </span>
            {why && <span className={s.queueWhy}>{why}</span>}
          </span>
          <span className={s.queuePlays}>{formatPlays(plays)}</span>
          <span className={s.time}>{current && playing ? <Bars /> : formatTime(song.duration)}</span>
        </button>
        <button
          className={s.queueHandle}
          data-handle={pos}
          data-noswipe
          aria-label={`Reorder ${song.title}`}
          title="drag to reorder"
          aria-pressed={pressed}
          onPointerDown={(e) => act.down(e, i)}
          onPointerMove={act.move}
          onPointerUp={act.up}
          onPointerCancel={act.cancel}
          onKeyDown={(e) => act.key(e, i, song.title)}
          onBlur={act.blur}
        >
          <I.Grip />
        </button>
        <button className="icon-button" aria-label={`More actions for ${song.title}`} aria-haspopup="dialog" onClick={() => act.menu(rowKey)}>
          <I.More />
        </button>
      </li>
    </>
  )
})
