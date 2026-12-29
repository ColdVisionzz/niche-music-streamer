import { useEffect, useRef } from 'react'
import s from './Tooltip.module.css'

const WAIT = 450 // ms the pointer rests before the first one
const NEXT = 300 // ms after one closes in which the next opens at once
const GAP = 8

/**
 * Every `title` in the app, drawn in its own type and colours in place of the system's yellow or grey box.
 * One element for the page, in the top layer (popover), so it shows over dialogs too. The `title` is
 * off the element only while the pointer is on it, or the browser would show both.
 */
export function Tooltip() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const tip = ref.current!
    if (!tip.showPopover) return
    let on: { el: Element; text: string } | undefined
    let timer = 0
    let closed = 0
    const hide = () => {
      clearTimeout(timer)
      if (tip.matches(':popover-open')) {
        tip.hidePopover()
        closed = performance.now()
      }
      // React may have written a newer one meanwhile.
      if (on && !on.el.hasAttribute('title')) on.el.setAttribute('title', on.text)
      on = undefined
    }
    const show = () => {
      if (!on?.el.isConnected) return hide()
      tip.textContent = on.text
      tip.showPopover()
      const r = on.el.getBoundingClientRect()
      const { offsetWidth: w, offsetHeight: h } = tip
      const left = Math.max(GAP, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - GAP))
      const above = r.top - h - GAP
      tip.style.left = `${left}px`
      tip.style.top = `${above >= GAP ? above : Math.min(r.bottom + GAP, innerHeight - h - GAP)}px`
    }
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !(e.target instanceof Element)) return
      if (on?.el.contains(e.target)) return
      hide()
      const el = e.target.closest('[title]')
      const text = el?.getAttribute('title')
      if (!el || !text) return
      on = { el, text }
      el.removeAttribute('title')
      timer = window.setTimeout(show, performance.now() - closed < NEXT ? 0 : WAIT)
    }
    const out = (e: PointerEvent) => !e.relatedTarget && hide()
    addEventListener('pointerover', over)
    addEventListener('pointerout', out)
    for (const type of ['pointerdown', 'keydown', 'scroll', 'blur', 'hashchange']) addEventListener(type, hide, true)
    return () => {
      hide()
      removeEventListener('pointerover', over)
      removeEventListener('pointerout', out)
      for (const type of ['pointerdown', 'keydown', 'scroll', 'blur', 'hashchange']) removeEventListener(type, hide, true)
    }
  }, [])
  // Hidden from readers: the control's own name and title say it.
  return <div ref={ref} popover="manual" className={s.tip} aria-hidden="true" />
}
