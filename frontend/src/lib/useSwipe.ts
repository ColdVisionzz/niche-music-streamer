import { useCallback, useRef } from 'react'
import { isHeld } from './useLongPress'
import { settled, spring, step, type Spring } from './spring'

/** A swipe's direction along its axis: -1 left (or up), 1 right (or down). */
export type Dir = -1 | 1
export type Axis = 'x' | 'y'

export const SLOP = 10 // px before a drag picks its axis
export const TAP_SLOP = SLOP // a finger that hasn't started a swipe still taps; past it the click is dropped
const COMMIT = 0.3 // of the element's size
const FLICK = 0.5 // px/ms

/**
 * The axis a touch drag has settled on, 'none' when it is not ours (the page scrolls it), or
 * null while it is still under the slop. Down is only ours from the top of the page.
 */
export function lockAxis(dx: number, dy: number, can: { x: boolean; down: boolean }): Axis | 'none' | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return null
  if (Math.abs(dx) > Math.abs(dy)) return can.x ? 'x' : 'none'
  return can.down && dy > 0 ? 'y' : 'none'
}

/**
 * Whether a touchmove is cancelled, which stops the page scrolling: once the drag is ours, and
 * before that only where a swipe down could start (`down`: from the top of the page) and the
 * finger is not heading up, so a scroll down the page always goes through.
 */
export const claims = (axis: Axis | 'none' | null, dx: number, dy: number, down: boolean) =>
  axis === 'x' || axis === 'y' || (axis === null && down && !(dy < 0 && -dy >= Math.abs(dx)))

/**
 * Whether a released drag of `d` px, moving at `v` px/ms, goes through: a flick by its
 * direction (a flick back toward the start cancels), otherwise past 30% of `size`.
 */
export function release(d: number, v: number, size: number, can: (dir: Dir) => boolean): Dir | 0 {
  const dir: Dir = d < 0 ? -1 : 1
  if (!d || !can(dir)) return 0
  if (Math.abs(v) > FLICK) return Math.sign(v) === dir ? dir : 0
  return Math.abs(d) > COMMIT * size ? dir : 0
}

/** Past an edge the element follows less the further it goes, and never as far as `size`. */
export const rubberband = (d: number, size: number) => (d * size * 0.55) / (size + 0.55 * Math.abs(d))

export interface SwipeOptions {
  /** Sideways: `el` moves with the finger, `go(dir)` runs on release; `can` false rubber-bands. */
  x?: { el: (root: HTMLElement) => HTMLElement | null; can: (dir: Dir) => boolean; go: (dir: Dir) => void }
  /** Down, from the top of the page only: `el` follows, `go` runs on release. */
  down?: { el: (root: HTMLElement) => HTMLElement | null; go: () => void }
}

// Per 60 Hz frame (lib/spring): back home in about 250 ms with next to no overshoot; out fast.
const HOME = { k: 0.12, d: 0.6 }
const OUT = { k: 0.2, d: 0.5 }

/**
 * Touch swipes on phones, for a callback ref. Pointer Events track the finger
 * 1:1 once the axis is decided; a sideways swipe that goes through slides `x.el` out, runs
 * `go`, and slides it back in from the other side. Anything vertical that is not a swipe down
 * from the top stays the page's own scroll: the element should have `touch-action: pan-y`,
 * and a touchmove is only cancelled while the gesture is ours. Reduced motion: nothing moves,
 * the swipe still acts on release.
 */
