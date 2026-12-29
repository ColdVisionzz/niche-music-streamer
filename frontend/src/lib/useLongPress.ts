import { useEffect, useRef } from 'react'
import type { MouseEvent, PointerEvent } from 'react'

export const HOLD = 450 // ms a finger rests before it is a long press
export const SLOP = 10 // px a finger may drift and still be holding

/** A held touch: 'cancel' once it has moved past the slop (a scroll), 'fire' once held long enough. */
export function decide(ms: number, dx: number, dy: number): 'wait' | 'fire' | 'cancel' {
  if (dx * dx + dy * dy > SLOP * SLOP) return 'cancel'
  return ms >= HOLD ? 'fire' : 'wait'
}

/**
 * The click a lifted long press may still send. The sheet is open by then, so it can land on
 * the card (opening or playing what was held) or on the sheet's backdrop (closing it): caught
 * on the window, whatever its target. Android and iOS often send none, so the next touch, or
 * half a second, lets go of it rather than eat a real tap.
 */
export function swallowClick() {
  const click = (e: Event) => (e.preventDefault(), e.stopPropagation(), off())
  const off = () => {
    clearTimeout(timer)
    removeEventListener('click', click, true)
    removeEventListener('pointerdown', off, true)
  }
  const timer = setTimeout(off, 500)
  addEventListener('click', click, true)
  addEventListener('pointerdown', off, true)
}

let held = false
/** A long press fired and its finger is still down: a drag from here is not a swipe (useSwipe). */
export const isHeld = () => held
function hold() {
  held = true
  const off = () => {
    held = false
    for (const e of ['pointerdown', 'pointerup', 'pointercancel']) removeEventListener(e, off)
  }
  for (const e of ['pointerdown', 'pointerup', 'pointercancel']) addEventListener(e, off)
}

/**
 * Right-click and long press, as handlers to spread on an element or on a list
 * of them. `open(target)` gets the element pressed and returns whether it opened anything
 * (false leaves the native menu). Shift + right-click is always the browser's own menu. The
 * click that ends a long press is swallowed (swallowClick); a scroll fires pointercancel,
 * which, like moving past the slop, lets the press go.
 */
export function useLongPress(open: (target: Element) => boolean) {
  const latest = useRef(open)
  latest.current = open
  // A press can focus a card's hidden cover link; the card's title takes focus instead, so the
  // sheet hands it back to a named control.
  const run = (el: Element) => {
    el.closest('li')?.querySelector<HTMLElement>('[data-rove]')?.focus({ preventScroll: true })
    return latest.current(el)
  }
  const g = useRef<{ x: number; y: number; t: number; el: Element; timer: number } | null>(null)
  const fired = useRef(false)
  const cancel = () => {
    if (g.current) clearTimeout(g.current.timer)
    g.current = null
  }
  useEffect(() => cancel, [])
  const fire = () => {
    const el = g.current?.el
    cancel()
    if (el && run(el)) {
      fired.current = true
      hold()
      navigator.vibrate?.(10)
    }
  }
  const lift = () => {
    cancel()
    if (fired.current) swallowClick()
    fired.current = false
  }
  return {
    // No text selection or link callout on the way, on touch (global.css).
    'data-hold': '',
    onPointerDown(e: PointerEvent) {
      fired.current = false
      cancel()
      if (e.pointerType !== 'touch' || !e.isPrimary) return
      g.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, el: e.target as Element, timer: window.setTimeout(fire, HOLD) }
    },
    onPointerMove(e: PointerEvent) {
      const p = g.current
      if (!p) return
      const d = decide(e.timeStamp - p.t, e.clientX - p.x, e.clientY - p.y)
      if (d === 'cancel') cancel()
      else if (d === 'fire') fire()
    },
    onPointerUp: lift,
    onPointerCancel: lift,
    onContextMenu(e: MouseEvent) {
      if (e.shiftKey) return
      // A long touch fires contextmenu too (Android): the press already opened it, or opens it now.
      if (fired.current) return e.preventDefault()
      const touch = !!g.current
      cancel()
      if (!run(e.target as Element)) return
      e.preventDefault()
      fired.current = touch
      if (touch) hold()
    },
  }
}
