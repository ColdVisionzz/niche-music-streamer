import * as L from '../lib/lattice'
import { clamp, settled, spring, step } from '../lib/spring'
import { parseHex, themeVars, type Theme } from '../lib/theme'

// Tuned on a screenshot harness of the grid, dark and light pages, 1x and 2x screens.
const R = 102 // light radius, CSS px
const FEATHER = 0.22 // the fill is solid out to 78% of the radius, then fades out
const PITCH = 9 // lattice pitch, CSS px (quantized to the grid, see latticeOf)
const DOT = 1.25 // dot edge, CSS px, snapped to device px
const LENS = 0.6 // dots grow toward the centre by up to 60%, on 1.5x screens and up
const PAD = 4 // canvas margin past the light
const DOT_A = 0.3 // the dots are a faint texture over the fill and, through `screen`, the covers
const SHEEN_A = 0.3
const DOT_STOPS = L.falloffStops(1.5)
const MASK = ['visibility', '--lx', '--ly', '--lr', '--ls', '--la'] // the text overlay's mask (Library.module.css)
// The light trails the pointer on a near-critically damped spring (per 60 Hz frame), so it
// glides without overshoot; it fades in fast and out a little slower, shrinking as it goes.
const FOLLOW = { k: 0.18, d: 0.5 }
const IN_MS = 110
const OUT_MS = 220
const FADE_MS = 150 // a card's colour fades in once its theme resolves
// In motion the light stretches along its path, up to 25% longer and about 11% narrower, from
// the spring's own velocity, so it eases back to a circle as the light settles.
const STRETCH = 0.25
const STRETCH_V = 18 // px per 60 Hz frame at which the stretch is three quarters of the way there
const FEATHER_MOVING = 0.4 // and its edge softens with speed, as a moving light would, sharpening as it stops
const CROSS = 5 // samples a side for a gap crossing's blend (gapStops' 4 steps, plus one)

type RGB = [number, number, number]
interface Ink {
  fill: RGB
  dots: RGB
  sheen: RGB
  t: number
}

/**
 * The album grid's hover light: around the pointer, every card's cell (the card
 * and half the gaps around it) turns its album's own background, the cover's main colour exactly
 * as the theme extractor gives it, the light's edge fading out, so a pointer between albums
 * shows each neighbour in its own colour, blending into the next across the gap (in OKLab) while
 * every card keeps its own colour exactly. Each card's text has an overlay copy in its album's
 * palette, masked by the same light: where the ground is the album's colour, so is the text, and
 * the theme's text tokens are checked against that colour, so the pair reads whatever the page. A faint dot lattice, fixed to the grid, lies over the colour and, through
 * `screen`, over the covers; each card's play button takes its album's accent and on-accent.
 *
 * Two canvases the size of the light follow the pointer (the grid can be thousands of px tall):
 * `behind` under the cards for the fill and dots, `over` above the covers for their dots. The
 * grid's geometry is measured on resize, never per frame, and one rAF loop runs only while the
 * light moves or fades. Plain DOM, not React state: 500 cards per frame would cost far more.
 * The sideways rows on home and the album page (AlbumStrip's Strip) are a one-row grid of it.
 */
