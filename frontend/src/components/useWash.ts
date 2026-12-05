import { useEffect, useRef, type FocusEvent, type PointerEvent as ReactPointerEvent, type SyntheticEvent } from 'react'
import { blob, toPath } from '../lib/blob'
import { clamp, settled, spring, step, type Spring } from '../lib/spring'
import { themeFromCover, themeVars } from '../lib/theme'

// Springs, per 60 Hz frame: the centre glides between cards with a small overshoot; the pointer
// the blob bulges toward lags a little, so the bulge flows after the cursor; the blob pops in.
const CENTRE = { k: 0.16, d: 0.64 }
const POINTER = { k: 0.1, d: 0.74 }
const PRESENCE = { k: 0.14, d: 0.68 }

interface XY {
  x: Spring
  y: Spring
}
const xy = (x = 0, y = 0): XY => ({ x: spring(x), y: spring(y) })

/**
 * The hover wash: the card under the pointer takes its album's theme, and a liquid
 * blob of that album's background grows around it, while the page keeps the now-playing theme.
 * The theme is the one playing the album would apply, from the same cached grid-size cover.
 *
 * One rAF loop runs while the blob is shown or still moving: springs move its centre from card to
 * card and trail the pointer, and lib/blob.ts redraws the outline (ripples, a bulge toward the
 * pointer, a stretch along the motion) as one SVG path. Styles are written straight to the DOM:
 * a React render of 500 cards per frame would cost far more.
 */
export function useWash(coverUrl: (id: string) => string | undefined) {
  const wash = useRef<SVGSVGElement>(null)
  const m = useRef({
    card: null as HTMLLIElement | null, // under the pointer
    washed: null as HTMLLIElement | null, // holds the wash and its theme's tokens
    on: false,
    w: 0,
    h: 0,
    tx: 0, // the centre's target
    ty: 0,
    px: 0, // the pointer
    py: 0,
    centre: xy(),
    pointer: xy(),
    presence: spring(),
    raf: 0,
    last: 0,
  }).current

  function frame(now: number) {
    const svg = wash.current
    m.raf = 0
    if (!svg) return
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const f = Math.min((now - m.last) / (1000 / 60), 4)
    m.last = now
    const go = (s: Spring, to: number, c: { k: number; d: number }) => (still ? Object.assign(s, { x: to, v: 0 }) : step(s, to, c.k, c.d, f))
    const { centre, pointer, presence } = m
    const show = m.on ? 1 : 0
    go(centre.x, m.tx, CENTRE)
    go(centre.y, m.ty, CENTRE)
    go(pointer.x, m.px, POINTER)
    go(pointer.y, m.py, POINTER)
    go(presence, show, PRESENCE)
    const pts = blob({
      cx: centre.x.x,
      cy: centre.y.x,
      w: m.w,
      h: m.h,
      t: still ? 0 : now,
      px: pointer.x.x,
      py: pointer.y.x,
      vx: centre.x.v,
      vy: centre.y.v,
      pop: 0.8 + 0.2 * Math.max(presence.x, 0),
    })
    svg.firstElementChild!.setAttribute('d', toPath(pts))
    svg.style.opacity = String(clamp(presence.x, 0, 1))
    // A shown blob keeps rippling; a hidden one stops once it has faded out.
    if (!still && (m.on || !settled(presence, 0))) m.raf = requestAnimationFrame(frame)
  }

  function run() {
    if (m.raf) return
    m.last = performance.now()
    m.raf = requestAnimationFrame(frame)
  }

  function aim(wrap: Element, clientX: number, clientY: number) {
    const b = wrap.getBoundingClientRect()
    m.px = clientX - b.left
    m.py = clientY - b.top
  }

  // The old card's text goes back to the page tokens as the wash leaves it, not before.
  // data-washed keeps its token transitions on until that crossfade ends; other cards have
  // none, so they follow a track change in step with the page.
  function unwash() {
    const li = m.washed
    m.washed = null
    if (!li) return
    li.removeAttribute('style')
    setTimeout(() => m.washed !== li && delete li.dataset.washed, 200)
  }

  function hide() {
    m.card = null
    m.on = false
    unwash()
    if (wash.current) delete wash.current.dataset.on
    run()
  }

  function enter(e: SyntheticEvent) {
    // Null in the gaps between cards, which keeps the wash where it is.
    const li = (e.target as Element).closest('li')
    if (!li || li === m.card || !matchMedia('(hover: hover)').matches) return
    m.card = li
    if (e.nativeEvent instanceof PointerEvent) aim(e.currentTarget, e.nativeEvent.clientX, e.nativeEvent.clientY)
    else Object.assign(m, { px: li.offsetLeft + li.offsetWidth / 2, py: li.offsetTop + li.offsetHeight / 2 })
    const url = li.dataset.cover && coverUrl(li.dataset.cover)
    if (!url) return hide()
    // Moves at once; the colours follow as soon as the theme resolves (at once once cached).
    m.w = li.offsetWidth
    m.h = li.offsetHeight
    m.tx = li.offsetLeft + m.w / 2
    m.ty = li.offsetTop + m.h / 2
    if (m.on) run()
    themeFromCover(url).then(
      (theme) => {
        const w = wash.current
        // Dropped if the pointer moved on while the cover was sampled.
        if (m.card !== li) return
        if (!theme || !w) return hide()
        unwash()
        m.washed = li
        li.dataset.washed = ''
        for (const [name, value] of Object.entries(themeVars(theme))) li.style.setProperty(name, value)
        w.style.setProperty('--blob', theme.bg)
        if (!m.on) {
          // Coming back from hidden: start on the card in its own colour, then pop in.
          if (m.presence.x < 0.02) {
            m.centre = xy(m.tx, m.ty)
            m.pointer = xy(m.px, m.py)
          }
          void getComputedStyle(w).fill // apply the colour before its transition turns on
          w.dataset.on = ''
          m.on = true
        }
        run()
      },
      () => m.card === li && hide(),
    )
  }

  function move(e: ReactPointerEvent) {
    aim(e.currentTarget, e.clientX, e.clientY)
    if (m.on) run()
  }

  function leaveFocus(e: FocusEvent) {
    if (!e.currentTarget.contains(e.relatedTarget)) hide()
  }

  useEffect(() => () => cancelAnimationFrame(m.raf), [m])

  return { wash, handlers: { onPointerOver: enter, onPointerMove: move, onFocus: enter, onPointerLeave: hide, onBlur: leaveFocus } }
}
