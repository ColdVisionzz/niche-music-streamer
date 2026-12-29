import { useEffect, useRef, useState } from 'react'
import { usePlayer } from '../player/PlayerContext'
import { getAnalyser } from '../player/analyser'
import { levels } from '../lib/spectrum'
import { onFade } from '../lib/theme'
import s from './Player.module.css'

const CELL = { w: 9, h: 12, gap: 2 } // a character cell, like ▁▂▃▄▅▆▇█ on a grid

/**
 * A spectrum of the real audio, drawn as block-character cells in the accent colour.
 * The loop runs only while playing, on screen and with the page visible. Under reduced
 * motion it is a single level meter, redrawn twice a second.
 */
export function Visualizer() {
  const { playing } = usePlayer()
  const ref = useRef<HTMLCanvasElement>(null)
  const [onScreen, setOnScreen] = useState(true)
  const [visible, setVisible] = useState(() => !document.hidden)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const analyser = getAnalyser()

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => setOnScreen(!!e?.isIntersecting))
    io.observe(el)
    const onVis = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      io.disconnect()
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [analyser])

  // Paused, or before the loop starts: only the resting floor, so the grid never reads as an empty box.
  useEffect(() => {
    const canvas = ref.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g || playing) return
    const rest = () => {
      const { w, h } = fit(canvas, g)
      g.clearRect(0, 0, w, h)
      floor(g, w, h, getComputedStyle(canvas).color)
    }
    rest()
    return onFade(rest)
  }, [analyser, playing])

  useEffect(() => {
    const canvas = ref.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g || !analyser || !playing || !onScreen || !visible) return
    const bins = new Uint8Array(analyser.frequencyBinCount)
    let raf = 0
    let last = -Infinity

    const draw = (t: number) => {
      raf = requestAnimationFrame(draw)
      // 30 fps is plenty for a character grid; reduced motion redraws twice a second.
      if (t - last < (reduced ? 500 : 33)) return
      last = t
      const { w, h } = fit(canvas, g)
      const color = getComputedStyle(canvas).color // follows the cover theme, every step of a fade
      g.clearRect(0, 0, w, h)
      floor(g, w, h, color)
      g.fillStyle = color
      analyser.getByteFrequencyData(bins)
      const cols = Math.floor(w / CELL.w)
      const rows = Math.floor(h / CELL.h)
      const lv = levels(bins, reduced ? 1 : cols, analyser.context.sampleRate)
      const inner = CELL.h - CELL.gap
      if (reduced) {
        // A horizontal level meter in the middle row.
        const full = Math.round(Math.min(1, lv[0]! * 1.4) * cols)
        for (let x = 0; x < full; x++) g.fillRect(x * CELL.w, Math.floor(rows / 2) * CELL.h, CELL.w - CELL.gap, inner)
        return
      }
      // One rect per column, then the gaps between rows cut out across the whole width:
      // about cols + rows draw calls per frame instead of one per cell.
      const base = rows * CELL.h - CELL.gap
      lv.forEach((v, x) => {
        const q = Math.round(v * rows * 8) // height in eighths of a cell
        const full = Math.floor(q / 8)
        const top = full * CELL.h + ((q % 8) * inner) / 8
        if (top > 0) g.fillRect(x * CELL.w, base - top, CELL.w - CELL.gap, top)
      })
      for (let y = 1; y < rows; y++) g.clearRect(0, base - y * CELL.h, w, CELL.gap)
    }
    raf = requestAnimationFrame(draw)
    // Its few drawings a second are too few for a fade.
    const off = reduced ? onFade(() => (last = -Infinity)) : undefined
    return () => (cancelAnimationFrame(raf), off?.())
  }, [analyser, playing, onScreen, visible, reduced])

  if (!analyser) return null
  return <canvas ref={ref} className={s.viz} aria-hidden="true" />
}

/** Sizes the canvas to its box at the device's pixel ratio and returns the box in CSS pixels. */
export function fit(canvas: HTMLCanvasElement, g: CanvasRenderingContext2D) {
  const dpr = devicePixelRatio || 1
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  return { w, h }
}

/** The bottom row of cells, dim: the grid at rest, under the bars while they play. */
function floor(g: CanvasRenderingContext2D, w: number, h: number, color: string) {
  const rows = Math.floor(h / CELL.h)
  const y = rows * CELL.h - CELL.h
  g.globalAlpha = 0.25
  g.fillStyle = color
  for (let x = 0; x + CELL.w - CELL.gap <= w; x += CELL.w) g.fillRect(x, y, CELL.w - CELL.gap, CELL.h - CELL.gap)
  g.globalAlpha = 1
}