export function attachGridLight(wrap: HTMLElement, grid: HTMLElement, behind: HTMLCanvasElement, over: HTMLCanvasElement, themeOf: (cover: string) => Promise<Theme | null>) {
  if (!matchMedia('(hover: hover)').matches) return
  const bctx = behind.getContext('2d')
  const octx = over.getContext('2d')
  // A gap crossing's few blended pixels, stretched over the square by bilinear smoothing.
  const tiny = document.createElement('canvas')
  tiny.width = tiny.height = CROSS
  const tctx = tiny.getContext('2d')
  if (!bctx || !octx || !tctx) return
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
  const inks = new Map<string, Ink | null>()
  let shownText = new Set<HTMLElement>() // the album-coloured text overlays the light shows now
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
      W = Math.ceil((2 * R * (1 + STRETCH) + 2 * PAD) * dpr)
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
    // The cover is the card's first child, or marked: a mix card's is inside its button.
    const art = rel(cards[0]!.querySelector('[data-lit-art]') ?? cards[0]!.firstElementChild!)!
    const text = rel(textOf(cards[0]!) ?? undefined) ?? { ...first, y: art.y + art.h, h: 0 }
    geom = L.makeGeometry({
      first,
      second: rel(cards[1]),
      below: rel(cards[cols]),
      art: { x: art.x - first.x, y: art.y - first.y, w: art.w, h: art.h },
      text: { x: text.x - first.x, y: text.y - first.y, w: text.w, h: text.h },
      colGap: parseFloat(cs.columnGap),
      rowGap: parseFloat(cs.rowGap),
      cols,
      count: cards.length,
    })
    lattice = L.latticeOf(geom, PITCH)
    place(wr)
    // The grid can move under a still pointer (the side panel opening): keep the light on it.
    if (pointer) aimPointer()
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
          // The album's palette, on the text overlay only: hidden until the light's mask shows it.
          const lit = textOf(li)
          if (lit) for (const [k, v] of Object.entries(themeVars(theme))) lit.style.setProperty(k, v)
          inks.set(cover, {
            fill: parseHex(theme.bg),
            dots: parseHex(theme.accent), // 4.5:1 on the bg, so even faint it reads as a pattern
            sheen: L.sheenColor(theme.accent),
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

  // Blends change only when a colour arrives or fades in: cached by their tones.
  const blends = new Map<string, unknown>()
  function memo<T>(key: string, make: () => T): T {
    if (!blends.has(key)) {
      if (blends.size > 2000) blends.clear() // a few screens' worth; rebuilt in a frame or two
      blends.set(key, make())
    }
    return blends.get(key) as T
  }
  const keyOf = (tones: L.Tone[]) => tones.map((t) => (t ? `${t.rgb}/${t.a.toFixed(2)}` : '-')).join()
  const crossOf = (tones: [L.Tone, L.Tone, L.Tone, L.Tone]) => memo(`x${keyOf(tones)}`, () => new Uint8ClampedArray(L.blend4(tones, CROSS)))

  const textOf = (li: Element) => li.querySelector<HTMLElement>('[data-lit-text]')

  // Out of the light: the overlay's inline mask goes, and the stylesheet hides it again.
  function hideText(keep = new Set<HTMLElement>()) {
    for (const el of shownText) if (!keep.has(el)) for (const k of MASK) el.style.removeProperty(k)
    shownText = keep
  }

  function aim(px: number, py: number, show: boolean) {
    if (show && presence < 0.02) {
      // Coming back: start where the pointer is, not where the light left.
      Object.assign(x, { x: px, v: 0 })
      Object.assign(y, { x: py, v: 0 })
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
    if (!geom) measure() // attached by this very focus (a strip's light is lazy), before the first resize callback
    if (!li || !geom || !(e.target as Element).matches(':focus-visible')) return
    pointer = null // the keyboard leads: a resting pointer doesn't pull the light back as the page scrolls; the next move does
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
    if (!geom || presence < 0.003) {
      hideText()
      return
    }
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
    // The stretch: s along the motion, 1/√s across it. Gradients are drawn in that frame (the
    // paths are built before it is set, so they stay in device px); dots use the same distance.
    const speed = Math.hypot(x.v, y.v)
    const pace = reduced.matches ? 0 : Math.tanh(speed / STRETCH_V)
    const s = 1 + STRETCH * pace
    const feather = FEATHER + (FEATHER_MOVING - FEATHER) * pace
    const fillStops = L.plateauStops(feather)
    const cos = speed > 1e-3 ? x.v / speed : 1
    const sin = speed > 1e-3 ? y.v / speed : 0
    const q = Math.sqrt(s)
    const dist = (dx: number, dy: number) => Math.hypot((dx * cos + dy * sin) / s, (dy * cos - dx * sin) * q)
    const fillIn = (ctx: CanvasRenderingContext2D, rgb: RGB, stops: ReadonlyArray<readonly [number, number]>) => {
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, r * dpr)
      for (const [t, f] of stops) grad.addColorStop(t, L.rgba(rgb, f))
      ctx.fillStyle = grad
      ctx.setTransform(cos * s, sin * s, -sin / q, cos / q, DX(cx), DY(cy))
      ctx.fill()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
    }
    // The text overlays' mask is a CSS radial gradient, which can't rotate: an axis-aligned ellipse
    // spanning the stretched light's extent, which is exact for motion along either axis.
    const rx = r * Math.hypot(s * cos, sin / q)
    const ry = r * Math.hypot(s * sin, cos / q)
    const keep = new Set<HTMLElement>()
    const lit: Array<{ i: number; ink: Ink; a: number }> = []
    for (const i of L.cellsNear(g, cx, cy, r * s)) {
      const ink = inkOf(i, now)
      if (!ink) continue
      const a = presence * ink.fade
      lit.push({ i, ink, a })

      // The card's text in its album's colours, masked by the same plateau as the fill: per pixel,
      // the text is the album's where its ground is the album's, and the page's where it is the page's.
      const text = textOf(cards[i]!)
      if (text) {
        const t = L.textRect(g, i)
        text.style.setProperty('--lx', `${cx - t.x}px`)
        text.style.setProperty('--ly', `${cy - t.y}px`)
        text.style.setProperty('--lr', `${rx}px ${ry}px`)
        text.style.setProperty('--ls', String(1 - feather))
        text.style.setProperty('--la', String(a))
        text.style.setProperty('visibility', 'visible')
        keep.add(text)
      }
    }

    // The colour field: each card solid in its colour, each gap a blend from one card to the next
    // (into nothing at the grid's edges), each gap crossing a blend of its four. Drawn for the lit
    // cards and the ones left of and above them, whose gaps reach into the light; all on whole
    // device px, so the pieces meet without seams.
    const hx = Math.round((g.colGap / 2) * dpr)
    const hy = Math.round((g.rowGap / 2) * dpr)
    const X0 = (c: number) => Math.round(DX(g.ox + c * g.pitchX))
    const X1 = (c: number) => Math.round(DX(g.ox + c * g.pitchX + g.cardW))
    const Y0 = (r: number) => Math.round(DY(g.oy + r * g.pitchY))
    const Y1 = (r: number) => Math.round(DY(g.oy + r * g.pitchY + g.cardH))
    // The gap after column c (or row r): -1 is the outer half-gap before the first, the last one's after it.
    const spanX = (c: number) => [c < 0 ? X0(0) - hx : X1(c), c + 1 >= g.cols ? X1(c) + hx : X0(c + 1)] as const
    const spanY = (r: number) => [r < 0 ? Y0(0) - hy : Y1(r), r + 1 >= g.rows ? Y1(r) + hy : Y0(r + 1)] as const
    const field = new Set<number>()
    for (const { i } of lit) for (const j of [i, i - 1, i - g.cols, i - g.cols - 1]) if (j >= 0 && (j % g.cols <= i % g.cols || j === i)) field.add(j)

    const toneOf = (pick: (ink: Ink) => RGB) =>
      function tone(c: number, r: number): L.Tone {
        const i = r * g.cols + c
        if (c < 0 || c >= g.cols || r < 0 || i >= g.count) return null
        const ink = inkOf(i, now)
        return ink && { rgb: pick(ink), a: ink.fade }
      }
    const paint = (ctx: CanvasRenderingContext2D, tone: (c: number, r: number) => L.Tone) => {
      const gap = (p: L.Tone, q: L.Tone, x0: number, y0: number, x1: number, y1: number, across: boolean) => {
        if (!p && !q) return
        const grad = across ? ctx.createLinearGradient(x0, 0, x1, 0) : ctx.createLinearGradient(0, y0, 0, y1)
        for (const [t, rgb, a] of memo(`g${keyOf([p, q])}`, () => L.gapStops(p, q))) grad.addColorStop(t, L.rgba(rgb, a))
        ctx.fillStyle = grad
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
      }
      const gapX = (c: number, r: number) => {
        const [x0, x1] = spanX(c)
        gap(tone(c, r), tone(c + 1, r), x0, Y0(r), x1, Y1(r), true)
      }
      const gapY = (c: number, r: number) => {
        const [y0, y1] = spanY(r)
        gap(tone(c, r), tone(c, r + 1), X0(c), y0, X1(c), y1, false)
      }
      const cross = (c: number, r: number) => {
        const tones: [L.Tone, L.Tone, L.Tone, L.Tone] = [tone(c, r), tone(c + 1, r), tone(c, r + 1), tone(c + 1, r + 1)]
        if (!tones.some(Boolean)) return
        const [x0, x1] = spanX(c)
        const [y0, y1] = spanY(r)
        tctx!.putImageData(new ImageData(crossOf(tones), CROSS), 0, 0)
        // From the first pixel's centre to the last's: bilinear between the samples, edges exact.
        ctx.drawImage(tiny, 0.5, 0.5, CROSS - 1, CROSS - 1, x0, y0, x1 - x0, y1 - y0)
      }
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'low' // plain bilinear: higher qualities may filter differently
      for (const i of field) {
        const c = i % g.cols
        const r = Math.floor(i / g.cols)
        const me = tone(c, r)
        if (me) {
          ctx.fillStyle = L.rgba(me.rgb, me.a)
          ctx.fillRect(X0(c), Y0(r), X1(c) - X0(c), Y1(r) - Y0(r))
        }
        gapX(c, r)
        gapY(c, r)
        cross(c, r)
        // The outer half-gaps, fading out to the page.
        if (c === 0) {
          gapX(-1, r)
          cross(-1, r)
        }
        if (r === 0) {
          gapY(c, -1)
          cross(c, -1)
        }
        if (c === 0 && r === 0) cross(-1, -1)
      }
    }

    // The dots take the accents' field, blended across the gaps like the fill: each dot's colour
    // from where it sits (a card, a gap, a crossing), the dots grouped into one path per colour.
    // Those wholly on a cover go to `over` instead, in their card's sheen.
    const accent = toneOf((ink) => ink.dots)
    const groups = new Map<number, { rgb: RGB; a: number; path: Path2D }>()
    // A dot's place along the grid's x (or y): its column, and how far across the gap after it (0 on the card).
    const along = (v: number, o: number, pitch: number, size: number, gap: number, n: number): [number, number] => {
      if (v < o) return [-1, clamp((v - o + gap / 2) / (gap / 2), 0, 1)]
      const c = Math.min(Math.floor((v - o) / pitch), n - 1)
      const past = v - o - c * pitch - size
      return [c, past <= 0 ? 0 : clamp(past / (c + 1 >= n ? gap / 2 : gap), 0, 1)]
    }
    const dotTone = (dx: number, dy: number) => {
      const [c, u] = along(dx, g.ox, g.pitchX, g.cardW, g.colGap, g.cols)
      const [r, v] = along(dy, g.oy, g.pitchY, g.cardH, g.rowGap, g.rows)
      const ku = Math.round(u * 8) // 9 shades across a gap; the dots are 9 px apart anyway
      const kv = Math.round(v * 8)
      const key = (((c + 1) * 4096 + r + 1) * 9 + ku) * 9 + kv
      let grp = groups.get(key)
      if (!grp) {
        const tones = [accent(c, r), accent(c + 1, r), accent(c, r + 1), accent(c + 1, r + 1)] as const
        grp = { ...memo(`d${keyOf([...tones])}${ku},${kv}`, () => L.blendTone(tones, ku / 8, kv / 8)), path: new Path2D() }
        groups.set(key, grp)
      }
      return grp
    }
    for (const { i, ink, a } of lit) {
      const cell = L.cellRect(g, i)
      const art = L.artRect(g, i)
      const ix0 = Math.ceil(DX(art.x))
      const ix1 = Math.floor(DX(art.x + art.w))
      const iy0 = Math.ceil(DY(art.y))
      const iy1 = Math.floor(DY(art.y + art.h))
      octx!.beginPath()
      const reach = r * s
      const x0 = Math.max(cell.x, cx - reach)
      const x1 = Math.min(cell.x + cell.w, cx + reach)
      const y0 = Math.max(cell.y, cy - reach)
      const y1 = Math.min(cell.y + cell.h, cy + reach)
      L.forEachDot(x0, y0, x1, y1, lattice, (dx, dy) => {
        const d = dist(dx - cx, dy - cy)
        if (d >= r) return
        const f = L.falloff(d, r, 1.5)
        const size = Math.max(1, Math.round(DOT * dpr * (lens ? 1 + LENS * f * f : 1)))
        const px = Math.round(DX(dx)) - (size >> 1)
        const py = Math.round(DY(dy)) - (size >> 1)
        if (px >= ix0 && px + size <= ix1 && py >= iy0 && py + size <= iy1) octx!.rect(px, py, size, size)
        else dotTone(dx, dy).path.rect(px, py, size, size)
      })
      octx!.globalAlpha = SHEEN_A * a
      fillIn(octx!, ink.sheen, DOT_STOPS)
    }

    // The fill, the dots over it, then the light's shape over both.
    bctx!.globalAlpha = 1
    const fills = toneOf((ink) => ink.fill)
    paint(bctx!, fills)
    for (const { rgb, a, path } of groups.values()) {
      bctx!.globalAlpha = DOT_A * a
      bctx!.fillStyle = L.rgba(rgb, 1)
      bctx!.fill(path)
    }
    bctx!.globalAlpha = presence
    bctx!.globalCompositeOperation = 'destination-in'
    bctx!.beginPath()
    bctx!.rect(0, 0, W, W)
    fillIn(bctx!, [255, 255, 255], fillStops)
    bctx!.globalCompositeOperation = 'source-over'
    hideText(keep)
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
    hideText()
  }
}