export function useSwipe(opts: SwipeOptions) {
  const latest = useRef(opts)
  latest.current = opts
  return useCallback((root: HTMLElement | null) => {
    if (!root) return
    let g: { id: number; x0: number; y0: number; atTop: boolean; axis: Axis | 'none' | null; far: number; base: number; el: HTMLElement | null; trail: [number, number][] } | null = null
    let drop = false // the click after a drag
    // The one moving element, its spring and its loop; a new touch grabs it where it is.
    let anim: { el: HTMLElement; axis: Axis; s: Spring; raf: number } | null = null
    const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

    const paint = (el: HTMLElement, axis: Axis, d: number) => {
      const size = axis === 'x' ? el.offsetWidth : root.offsetHeight
      el.style.transform = d ? `translate${axis.toUpperCase()}(${d}px)` : ''
      el.style.opacity = d ? String(1 - Math.min(1, Math.abs(d) / size) * (axis === 'x' ? 0.6 : 0.3)) : ''
    }
    const stop = () => {
      if (anim) cancelAnimationFrame(anim.raf)
      const a = anim
      anim = null
      return a
    }
    // Spring `el` to `to`; with `out`, it stops the moment it is a full width away and calls `out`.
    const run = (el: HTMLElement, axis: Axis, s: Spring, to: number, out?: () => void) => {
      stop()
      let last = performance.now()
      const a = (anim = { el, axis, s, raf: 0 })
      const frame = (now: number) => {
        const f = Math.min(4, (now - last) / (1000 / 60))
        last = now
        const k = out ? OUT : HOME
        step(s, to, k.k, k.d, f)
        const gone = out && Math.abs(s.x) >= el.offsetWidth
        if (gone || settled(s, to)) {
          anim = null
          paint(el, axis, 0)
          if (gone) {
            // Back in from the other side, keeping the throw's speed.
            out()
            s.x = -s.x
            run(el, axis, s, 0)
          }
          return
        }
        paint(el, axis, s.x)
        a.raf = requestAnimationFrame(frame)
      }
      a.raf = requestAnimationFrame(frame)
    }

    const down = (e: PointerEvent) => {
      if (g) return
      drop = false
      if (e.pointerType !== 'touch' || !matchMedia('(pointer: coarse)').matches) return
      // The bar's seek and volume sliders (a tablet shows them) drag on their own.
      if ((e.target as Element).closest?.('input, [data-noswipe]')) return
      const a = stop()
      g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, atTop: scrollY <= 0, axis: null, far: 0, base: 0, el: null, trail: [] }
      // Caught mid-flight: carry on from where it is, on its axis.
      if (a) Object.assign(g, { axis: a.axis, base: a.s.x, el: a.el, trail: [[e.timeStamp, a.s.x]] })
    }
    const move = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return
      // Its menu opened under the finger: sliding off it is not a swipe.
      if (g.axis === null && isHeld()) return void (g = null)
      const dx = e.clientX - g.x0
      const dy = e.clientY - g.y0
      g.far = Math.max(g.far, Math.abs(dx), Math.abs(dy))
      if (g.far >= TAP_SLOP) drop = true
      const o = latest.current
      if (g.axis === null) {
        g.axis = lockAxis(dx, dy, { x: !!o.x, down: !!o.down && g.atTop })
        if (g.axis === 'x' || g.axis === 'y') {
          g.el = (g.axis === 'x' ? o.x?.el(root) : o.down?.el(root)) ?? null
          root.setPointerCapture(e.pointerId)
        }
      }
      if (g.axis !== 'x' && g.axis !== 'y') return
      const d = g.base + (g.axis === 'x' ? dx : dy)
      g.trail.push([e.timeStamp, d])
      while (g.trail.length > 2 && e.timeStamp - g.trail[0]![0] > 100) g.trail.shift()
      if (g.el && !reduced()) paint(g.el, g.axis, follow(g.axis, d, g.el))
    }
    // How far the element follows a drag of `d`: where there is nothing to go to, a quarter of
    // its size at most, so it reads as held back, not half gone.
    const follow = (axis: Axis, d: number, el: HTMLElement) => {
      const dir: Dir = d < 0 ? -1 : 1
      const can = axis === 'x' ? latest.current.x!.can(dir) : dir > 0
      return can ? d : rubberband(d, (axis === 'x' ? el.offsetWidth : root.offsetHeight) / 4)
    }
    const up = (e: PointerEvent) => {
      if (!g || e.pointerId !== g.id) return
      const { axis, el, trail } = g
      g = null
      if (axis !== 'x' && axis !== 'y') return
      const [t0, d0] = trail[0] ?? [0, 0]
      const [t1, d1] = trail[trail.length - 1] ?? [0, 0]
      // A finger that stopped before it lifted throws nothing.
      const v = e.type === 'pointerup' && t1 > t0 && e.timeStamp - t1 < 100 ? (d1 - d0) / (t1 - t0) : 0
      const o = latest.current
      const size = axis === 'x' ? root.offsetWidth : root.offsetHeight
      const dir = e.type === 'pointerup' ? release(d1, v, size, axis === 'x' ? o.x!.can : (dir) => dir > 0) : 0
      const go = () => (axis === 'x' ? o.x!.go(dir as Dir) : o.down!.go())
      if (!el || reduced()) {
        if (el) paint(el, axis, 0)
        if (dir) go()
        return
      }
      const s = spring(follow(axis, d1, el))
      s.v = v * (1000 / 60) // px per 60 Hz frame
      // Down closes the view under the finger: no animation to wait for.
      if (dir && axis === 'y') go()
      else if (dir) run(el, axis, s, dir * el.offsetWidth * 1.3, go)
      else run(el, axis, s, 0)
    }
    const click = (e: MouseEvent) => {
      if (!drop) return
      drop = false
      e.preventDefault()
      e.stopPropagation()
    }
    // Only cancelled while the gesture is ours, so the page still scrolls under every other one.
    const touchmove = (e: TouchEvent) => {
      const t = e.touches[0]
      if (g && t && e.cancelable && claims(g.axis, t.clientX - g.x0, t.clientY - g.y0, !!latest.current.down && g.atTop)) e.preventDefault()
    }

    root.addEventListener('pointerdown', down)
    root.addEventListener('pointermove', move)
    root.addEventListener('pointerup', up)
    root.addEventListener('pointercancel', up)
    root.addEventListener('click', click, true)
    root.addEventListener('touchmove', touchmove, { passive: false })
    return () => {
      const a = stop()
      if (a) paint(a.el, a.axis, 0)
      root.removeEventListener('pointerdown', down)
      root.removeEventListener('pointermove', move)
      root.removeEventListener('pointerup', up)
      root.removeEventListener('pointercancel', up)
      root.removeEventListener('click', click, true)
      root.removeEventListener('touchmove', touchmove)
    }
  }, [])
}
