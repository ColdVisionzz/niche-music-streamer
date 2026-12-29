// What a browser does with a page's links and pictures that an app wouldn't: drag them about as a
// URL, and answer a held finger with its own "copy link" menu in place of the tap. Installed once, for the
// whole page (main.tsx); global.css has the parts CSS can say (-webkit-touch-callout, overscroll).
import { desktopApp } from './desktop'
import { SLOP, swallowClick } from './useLongPress'

/** Controls a held finger still presses. Links that leave the app keep the browser's own menu. */
const PRESSED = 'a[href^="#"], button, summary, label, img'
const FIELDS = 'input, textarea, select, [contenteditable]'

export function installFeel() {
  // Only text that was selected, and what a field holds, can be dragged.
  addEventListener('dragstart', (e) => {
    const el = e.target instanceof Element ? e.target : null
    if (el?.closest('a[href^="#"], img')) e.preventDefault()
  })

  let down: { x: number; y: number; touch: boolean } | undefined
  /** The control a finger is held on, once the browser would have shown its menu for it. */
  let held: Element | undefined
  addEventListener(
    'pointerdown',
    (e) => {
      held = undefined
      down = { x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch' }
    },
    { capture: true, passive: true },
  )
  // On the window, after React: a menu of the app's own (useLongPress) has claimed the event by now.
  addEventListener('contextmenu', (e) => {
    const el = e.target instanceof Element ? e.target : null
    if (e.defaultPrevented || !el || el.closest(FIELDS)) return
    if (down?.touch) {
      const control = el.closest(PRESSED)
      if (!control) return
      e.preventDefault()
      held = control
    } else if (desktopApp && !e.shiftKey && !getSelection()?.toString() && !el.closest('a[href^="http"]')) {
      // The desktop app's webview would offer "reload" and "back".
      e.preventDefault()
    }
  })
  addEventListener('pointercancel', () => (held = undefined))
  // Android sends no click after a long touch: the control is pressed here, where the finger lifts on it.
  addEventListener('pointerup', (e) => {
    const el = held
    held = undefined
    if (!el || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > SLOP) return
    if (!(el instanceof HTMLElement) || !el.isConnected) return
    el.click()
    swallowClick()
  })
}
