import * as L from '../lib/lattice'
import { clamp, settled, spring, step } from '../lib/spring'
import { parseHex, type Theme } from '../lib/theme'

// Tuned on a screenshot harness of the grid, dark and light pages, 1x and 2x screens.
const R = 170 // light radius, CSS px
const FEATHER = 0.22 // the fill is solid out to 78% of the radius, then fades out
const PITCH = 9 // lattice pitch, CSS px (quantized to the grid, see latticeOf)
const DOT = 1.25 // dot edge, CSS px, snapped to device px
const LENS = 0.6 // dots grow toward the centre by up to 60%, on 1.5x screens and up
const PAD = 4 // canvas margin past the light
const PAGE = {
  dark: { dotA: 0.3, sheenA: 0.3 },
  light: { dotA: 0.28, sheenA: 0.25 },
}
const FILL_STOPS = L.plateauStops(FEATHER)
const DOT_STOPS = L.falloffStops(1.5)
// Every text colour on a card: the fill keeps 4.5:1 under each.
const TEXT_TOKENS = ['--text', '--muted', '--faint', '--accent']
// The light trails the pointer on a near-critically damped spring (per 60 Hz frame), so it
// glides without overshoot; it fades in fast and out a little slower, shrinking as it goes.
const FOLLOW = { k: 0.18, d: 0.5 }
const IN_MS = 110
const OUT_MS = 220
const FADE_MS = 150 // a card's colour fades in once its theme resolves

interface Ink {
  fill: [number, number, number]
  dots: [number, number, number]
  sheen: [number, number, number]
  t: number
}

/**
 * The album grid's hover light: around the pointer, every card's cell (the card
 * and half the gaps around it) turns a solid colour of its own album's hue, the light's edge
 * fading out, so a pointer between albums shows each neighbour in its own colour with crisp
 * seams between them. A faint dot lattice, fixed to the grid, lies over the colour and, through
 * `screen`, over the covers. The fill is checked against the page's text colours, so card text
 * never changes colour; each card's play button takes its album's accent and on-accent.
 *
 * Two canvases the size of the light follow the pointer (the grid can be thousands of px tall):
 * `behind` under the cards for the fill and dots, `over` above the covers for their dots. The
 * grid's geometry is measured on resize, never per frame, and one rAF loop runs only while the
 * light moves or fades. Plain DOM, not React state: 500 cards per frame would cost far more.
 */
