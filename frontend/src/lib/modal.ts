// Under an open menu, sheet or search the page holds still. On touch screens CSS does it (global.css). With a
// mouse it can't: hiding the page's overflow takes its scrollbar away, and in Safari and the Mac app the room
// kept for it too, so every cover grew and the player bar moved under each menu. There the page keeps its
// scrollbar, and the wheel and the keys that would scroll it are stopped here.

/** Whether something between `el` and the dialog, itself included, still scrolls that way. */
function scrolls(el: Element | null, dialog: Element, dx: number, dy: number) {
  for (; el && dialog.contains(el); el = el.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(el)
    if (dy && /auto|scroll/.test(overflowY) && room(el.scrollTop, el.scrollHeight - el.clientHeight, dy)) return true
    if (dx && /auto|scroll/.test(overflowX) && room(el.scrollLeft, el.scrollWidth - el.clientWidth, dx)) return true
  }
  return false
}
/** Room left to scroll by `d` from `at` out of `max`: browsers round, so within a pixel of the end is the end. */
export const room = (at: number, max: number, d: number) => (d < 0 ? at > 0 : at < max - 1)

/** Which way a key scrolls: 1 down or right, -1 up or left, 0 not at all. */
export function keyScroll(key: string, shift: boolean): { dx: number; dy: number } {
  const dy = { ArrowDown: 1, PageDown: 1, End: 1, ArrowUp: -1, PageUp: -1, Home: -1, ' ': shift ? -1 : 1 }[key] ?? 0
  return { dx: { ArrowRight: 1, ArrowLeft: -1 }[key] ?? 0, dy }
}

const modal = () => [...document.querySelectorAll('dialog:modal')].at(-1)

function onWheel(e: WheelEvent) {
  const dialog = modal()
  if (!dialog) return release()
  // Ctrl and the wheel, or a pinch, zooms.
  if (!e.ctrlKey && !scrolls(e.target as Element, dialog, e.deltaX, e.deltaY)) e.preventDefault()
}
function onKey(e: KeyboardEvent) {
  const dialog = modal()
  if (!dialog) return release()
  const el = e.target as Element
  const { dx, dy } = keyScroll(e.key, e.shiftKey)
  if (e.defaultPrevented || (!dx && !dy) || el.closest('textarea, select, [contenteditable], input[type=range]')) return
  // A one-line field has its own use for every key but these two, which go on to the page.
  if (el.closest('input') && !e.key.startsWith('Page')) return
  if (e.key === ' ' && el.closest('button, summary')) return
  if (!scrolls(el, dialog, dx, dy)) e.preventDefault()
}
function release() {
  removeEventListener('wheel', onWheel)
  removeEventListener('keydown', onKey)
}

/** Opens a dialog over the page, which holds still until the last one closes. */
export function showModal(dialog: HTMLDialogElement | null) {
  if (!dialog) return
  if (!dialog.open) dialog.showModal()
  addEventListener('wheel', onWheel, { passive: false })
  addEventListener('keydown', onKey)
}
