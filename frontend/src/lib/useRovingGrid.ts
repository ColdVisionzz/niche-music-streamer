import { useEffect, useRef } from 'react'
import type { FocusEvent, KeyboardEvent, RefObject } from 'react'

/**
 * Where a key moves focus among `count` cards laid out `columns` wide, or null for a key it
 * doesn't handle. 0 columns is a single row that leaves up and down to the page. It doesn't wrap:
 * at an edge the card stays, and the key is still the grid's (so it doesn't seek or change volume).
 */
export function nextIndex(index: number, key: string, columns: number, count: number): number | null {
  const last = count - 1
  switch (key) {
    case 'ArrowLeft':
      return Math.max(index - 1, 0)
    case 'ArrowRight':
      return Math.min(index + 1, last)
    case 'Home':
      return 0
    case 'End':
      return last
    case 'ArrowUp':
      return columns ? (index >= columns ? index - columns : index) : null
    case 'ArrowDown':
      if (!columns) return null
      if (index + columns <= last) return index + columns
      // Nothing right below, in the row above a short last row: its last card.
      return Math.floor(index / columns) < Math.floor(last / columns) ? last : index
  }
  return null
}

/**
 * Keyboard through a list of cards like a file manager: the list is one Tab stop,
 * at the card focused last; arrows move between cards, up and down by the columns the CSS grid
 * lays out (`rows`; a strip has one row), Home and End jump. Enter is the focused link's own;
 * Shift+Enter presses the card's play button; the context key or Shift+F10 sends the card a
 * contextmenu, whose handlers open the album's sheet from. Each card is a child of the list
 * and marks the element that takes focus with data-rove. Spread the result on the list; Shell
 * leaves Space to play/pause inside [data-roving].
 */
export function useRovingGrid(list: RefObject<HTMLElement | null>, rows: boolean, ids: string) {
  const active = useRef(0)
  const cards = () => [...(list.current?.children ?? [])] as HTMLElement[]
  const target = (card?: Element) => card?.querySelector<HTMLElement>('[data-rove]')
  const indexOf = (el: EventTarget) => cards().findIndex((c) => c.contains(el as Node))
  function setActive(i: number) {
    const all = cards()
    target(all[active.current])?.setAttribute('tabindex', '-1')
    active.current = Math.max(0, Math.min(i, all.length - 1))
    target(all[active.current])?.setAttribute('tabindex', '0')
  }
  // React leaves these tabindexes alone: set once per set of cards, so one of them is the Tab stop.
  useEffect(() => {
    for (const c of cards()) target(c)?.setAttribute('tabindex', '-1')
    setActive(active.current)
  }, [ids])

  return {
    'data-roving': '',
    onFocus(e: FocusEvent) {
      const i = indexOf(e.target)
      if (i >= 0 && i !== active.current) setActive(i)
    },
    onKeyDown(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      const i = indexOf(e.target)
      const card = cards()[i]
      if (!card) return
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault()
        ;(e.target as Element).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
        return
      }
      if (e.key === 'Enter' && e.shiftKey) {
        e.preventDefault() // a link's own Shift+Enter opens a window
        card.querySelector<HTMLElement>('[data-play]')?.click()
        return
      }
      if (e.shiftKey) return // Shift+arrows stay the player's next and previous
      const cols = rows && list.current ? getComputedStyle(list.current).gridTemplateColumns.split(' ').length : 0
      const n = nextIndex(i, e.key, cols, cards().length)
      if (n === null) return
      e.preventDefault()
      setActive(n)
      const next = cards()[n]!
      target(next)?.focus({ preventScroll: true })
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    },
  }
}