export function attachGridLight(wrap: HTMLElement, grid: HTMLElement, behind: HTMLCanvasElement, over: HTMLCanvasElement, themeOf: (cover: string) => Promise<Theme | null>) {
  if (!matchMedia('(hover: hover)').matches) return
  const bctx = behind.getContext('2d')
  const octx = over.getContext('2d')
  if (!bctx || !octx) return
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')

  let geom: L.Geometry | null = null
  let lattice: L.Lattice
  let cards: HTMLElement[] = []
  let dpr = 0
  let W = 0
  let dprQuery: MediaQueryList | undefined
  let left = 0 // the wrapper on screen, and its sub-device-pixel offset
  let top = 0
  let fx = 0
  let fy = 0
  const x = spring()
  const y = spring()
  let tx = 0
  let ty = 0
  let presence = 0
  let shown = false
  let pointer: { x: number; y: number } | null = null // client coordinates
  let tokens = '' // the page's colours, read when the light appears (they follow the playing track)
  let bg: [number, number, number] = [0, 0, 0]
  let texts: Array<[number, number, number]> = []
  let light = false
  let page = PAGE.dark
  const inks = new Map<string, Ink | null>()
  let raf = 0
  let last = 0
  let fading = false
  let dirty = false

  function place(r = wrap.getBoundingClientRect()) {
    left = r.left
    top = r.top
    fx = left * dpr - Math.floor(left * dpr)
    fy = top * dpr - Math.floor(top * dpr)
  }

  function measure() {
    cards = [...grid.children] as HTMLElement[]
    geom = null
    if (!cards.length) return
    if (devicePixelRatio !== dpr) {
      dpr = devicePixelRatio
      W = Math.ceil((2 * R + 2 * PAD) * dpr)
      for (const c of [behind, over]) {
        c.width = c.height = W
        c.style.width = c.style.height = `${W / dpr}px`
      }
      // Re-armed for the new ratio: zoom, or the window moving to another screen.
      dprQuery?.removeEventListener('change', measure)
      dprQuery = matchMedia(`(resolution: ${dpr}dppx)`)
      dprQuery.addEventListener('change', measure)
    }
    const wr = wrap.getBoundingClientRect()
    const rel = (el: Element | undefined) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.left - wr.left, y: r.top - wr.top, w: r.width, h: r.height }
    }
    const cs = getComputedStyle(grid)
    const cols = cs.gridTemplateColumns.split(' ').length
    const first = rel(cards[0])!
    const art = rel(cards[0]!.firstElementChild!)!
    geom = L.makeGeometry({
      first,
      second: rel(cards[1]),
      below: rel(cards[cols]),
      art: { x: art.x - first.x, y: art.y - first.y, w: art.w, h: art.h },
      colGap: parseFloat(cs.columnGap),
      rowGap: parseFloat(cs.rowGap),
      cols,
      count: cards.length,
    })
    lattice = L.latticeOf(geom, PITCH)
    place(wr)
    dirty = true
    run()
  }

  // A card's ink, or null while its theme is on its way (it draws nothing until then).
  function inkOf(i: number, now: number) {
    const li = cards[i]!
    const cover = li.dataset.cover
    if (!cover) return null
    if (!inks.has(cover)) {
      inks.set(cover, null)
      themeOf(cover).then(
        (theme) => {
          if (!theme) return
          li.style.setProperty('--card-accent', theme.accent)
          li.style.setProperty('--card-on-accent', theme.onAccent)
          inks.set(cover, {
            fill: L.cellFill(theme.accent, bg, texts),
            dots: L.inkColor(theme.accent, light),
            sheen: L.inkColor(theme.accent, false),
            t: performance.now(),
          })
          run()
        },
        () => {},
      )
    }
    const ink = inks.get(cover)
    if (!ink) return null
    const fade = clamp((now - ink.t) / FADE_MS, 0, 1) // a theme can resolve after this frame's timestamp
    if (fade < 1) fading = true
    return { ...ink, fade }
  }

  function readPage() {
    const cs = getComputedStyle(wrap)
    // Registered colours compute to rgb(…), unregistered ones stay as written.
    const read = (name: string) => {
      const v = cs.getPropertyValue(name).trim()
      return v.startsWith('#') ? parseHex(v) : ((v.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number) as [number, number, number])
    }
    const now = ['--bg', ...TEXT_TOKENS].map((n) => cs.getPropertyValue(n)).join()
    if (now === tokens) return
    tokens = now
    bg = read('--bg')
    texts = TEXT_TOKENS.map(read).filter((c) => c.length === 3)
    light = 0.2126 * bg[0] + 0.7152 * bg[1] + 0.0722 * bg[2] > 150
    page = light ? PAGE.light : PAGE.dark
    inks.clear()
  }

  function aim(px: number, py: number, show: boolean) {
    if (show && presence < 0.02) {
      // Coming back: start where the pointer is, and read the page now (it follows the playing track).
      Object.assign(x, { x: px, v: 0 })
      Object.assign(y, { x: py, v: 0 })
      readPage()
    }
    tx = px
    ty = py
    if (!show && !shown) return
    shown = show
    if (show && geom) {
      const i = L.cellAt(geom, px, py)
      if (i >= 0) inkOf(i, performance.now()) // the hovered card's theme starts now, not next frame
    }
    run()
  }

  function aimPointer() {
    if (!geom || !pointer) return aim(tx, ty, false)
    const px = pointer.x - left
    const py = pointer.y - top
    const b = L.cellsBounds(geom)
    aim(px, py, px >= b.x && px < b.x + b.w && py >= b.y && py < b.y + b.h)
  }

  const onMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return
    pointer = { x: e.clientX, y: e.clientY }
    place() // the page above the grid may have changed height
    aimPointer()
  }
  const onLeave = () => {
    pointer = null
    aim(tx, ty, false)
  }
  // No pointermove fires while the page scrolls under a still pointer.
  const onScroll = () => {
    place()
    if (pointer) aimPointer()
  }
  const onFocusIn = (e: FocusEvent) => {
    const li = (e.target as Element).closest('li')
    if (!li || !geom || !(e.target as Element).matches(':focus-visible')) return
    const a = L.artRect(geom, cards.indexOf(li))
    aim(a.x + a.w / 2, a.y + a.h / 2, true)
  }
  const onFocusOut = (e: FocusEvent) => {
    if (!pointer && !wrap.contains(e.relatedTarget as Node)) aim(tx, ty, false)
  }

  wrap.addEventListener('pointermove', onMove, { passive: true })
  wrap.addEventListener('pointerleave', onLeave)
  wrap.addEventListener('focusin', onFocusIn)
  wrap.addEventListener('focusout', onFocusOut)
  document.addEventListener('scroll', onScroll, { capture: true, passive: true })
  const ro = new ResizeObserver(measure)
  ro.observe(wrap)

  function run() {
    if (raf) return
    last = performance.now()
    raf = requestAnimationFrame(frame)
  }

  function frame(now: number) {
    raf = 0
    // Pointer events can run after this frame's timestamp was taken, so the step may come out negative.
    const dt = Math.max(0, now - last)
    const goal = shown ? 1 : 0
    if (reduced.matches) {
      Object.assign(x, { x: tx, v: 0 })
      Object.assign(y, { x: ty, v: 0 })
      presence = goal
    } else {
      const f = Math.min(dt / (1000 / 60), 4)
      step(x, tx, FOLLOW.k, FOLLOW.d, f)
      step(y, ty, FOLLOW.k, FOLLOW.d, f)
      presence += (goal - presence) * (1 - Math.exp(-dt / (goal > presence ? IN_MS : OUT_MS)))
      if (Math.abs(goal - presence) < 0.003) presence = goal
    }
    last = now
    fading = false
    draw(now)
    const still = settled(x, tx) && settled(y, ty) && presence === goal && !fading
    if (still) {
      x.x = tx
      y.x = ty
    } else raf = requestAnimationFrame(frame)
  }

  function draw(now: number) {
    if (dirty) {
      bctx!.clearRect(0, 0, W, W)
      octx!.clearRect(0, 0, W, W)
      dirty = false
    }
    if (!geom || presence < 0.003) return
    dirty = true
    const g = geom
    const r = R * (0.7 + 0.3 * presence)
    const cx = x.x
    const cy = y.x
    // The canvases' corner, on a whole device pixel.
    const ox = Math.round(cx * dpr + fx - W / 2)
    const oy = Math.round(cy * dpr + fy - W / 2)
    const transform = `translate(${(ox - fx) / dpr}px, ${(oy - fy) / dpr}px)`
    behind.style.transform = over.style.transform = transform
    const DX = (v: number) => v * dpr + fx - ox // wrapper CSS px to canvas device px
    const DY = (v: number) => v * dpr + fy - oy
    const lens = dpr >= 1.5 // at 1x a dot one px bigger is four times the area, a hard blob
    const gradient = (ctx: CanvasRenderingContext2D, rgb: [number, number, number], stops: ReadonlyArray<readonly [number, number]>) => {
      const grad = ctx.createRadialGradient(DX(cx), DY(cy), 0, DX(cx), DY(cy), r * dpr)
      for (const [t, f] of stops) grad.addColorStop(t, L.rgba(rgb, f))
      return grad
    }

    for (const i of L.cellsNear(g, cx, cy, r)) {
      const ink = inkOf(i, now)
      if (!ink) continue
      const a = presence * ink.fade
      const cell = L.cellRect(g, i)
      const art = L.artRect(g, i)

      // The cell's solid colour, on whole device px: neighbouring cells meet with no seam or overlap.
      const cx0 = Math.round(DX(cell.x))
      const cy0 = Math.round(DY(cell.y))
      bctx!.globalAlpha = a
      bctx!.fillStyle = gradient(bctx!, ink.fill, FILL_STOPS)
      bctx!.fillRect(cx0, cy0, Math.round(DX(cell.x + cell.w)) - cx0, Math.round(DY(cell.y + cell.h)) - cy0)

      // The dots: a faint pattern over the fill and, through `screen`, over the cover.
      const ix0 = Math.ceil(DX(art.x))
      const ix1 = Math.floor(DX(art.x + art.w))
      const iy0 = Math.ceil(DY(art.y))
      const iy1 = Math.floor(DY(art.y + art.h))
      bctx!.beginPath()
      octx!.beginPath()
      const x0 = Math.max(cell.x, cx - r)
      const x1 = Math.min(cell.x + cell.w, cx + r)
      const y0 = Math.max(cell.y, cy - r)
      const y1 = Math.min(cell.y + cell.h, cy + r)
      L.forEachDot(x0, y0, x1, y1, lattice, (dx, dy) => {
        const d = Math.hypot(dx - cx, dy - cy)
        if (d >= r) return
        const f = L.falloff(d, r, 1.5)
        const s = Math.max(1, Math.round(DOT * dpr * (lens ? 1 + LENS * f * f : 1)))
        const px = Math.round(DX(dx)) - (s >> 1)
        const py = Math.round(DY(dy)) - (s >> 1)
        if (px >= ix0 && px + s <= ix1 && py >= iy0 && py + s <= iy1) octx!.rect(px, py, s, s)
        else bctx!.rect(px, py, s, s)
      })
      bctx!.globalAlpha = page.dotA * a
      bctx!.fillStyle = gradient(bctx!, ink.dots, DOT_STOPS)
      bctx!.fill()
      octx!.globalAlpha = page.sheenA * a
      octx!.fillStyle = gradient(octx!, ink.sheen, DOT_STOPS)
      octx!.fill()
    }
  }

  return () => {
    cancelAnimationFrame(raf)
    ro.disconnect()
    dprQuery?.removeEventListener('change', measure)
    wrap.removeEventListener('pointermove', onMove)
    wrap.removeEventListener('pointerleave', onLeave)
    wrap.removeEventListener('focusin', onFocusIn)
    wrap.removeEventListener('focusout', onFocusOut)
    document.removeEventListener('scroll', onScroll, { capture: true })
  }
}
